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

test("the panel, the shop post and the how-to take the owner's words too", async () => {
  const { panelMessage } = await import("../src/panel.ts");
  const { shopMessage } = await import("../src/notify/discord.ts");
  const { helpEmbed } = await import("../src/help.ts");
  try {
    setStrings({ btnShop: "🛒 Mein Shop", riotAccount: "Riot-Konto", shopOf: "{who}s **Tagesshop**{riotId} · {countdown}", resetsIn: "neu {time}", helpTitle: "So geht's" });
    const panel = panelMessage({ isOwner: false, linking: true, recaps: false, canFollow: false, account: { kind: "member", riotName: "X#1" }, recap: null, wishlist: 0, shopChannelId: "1", recapChannelId: "1", now: 0 });
    expect(panel.embeds[0]!.fields![0]!.name).toBe("Riot-Konto");
    expect((panel.components[0]!.components[0]!.toJSON() as { label: string }).label).toBe("🛒 Mein Shop");
    const shop = shopMessage({ fetchedAt: "", expiresAt: "2026-12-03T00:00:00.000Z", hash: "", offers: [] }, { userId: "9", ping: false, riotName: null });
    expect(shop.content).toBe("<@9>s **Tagesshop** · neu <t:1796256000:R>");
    expect(helpEmbed({ linking: true, recaps: true, shopChannelId: "1", recapChannelId: "2" }, { isOwner: false, shared: false, now: 0 }).title).toBe("So geht's");
  } finally {
    setStrings(null);
  }
});
