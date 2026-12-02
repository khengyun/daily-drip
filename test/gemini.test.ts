import { expect, test } from "bun:test";
import { answerText, createGemini, GeminiAnswerError, modelSettings } from "../src/gemini.ts";

const ok = (text: string, extra: object = {}) => new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }], ...extra }), { status: 200 });
const quota = (delay: string) =>
  new Response(
    JSON.stringify({
      error: {
        code: 429,
        message: "You exceeded your current quota",
        details: [
          { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] },
          { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: delay },
        ],
      },
    }),
    { status: 429 },
  );

test("settings per generation: little thinking for short answers, no temperature where it's ignored", () => {
  expect(modelSettings("gemini-4-hydrogen", 1)).toEqual({ thinkingConfig: { thinkingLevel: "low" } });
  expect(modelSettings("gemini-3.6-flash", 1)).toEqual({ thinkingConfig: { thinkingLevel: "minimal" } });
  expect(modelSettings("gemini-3.5-flash-lite", 1)).toEqual({ thinkingConfig: { thinkingLevel: "minimal" }, temperature: 1 });
  expect(modelSettings("gemini-2.5-flash", 0.4)).toEqual({ temperature: 0.4, thinkingConfig: { thinkingBudget: 0 } });
  expect(modelSettings("gemini-flash-latest", 0.4)).toEqual({ temperature: 0.4 });
});

test("a model out of its daily quota is benched for as long as Google says, and not asked again until then", async () => {
  let t = 0;
  const asked: string[] = [];
  const fake = (async (url: string) => {
    const m = url.split("/models/")[1]!.split(":")[0]!;
    asked.push(m);
    return m === "model-a" ? quota("6144s") : ok('{"line":"hi"}');
  }) as unknown as typeof fetch;
  const g = createGemini({ key: "k".repeat(39), model: "model-a,model-b", fetch: fake, now: () => t });
  expect(await g.json("p", {})).toEqual({ line: "hi" });
  expect(await g.json("p", {})).toEqual({ line: "hi" });
  expect(asked).toEqual(["model-a", "model-b", "model-b"]);
  t = 6_144_001;
  await g.json("p", {});
  expect(asked.at(-2)).toBe("model-a");
});

test("a rejected request (400) moves on to the next model unless the key is bad; 403 stops", async () => {
  const asked: string[] = [];
  const reject = (message: string) => (async (url: string) => {
    asked.push(url.split("/models/")[1]!.split(":")[0]!);
    return asked.length === 1 ? new Response(JSON.stringify({ error: { message } }), { status: 400 }) : ok('{"line":"ok"}');
  }) as unknown as typeof fetch;
  expect(await createGemini({ key: "k".repeat(39), model: "a,b", fetch: reject("temperature is not supported") }).json("p", {})).toEqual({ line: "ok" });
  asked.length = 0;
  await expect(createGemini({ key: "k".repeat(39), model: "a,b", fetch: reject("API key not valid. Please pass a valid API key.") }).json("p", {})).rejects.toThrow("Gemini failed");
  expect(asked).toEqual(["a"]);
});

test("the answer is checked before parsing: blocked, stopped early, empty or not JSON is a GeminiAnswerError", async () => {
  expect(() => answerText({ promptFeedback: { blockReason: "SAFETY" } })).toThrow("prompt blocked: SAFETY");
  expect(() => answerText({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: '{"line":"ha ha' }] } }] })).toThrow("stopped: MAX_TOKENS");
  expect(() => answerText({ candidates: [{ finishReason: "STOP", content: { parts: [] } }] })).toThrow("empty answer");
  // Thought parts are left out.
  expect(answerText({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "thinking…", thought: true }, { text: '{"line":"x"}' }] } }] })).toBe('{"line":"x"}');
  const cut = (async () => ok('{"line": "unterminated')) as unknown as typeof fetch;
  await expect(createGemini({ key: "k".repeat(39), model: "a", fetch: cut }).json("p", {})).rejects.toBeInstanceOf(GeminiAnswerError);
});
