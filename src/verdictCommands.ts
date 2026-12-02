// /praise and /blame, and the verdict message the automatic one shares (src/verdict.ts).
// The squad: the people the bot knows who are in the caller's voice channel; if the caller isn't in
// one, everyone the bot knows. The match: the caller's latest, or `match` back.

import { type ChatInputCommandInteraction, type Client, escapeMarkdown, Events, SlashCommandBuilder } from "discord.js";
import { track } from "./inflight.ts";
import { log, redact } from "./log.ts";
import type { DiscordMessage } from "./notify/discord.ts";
import type { RecapPlayer } from "./recap.ts";
import { type LookupDeps, MAX_MATCH_NUMBER, nthMatch, type Person } from "./recapLookup.ts";
import { type Captions, pickVerdict, type Verdict, type VerdictMode } from "./verdict.ts";

const matchOption = (o: import("discord.js").SlashCommandIntegerOption) =>
  o.setName("match").setDescription(`1 = your latest match, 2 = the one before, up to ${MAX_MATCH_NUMBER}`).setMinValue(1).setMaxValue(MAX_MATCH_NUMBER);
export const praiseCommand = new SlashCommandBuilder().setName("praise").setDescription("Crown the MVP of your squad's last match").addIntegerOption(matchOption);
export const blameCommand = new SlashCommandBuilder().setName("blame").setDescription("Roast the bottom frag of your squad's last match").addIntegerOption(matchOption);

export const VERDICT_FILE = "verdict.png";

/**
 * The verdict post: who's MVP and bottom frag with their line, pinging them when the bot knows
 * their Discord account, and the card as the image.
 */
export function verdictMessage(v: Verdict, captions: Captions, png: Uint8Array | null, discordIds: Record<string, string>, nameOf: (p: RecapPlayer) => string): DiscordMessage {
  const who = (p: RecapPlayer) => (discordIds[p.puuid] ? `<@${discordIds[p.puuid]}> (**${escapeMarkdown(nameOf(p))}**)` : `**${escapeMarkdown(nameOf(p))}**`);
  const lines = [
    v.best ? `👑 **MVP** · ${who(v.best)}${captions.best ? `\n> ${escapeMarkdown(captions.best)}` : ""}` : null,
    v.worst ? `💀 **Bottom frag** · ${who(v.worst)}${captions.worst ? `\n> ${escapeMarkdown(captions.worst)}` : ""}` : null,
  ].filter(Boolean);
  const pinged = [...new Set([v.best, v.worst].flatMap((p) => (p && discordIds[p.puuid] ? [discordIds[p.puuid] as string] : [])))];
  return {
    content: lines.join("\n"),
    embeds: png ? [{ color: v.worst && !v.best ? 0xf38ba8 : 0xfab387, image: { url: `attachment://${VERDICT_FILE}` } }] : [],
    allowedMentions: { users: pinged },
    ...(png ? { files: [{ attachment: Buffer.from(png), name: VERDICT_FILE }] } : {}),
  };
}

export interface VerdictCommandDeps {
  people(): Person[];
  lookup: LookupDeps;
  /** Discord user IDs in the same voice channel as this user (them included), or null if they're not in one. */
  voiceMates(userId: string): string[] | null;
  /** Captions, card and message for a verdict. */
  build(v: Verdict): Promise<DiscordMessage>;
}

export async function handleVerdictCommand(i: ChatInputCommandInteraction, mode: VerdictMode, deps: VerdictCommandDeps): Promise<void> {
  await i.deferReply();
  const n = i.options.getInteger("match") ?? 1;
  try {
    const people = deps.people();
    const me = people.find((p) => p.discordUserId === i.user.id);
    if (!me) {
      await i.editReply({ content: "The bot doesn't know your Riot account yet: `/link` it, or follow it with `/recap join`.", allowedMentions: { parse: [] } });
      return;
    }
    const found = await nthMatch({ kind: "person", person: me }, n, deps.lookup);
    if (!found.ok) {
      await i.editReply({ content: found.reason, allowedMentions: { parse: [] } });
      return;
    }
    const voice = deps.voiceMates(i.user.id);
    const squad = people.filter((p) => !voice || voice.includes(p.discordUserId)).map((p) => p.puuid);
    const v = pickVerdict(found.value.recap, squad, mode, me.puuid);
    if (!v) {
      await i.editReply({ content: "Nobody to judge in that match.", allowedMentions: { parse: [] } });
      return;
    }
    const message = await deps.build(v);
    const scope = v.pool === "squad" ? (voice ? "the squad in your voice channel" : "the squad") : "your whole team (fewer than two of the squad played)";
    await i.editReply({ ...message, content: `-# ${n === 1 ? "Latest match" : `Match ${n} back`}, judged among ${scope}\n${message.content}` });
  } catch (err) {
    log.warn(`/${mode} failed`, { error: err });
    await i.editReply({ content: redact(`Couldn't judge that match: ${err instanceof Error ? err.message : String(err)}`), allowedMentions: { parse: [] } });
  }
}

export function listenForVerdictCommands(client: Client, deps: VerdictCommandDeps): void {
  // Tracked, so a shutdown waits for commands still being answered (src/inflight.ts).
  client.on(Events.InteractionCreate, (interaction) =>
    void track(async () => {
      if (!interaction.isChatInputCommand()) return;
      if (interaction.commandName === "praise") await handleVerdictCommand(interaction, "praise", deps);
      else if (interaction.commandName === "blame") await handleVerdictCommand(interaction, "blame", deps);
    }),
  );
}
