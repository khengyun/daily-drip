// Gemini, for the coach's tips and the verdict's one-liners: JSON answers from a chain of models,
// newest first, moving on when one is busy. Only what callers put in the prompt is sent.
//
// Practices taken from Google's gemini-cli, Vercel's AI SDK and Google's docs (2026-12-02):
// - Settings per model generation: short answers need little thinking (Gemini 4 defaults to "high",
//   which made the first model time out), and Gemini 4 / 3.6+ ignore temperature, so it isn't sent.
// - The error body decides: a 429 carries RetryInfo (a daily quota says when it resets), so that
//   model is benched until then instead of being asked before every line; 503 and timeouts move on.
// - The answer is checked before parsing: a blocked prompt, a safety or recitation stop, or the token
//   limit is a failed attempt with its reason (GeminiAnswerError), not a confusing parse error.

import { addSecret, log } from "./log.ts";

/**
 * Tried in order, newest first (Google's models page, 2026-12-02: Gemini 4 Hydrogen is recommended
 * for new projects, 3.6 Flash is the newest Flash that answered, 3.5 Flash-Lite is fast and always
 * answered). gemini-2.5-flash was shut down on 2026-12-01 and now routes to 3.5 Flash-Lite.
 * GEMINI_MODEL replaces the chain: one model, or several separated by commas.
 */
export const DEFAULT_GEMINI_MODELS = ["gemini-4-hydrogen", "gemini-3.6-flash", "gemini-3.5-flash-lite"] as const;

export interface GeminiDeps {
  key: string;
  model?: string;
  fetch?: typeof fetch;
  /** Per model. */
  timeoutMs?: number;
  now?: () => number;
}

export interface Gemini {
  /**
   * The parsed JSON answer of the first model that answers. Throws GeminiAnswerError when an answer
   * came back unusable (blocked, cut off, not JSON), and Error when no model answered.
   * `system`: persona and rules, sent as Gemini's system instruction, apart from the prompt (the context).
   */
  json(prompt: string, schema: unknown, opts?: { temperature?: number; what?: string; system?: string; maxOutputTokens?: number }): Promise<unknown>;
}

/** An answer came back but can't be used: blocked, stopped early, empty or not JSON. Worth one more try. */
export class GeminiAnswerError extends Error {
  name = "GeminiAnswerError";
}

/**
 * Generation settings for a model, by generation. Gemini 4 thinks at "low" (its default is "high"),
 * Gemini 3 at "minimal"; neither gets a temperature (Gemini 4 and 3.6+ ignore it). 2.5 Flash turns
 * thinking off with a zero budget. Anything else keeps the defaults.
 */
export function modelSettings(model: string, temperature: number): Record<string, unknown> {
  const gen = /^gemini-(\d+)(?:\.(\d+))?/.exec(model);
  const major = Number(gen?.[1] ?? 0);
  const minor = Number(gen?.[2] ?? 0);
  if (major >= 4) return { thinkingConfig: { thinkingLevel: "low" } };
  if (major === 3) return { thinkingConfig: { thinkingLevel: "minimal" }, ...(minor >= 6 ? {} : { temperature }) };
  if (major === 2 && /flash/.test(model)) return { temperature, thinkingConfig: { thinkingBudget: 0 } };
  return { temperature };
}

/** "6144s" or "1.5s" -> milliseconds. */
function parseDelay(text: unknown): number | null {
  const m = typeof text === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(text) : null;
  return m ? Math.round(Number(m[1]) * 1000) : null;
}

/** What a failed answer's error body says: the message, and how long to leave the model alone (429). */
export async function readError(res: Response): Promise<{ message: string; retryMs: number | null; daily: boolean }> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string; details?: Record<string, unknown>[] } } | null;
  const details = body?.error?.details ?? [];
  const retry = details.find((d) => String(d["@type"] ?? "").endsWith("RetryInfo"));
  const quota = details.find((d) => String(d["@type"] ?? "").endsWith("QuotaFailure")) as { violations?: { quotaId?: string }[] } | undefined;
  const daily = (quota?.violations ?? []).some((v) => /PerDay/i.test(v.quotaId ?? ""));
  return { message: (body?.error?.message ?? "").slice(0, 200), retryMs: parseDelay(retry?.retryDelay), daily };
}

