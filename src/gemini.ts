// Gemini, for the coach's tips and the verdict's one-liners: JSON answers from a chain of models,
// newest first, moving on when one is busy. Only what callers put in the prompt is sent.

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
}

export interface Gemini {
  /** The parsed JSON answer of the first model that answers. Throws when none does. */
  /** `system`: persona and rules, sent as Gemini's system instruction, apart from the prompt (the context). */
  json(prompt: string, schema: unknown, opts?: { temperature?: number; what?: string; system?: string; maxOutputTokens?: number }): Promise<unknown>;
}

export function createGemini(deps: GeminiDeps): Gemini {
  addSecret(deps.key);
  const models = deps.model ? deps.model.split(",").map((m) => m.trim()).filter(Boolean) : [...DEFAULT_GEMINI_MODELS];
  const fetchFn = deps.fetch ?? fetch;

  function generate(m: string, prompt: string, schema: unknown, temperature: number, system?: string, maxOutputTokens?: number): Promise<Response> {
    return fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": deps.key },
      body: JSON.stringify({
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature, responseMimeType: "application/json", responseSchema: schema, ...(maxOutputTokens ? { maxOutputTokens } : {}) },
      }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
    });
  }

  return {
    async json(prompt, schema, opts = {}) {
      // Each model in turn until one answers. Busy (5xx), out of quota (429), gone (404), a timeout
      // or a network error moves on to the next; a bad request or a bad key (400, 401, 403) stops.
      let res: Response | null = null;
      const failures: string[] = [];
      for (const m of models) {
        try {
          res = await generate(m, prompt, schema, opts.temperature ?? 0.4, opts.system, opts.maxOutputTokens);
        } catch (err) {
          res = null;
          failures.push(`${m} ${err instanceof Error ? err.name : "error"}`);
          continue;
        }
        if (res.ok) {
          log.info("Gemini answered", { what: opts.what ?? "json", model: m, ...(failures.length ? { skipped: failures.join(", ") } : {}) });
          break;
        }
        failures.push(`${m} ${res.status}`);
        if ([400, 401, 403].includes(res.status)) break;
      }
      if (!res?.ok) throw new Error(`Gemini failed (${failures.join(", ")})`);
      const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      return JSON.parse(body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "") as unknown;
    },
  };
}
