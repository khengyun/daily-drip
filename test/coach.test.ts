import { expect, test } from "bun:test";
import type { CatalogNames } from "../src/catalog.ts";
import { coachPrompt, createCoach, DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODEL } from "../src/coach.ts";
import type { MatchRecap, RecapPlayer } from "../src/recap.ts";

const names: CatalogNames = { maps: { "/Game/Maps/Ascent/Ascent": "Ascent" }, agents: { jett: "Jett" }, ranks: {} };
const player = (puuid: string, riotName: string, teamId: string): RecapPlayer => ({
  puuid, riotName, teamId, partyId: null, agentId: "jett", tier: 0, kills: 10, deaths: 12, assists: 3, acs: 180, hsPercent: 20, adr: 120, kast: 70, firstKills: 2, firstDeaths: 4, fourKs: 0, aces: 1, plants: 1, defuses: 0,
});
const recap: MatchRecap = {
  matchId: "m1", mapId: "/Game/Maps/Ascent/Ascent", queue: "competitive", startedAt: "2026-12-01T00:00:00.000Z", lengthMinutes: 40, completed: true, rounds: 23,
  teams: [{ teamId: "Blue", won: false, roundsWon: 10 }, { teamId: "Red", won: true, roundsWon: 13 }],
  players: [player("me", "Secret Name#VN1", "Blue"), player("mate", "Other#2", "Blue"), player("enemy", "Enemy#3", "Red")],
};
const answer = (items: unknown) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(items) }] } }] }), { status: 200 });

test("the prompt has the numbers and marks who to coach, but never a Riot ID", () => {
  const { prompt, labels } = coachPrompt(recap, ["me"], names);
  expect(labels.get("me")).toBe("P1");
  expect(prompt).toContain("P1 | (COACH) | team Blue | Jett | K/D/A 10/12/3 | ACS 180 | ADR 120 | HS 20% | KAST 70% | first kills 2 | first deaths 4");
  expect(prompt).toContain("aces 1");
  expect(prompt).toContain("Competitive on Ascent, 23 rounds");
  expect(prompt).toContain("The coached team lost.");
  expect(prompt).not.toContain("P2 | (COACH)");
  for (const secret of ["Secret", "VN1", "Other#2", "Enemy"]) expect(prompt).not.toContain(secret);
});

test("tips map back by label, only for coached players, are cached per match, and the key goes in a header", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer([{ player: "P1", tip: "Trade your entries." }, { player: "P3", tip: "not coached" }]);
  }) as unknown as typeof fetch;
  const coach = createCoach({ key: "k".repeat(39), fetch: fake });
  expect(await coach.tips(recap, ["me"], names)).toEqual({ me: "Trade your entries." });
  expect(await coach.tips(recap, ["me"], names)).toEqual({ me: "Trade your entries." });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).not.toContain("k".repeat(39));
  expect((calls[0]!.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k".repeat(39));
  const schema = JSON.parse(String(calls[0]!.init.body)).generationConfig.responseSchema;
  expect(schema.items.properties.player.enum).toEqual(["P1"]);
});

test("a busy answer or a timeout moves on to the fallback model; a hard failure gives no tips", async () => {
  const models: string[] = [];
  const busy = (async (url: string) => {
    models.push(url.split("/models/")[1]!.split(":")[0]!);
    return models.length < 2 ? new Response("{}", { status: 503 }) : answer([{ player: "P1", tip: "ok" }]);
  }) as unknown as typeof fetch;
  expect(await createCoach({ key: "k".repeat(39), fetch: busy, retryDelayMs: 0 }).tips(recap, ["me"], names)).toEqual({ me: "ok" });
  expect(models).toEqual([DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODEL]);

  const tried: string[] = [];
  const slow = (async (url: string) => {
    tried.push(url.split("/models/")[1]!.split(":")[0]!);
    if (tried.length === 1) throw new DOMException("The operation timed out.", "TimeoutError");
    return answer([{ player: "P1", tip: "after a timeout" }]);
  }) as unknown as typeof fetch;
  expect(await createCoach({ key: "k".repeat(39), fetch: slow, retryDelayMs: 0 }).tips(recap, ["me"], names)).toEqual({ me: "after a timeout" });
  expect(tried).toEqual([DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODEL]);

  const down = (async () => new Response("{}", { status: 400 })) as unknown as typeof fetch;
  expect(await createCoach({ key: "k".repeat(39), fetch: down, retryDelayMs: 0 }).tips(recap, ["me"], names)).toEqual({});
});
