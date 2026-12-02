import { expect, test } from "bun:test";
import type { Gemini } from "../src/gemini.ts";
import type { MatchRecap, RecapPlayer } from "../src/recap.ts";
import { cannedCaptions, cannedJudgement, captionPrompt, captions, judge, judgementLine, judgementPrompt, pickVerdict, rank } from "../src/verdict.ts";
import { JUDGEMENT_FILE, judgementMessage, matchTogether, VERDICT_FILE, verdictMessage } from "../src/verdictCommands.ts";
import type { Person } from "../src/recapLookup.ts";
import type { Henrik } from "../src/henrik.ts";

const P = (puuid: string, teamId: string, acs: number, kast = 70, k = 10, d = 10): RecapPlayer => ({
  puuid, riotName: `${puuid}#1`, teamId, partyId: null, agentId: "x", tier: 0, kills: k, deaths: d, assists: 2, acs, hsPercent: 20, adr: 100, kast,
});
const recap: MatchRecap = {
  matchId: "m-1", mapId: "/m", queue: "unrated", startedAt: "2026-12-02T00:00:00.000Z", lengthMinutes: 30, completed: true, rounds: 20,
  teams: [{ teamId: "Blue", won: true, roundsWon: 13 }, { teamId: "Red", won: false, roundsWon: 7 }],
  players: [P("me", "Blue", 150), P("mate", "Blue", 280), P("mate2", "Blue", 150, 80), P("rando", "Blue", 90), P("rando2", "Blue", 300), P("enemy", "Red", 400)],
};
const nameOf = (p: RecapPlayer) => p.puuid;

test("ranking: ACS, then KAST, then kills minus deaths", () => {
  expect(rank([P("a", "B", 150), P("b", "B", 150, 80), P("c", "B", 200), P("d", "B", 150, 80, 15, 5)]).map((p) => p.puuid)).toEqual(["c", "d", "b", "a"]);
});

test("the squad: known people on the caller's team; strangers and the enemy team don't count", () => {
  const v = pickVerdict(recap, ["me", "mate", "mate2", "enemy"], "both", "me")!;
  expect(v.pool).toBe("squad");
  expect(v.ranked.map((p) => p.puuid)).toEqual(["mate", "mate2", "me"]);
  expect([v.best?.puuid, v.worst?.puuid]).toEqual(["mate", "me"]);
});

test("fewer than two of the squad: the whole team is judged", () => {
  const v = pickVerdict(recap, ["me"], "both", "me")!;
  expect(v.pool).toBe("team");
  expect([v.best?.puuid, v.worst?.puuid]).toEqual(["rando2", "rando"]);
});

test("praise names only the best, blame only the worst; no anchor picks the team with most of the squad", () => {
  expect(pickVerdict(recap, ["me", "mate"], "praise", "me")).toMatchObject({ best: { puuid: "mate" }, worst: null });
  expect(pickVerdict(recap, ["me", "mate"], "blame", "me")).toMatchObject({ best: null, worst: { puuid: "me" } });
  expect(pickVerdict(recap, ["me", "mate", "enemy"], "both")?.teamId).toBe("Blue");
  expect(pickVerdict(recap, ["nobody"], "both")).toBeNull();
});

test("built-in lines fill in the name and numbers, and stay the same for a match", () => {
  const v = pickVerdict(recap, ["me", "mate"], "both", "me")!;
  const a = cannedCaptions(v, nameOf);
  expect(a.best).toContain("mate");
  expect(a.worst).toContain("me");
  expect(a.best).not.toContain("{");
  expect(cannedCaptions(v, nameOf)).toEqual(a);
});

test("Gemini's lines get the real names in; when it fails, the built-in lines are used", async () => {
  const v = pickVerdict(recap, ["me", "mate"], "both", "me")!;
  expect(captionPrompt(v, null)).not.toContain("#1");
  const ok: Gemini = { json: async () => ({ mvp: "{name} diffed the lobby with 280 ACS", bottom: "{name} was sightseeing: 150 ACS" }) };
  expect(await captions(v, null, nameOf, ok)).toEqual({ best: "mate diffed the lobby with 280 ACS", worst: "me was sightseeing: 150 ACS" });
  const down: Gemini = { json: async () => { throw new Error("503"); } };
  expect(await captions(v, null, nameOf, down)).toEqual(cannedCaptions(v, nameOf));
  expect(await captions(v, null, nameOf, null)).toEqual(cannedCaptions(v, nameOf));
});

