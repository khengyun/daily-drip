import { expect, test } from "bun:test";
import { recapMessage } from "../src/notify/recapMessage.ts";
import type { MatchRecap } from "../src/recap.ts";
import { DEFAULT_STRINGS, fill, S, setStrings } from "../src/strings.ts";

const recap: MatchRecap = {
  matchId: "9afad89b-0000", mapId: "/m", mapName: "Bind", queue: "competitive", startedAt: "2026-11-30T13:02:00.000Z", lengthMinutes: 26, completed: true, rounds: 15,
  teams: [{ teamId: "Blue", won: false, roundsWon: 2 }, { teamId: "Red", won: true, roundsWon: 13 }],
  players: [{ puuid: "me", riotName: "Me#1", teamId: "Blue", partyId: null, agentId: "x", tier: 0, kills: 2, deaths: 15, assists: 7, acs: 95, hsPercent: 9, adr: 77 }],
};

test("the owner's words replace the recap's: title, team names, coach, buttons; the rest stay English", () => {
  try {
    setStrings({ defeat: "Verloren", yourTeam: "Unser Team", praise: "👑 Loben", coach: "Trainer", nonsense: 3, minutes: "" });
    const m = recapMessage({ recap, tracked: ["me"], rr: {}, names: null, tips: { me: "Zielen üben." } });
    expect(m.embeds[0]!.title).toBe("Verloren 2–13 · Bind · Competitive · 26 min");
    expect(m.embeds[0]!.fields![0]!.name).toBe("Unser Team");
    expect(m.embeds[0]!.description).toContain("**Trainer**");
    const labels = m.components![0]!.toJSON().components.map((c) => (c as { label: string }).label);
    expect(labels).toEqual(["👑 Loben", "💀 Blame", "🧠 Coach me", "📖 Legend"]);
  } finally {
    setStrings(null);
  }
  expect(S()).toEqual(DEFAULT_STRINGS);
});

test("placeholders are filled; unknown ones are left alone", () => {
  expect(fill(S().matchBack, { who: "Me", n: 2 })).toBe("Me's match 2 back");
  expect(fill("{who} {x}", { who: "Me" })).toBe("Me {x}");
});
