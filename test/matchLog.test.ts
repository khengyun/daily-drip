import { expect, test } from "bun:test";
import { rowsOf } from "../src/matchLog.ts";

test("match log rows: only tracked players, with result, map and agent names", () => {
  const player = (puuid: string, teamId: string) => ({ puuid, riotName: `${puuid}#1`, teamId, partyId: null, agentId: "agent-a", tier: 0, kills: 20, deaths: 10, assists: 5, acs: 250, adr: 160, hsPercent: 25 });
  const recap = {
    matchId: "m1", mapId: "/Game/Maps/Ascent/Ascent", queue: "competitive", startedAt: "2026-12-05T10:00:00.000Z", lengthMinutes: 35, completed: true, rounds: 24,
    teams: [{ teamId: "Blue", won: true, roundsWon: 13 }, { teamId: "Red", won: false, roundsWon: 11 }],
    players: [player("me", "Blue"), player("friend", "Red"), player("stranger", "Red")],
  } as never;
  const names = { maps: { "/Game/Maps/Ascent/Ascent": "Ascent" }, agents: { "agent-a": "Jett" }, ranks: {} } as never;
  const rows = rowsOf(recap, new Set(["me", "friend"]), names);
  expect(rows.map((r) => [r.puuid, r.result, r.map, r.agent, r.acs])).toEqual([["me", "win", "Ascent", "Jett", 250], ["friend", "loss", "Ascent", "Jett", 250]]);
});