test("the message pings the MVP and bottom frag the bot knows, quotes their lines, and carries the card", () => {
  const v = pickVerdict(recap, ["me", "mate"], "both", "me")!;
  const m = verdictMessage(v, { best: "carried", worst: "whiffed" }, new Uint8Array([1]), { mate: "222" }, nameOf);
  expect(m.content).toBe("👑 **MVP** · <@222> (**mate**)\n> carried\n💀 **Bottom frag** · **me**\n> whiffed");
  expect(m.allowedMentions).toEqual({ users: ["222"] });
  expect(m.embeds[0]?.image?.url).toBe(`attachment://${VERDICT_FILE}`);
  expect(verdictMessage(v, {}, null, {}, nameOf).files).toBeUndefined();
});

// Blue, by ACS: rando2 300, mate 280, me 150 (KAST 70), mate2 150 (KAST 80), rando 90.
test("judging one player: top frag, mid or bottom frag on their team, with their place", () => {
  expect(judge(recap, "rando2", "blame")).toMatchObject({ standing: "top", place: 1, lobbyPlace: 2, culprit: { puuid: "rando" }, hero: null });
  expect(judge(recap, "me", "blame")).toMatchObject({ standing: "mid", place: 4, culprit: null });
  expect(judge(recap, "rando", "blame")).toMatchObject({ standing: "bottom", place: 5, culprit: null });
  expect(judge(recap, "rando", "praise")).toMatchObject({ standing: "bottom", hero: { puuid: "rando2" } });
  expect(judge(recap, "rando2", "praise")).toMatchObject({ standing: "top", hero: null });
  expect(judge(recap, "nobody", "praise")).toBeNull();
});

test("every scenario has its own built-in line: blame and praise, for top, mid and bottom", () => {
  const lines = (["blame", "praise"] as const).flatMap((mode) => ["rando2", "me", "rando"].map((who) => cannedJudgement(judge(recap, who, mode)!, nameOf)));
  expect(new Set(lines).size).toBe(6);
  for (const l of lines) expect(l).not.toMatch(/[{}]/);
  // Blaming the top frag points at the real culprit; praising the bottom frag credits the carry.
  expect(cannedJudgement(judge(recap, "rando2", "blame")!, nameOf)).toContain("rando");
  expect(cannedJudgement(judge(recap, "rando", "praise")!, nameOf)).toMatch(/rando2|believed|never gave up|crosshair/);
});

test("Gemini's judgement line gets the names in; failures fall back", async () => {
  const j = judge(recap, "rando2", "blame")!;
  expect(judgementPrompt(j, null)).toContain("refuse to blame");
  expect(judgementPrompt(j, null)).not.toContain("rando");
  const ok = { json: async () => ({ line: "{name} carried; ask {other} what happened" }) };
  expect(await judgementLine(j, null, nameOf, ok)).toBe("rando2 carried; ask rando what happened");
  const down = { json: async () => { throw new Error("503"); } };
  expect(await judgementLine(j, null, nameOf, down)).toBe(cannedJudgement(j, nameOf));
});

test("the judgement post pings the judged player when the bot knows them", () => {
  const j = judge(recap, "me", "blame")!;
  const m = judgementMessage(j, "perfectly mid", new Uint8Array([1]), { me: "111" }, nameOf);
  expect(m.content).toBe("😐 **Blame** · <@111> (**me**) · mid (#4 of 5)\n> perfectly mid");
  expect(m.allowedMentions).toEqual({ users: ["111"] });
  expect(m.embeds[0]?.image?.url).toBe(`attachment://${JUDGEMENT_FILE}`);
  expect(judgementMessage(judge(recap, "rando", "blame")!, "x", null, {}, nameOf).allowedMentions).toEqual({ users: [] });
});

test("the match played together: the newest one in both recent histories", async () => {
  const list = (ids: string[]) => ids.map((id) => ({ matchId: id, startedAt: "2026-12-02T00:00:00.000Z", queue: "unrated", completed: true, players: [] }) as unknown as MatchRecap);
  const history: Record<string, string[]> = { p1: ["m-5", "m-4", "m-3"], p2: ["m-9", "m-4", "m-3"], p3: ["m-8"] };
  const henrik: Henrik = {
    account: async () => null,
    newestMatch: async () => null,
    matches: async (_r, puuid) => list(history[puuid] ?? []),
    rrHistory: async () => [],
    match: async () => null,
  };
  const person = (puuid: string): Person => ({ discordUserId: puuid, discordUsername: puuid, riotName: null, puuid, linked: false, region: "ap" });
  const deps = { pd: null, henrik };
  expect(await matchTogether({ kind: "person", person: person("p1") }, { kind: "person", person: person("p2") }, deps)).toBe("m-4");
  expect(await matchTogether({ kind: "person", person: person("p1") }, { kind: "person", person: person("p3") }, deps)).toBeNull();
});
