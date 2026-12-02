// How it works: one embed on how to use the bot, listing only what this bot has switched on. Shown
// from /drip's "How it works" button, privately; "Post it for everyone" shares it in the channel.

import type { APIEmbed } from "discord.js";

export interface HelpInfo {
  /** Members can /link their own Riot account. */
  linking: boolean;
  /** Match recaps are on. */
  recaps: boolean;
  shopChannelId: string;
  recapChannelId: string;
}

const ACCENT = 0xcba6f7; // Enhalation accent (Mocha mauve)

/** The next daily shop reset, 00:00 UTC, as a Discord timestamp: each reader sees their own time. */
export function nextReset(now: number): string {
  const d = new Date(now);
  const reset = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) / 1000;
  return `<t:${reset}:t>`;
}

export function helpEmbed(info: HelpInfo, opts: { isOwner: boolean; shared: boolean; now: number }): APIEmbed {
  const fields: NonNullable<APIEmbed["fields"]> = [];

  fields.push({
    name: "`/drip` · your panel",
    value: [
      "Everything about you, in one private panel with buttons:",
      `${info.linking ? "🔗 **Link Riot account** (through Riot's own sign-in page) · " : ""}🛒 **My shop** · ♥ **Wishlist** · ▶ **Preview a skin**${info.recaps ? " · **Recaps** on or off" : ""}.`,
    ].join("\n"),
  });

  fields.push({
    name: "Daily shop",
    value: [
      `Every linked shop is posted in <#${info.shopChannelId}> right after the reset (${nextReset(opts.now)} your time), pinging its owner.`,
      "Under each shop: **▶ Preview a skin** (only you see it) and **♥ Add to my wishlist**. Wishlist hits come to you by DM.",
    ].join("\n"),
  });

  if (info.recaps) {
    fields.push({
      name: "Match recaps",
      value: [
        `With recaps on, a recap card goes in <#${info.recapChannelId}> after each of your matches, with a coach's tip.`,
        "Under each recap: **👑 Praise** · **💀 Blame** someone from that match · **🧠 Coach me** · **📖 Legend** (what every column and chip means).",
        "`/recap player: match:` · a recap of anyone's recent match: pick the player, then the match from their list.",
      ].join("\n"),
    });
    fields.push({
      name: "Blame and praise",
      value: [
        "`/blame player:` · `/praise player:` · judge someone on your latest match together: top frag, mid or bottom frag, with a line to match.",
        "With no player: your squad's bottom frag or MVP (the people in your voice channel). After a match with two or more of you, the bot does both by itself.",
        "Under each verdict: **🎲 Another line** · **⚖️ Appeal**.",
      ].join("\n"),
    });
  }

  if (opts.isOwner && !opts.shared && info.recaps) {
    fields.push({ name: "Owner", value: "Remove someone's recaps from the menu at the bottom of your `/drip`." });
  }

  return {
    title: "daily-drip · how it works",
    color: ACCENT,
    description: "Your daily Valorant shop, wishlist pings, and match recaps. Start with `/drip`.",
    fields,
    footer: { text: opts.shared ? "/drip to start" : "Only you can see this" },
  };
}