/** Finish reasons that mean the text can't be used. */
const BAD_FINISH = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "MAX_TOKENS", "MALFORMED_FUNCTION_CALL", "OTHER"]);

type Answer = {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { thoughtsTokenCount?: number; candidatesTokenCount?: number };
};

/** The answer's text, or GeminiAnswerError with the reason it can't be used. Thought parts are left out. */
export function answerText(body: Answer): string {
  if (body.promptFeedback?.blockReason) throw new GeminiAnswerError(`prompt blocked: ${body.promptFeedback.blockReason}`);
  const c = body.candidates?.[0];
  if (!c) throw new GeminiAnswerError("no answer");
  if (c.finishReason && BAD_FINISH.has(c.finishReason)) throw new GeminiAnswerError(`stopped: ${c.finishReason}`);
  const text = (c.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  if (!text.trim()) throw new GeminiAnswerError("empty answer");
  return text;
}

export function createGemini(deps: GeminiDeps): Gemini {
  addSecret(deps.key);
  const models = deps.model ? deps.model.split(",").map((m) => m.trim()).filter(Boolean) : [...DEFAULT_GEMINI_MODELS];
  const fetchFn = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  /** Model -> benched until (ms), from a 429's RetryInfo. */
  const benched = new Map<string, number>();

  function generate(m: string, prompt: string, schema: unknown, temperature: number, system?: string, maxOutputTokens?: number): Promise<Response> {
    return fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": deps.key },
      body: JSON.stringify({
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { ...modelSettings(m, temperature), responseMimeType: "application/json", responseSchema: schema, ...(maxOutputTokens ? { maxOutputTokens } : {}) },
      }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
    });
  }

  return {
    async json(prompt, schema, opts = {}) {
      // Each model in turn until one answers. Out of quota (429) benches the model for as long as Google
      // says; busy (5xx), gone (404), a timeout or a network error moves on; a rejected request (400)
      // is logged and moves on too (a parameter one generation rejects), unless the key itself is bad.
      const failures: string[] = [];
      for (const m of models) {
        const until = benched.get(m) ?? 0;
        if (until > now()) {
          failures.push(`${m} benched`);
          continue;
        }
        let res: Response;
        try {
          res = await generate(m, prompt, schema, opts.temperature ?? 0.4, opts.system, opts.maxOutputTokens);
        } catch (err) {
          failures.push(`${m} ${err instanceof Error ? err.name : "error"}`);
          continue;
        }
        if (res.ok) {
          const body = (await res.json()) as Answer;
          log.info("Gemini answered", {
            what: opts.what ?? "json",
            model: m,
            ...(failures.length ? { skipped: failures.join(", ") } : {}),
            ...(body.usageMetadata?.thoughtsTokenCount ? { thinkingTokens: body.usageMetadata.thoughtsTokenCount } : {}),
          });
          const text = answerText(body);
          try {
            return JSON.parse(text) as unknown;
          } catch {
            throw new GeminiAnswerError("not valid JSON (cut off or runaway)");
          }
        }
        const error = await readError(res);
        failures.push(`${m} ${res.status}`);
        if (res.status === 429) {
          // A daily quota without a delay waits an hour; a per-minute one a minute.
          const ms = error.retryMs ?? (error.daily ? 3_600_000 : 60_000);
          benched.set(m, now() + ms);
          log.info("Gemini model benched", { model: m, minutes: Math.round(ms / 60_000), daily: error.daily });
        } else if (res.status === 400) {
          if (/api key/i.test(error.message)) break;
          log.warn("Gemini rejected the request", { model: m, message: error.message });
        } else if (res.status === 401 || res.status === 403) {
          break;
        }
      }
      throw new Error(`Gemini failed (${failures.join(", ")})`);
    },
  };
}
