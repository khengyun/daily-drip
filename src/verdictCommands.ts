// /praise and /blame, and the verdict message the automatic one shares (src/verdict.ts).
// The player: the caller, or anyone (as /recap show). The match: their latest, `match` back, or one
// picked from their recent matches. The squad: the people the bot knows who are in the caller's
// voice channel; if the caller isn't in one, everyone the bot knows.

import { type ChatInputCommandInteraction, type Client, escapeMarkdown, Events, SlashCommandBuilder, type SlashCommandStringOption } from "discord.js";
import { track } from "./inflight.ts";
import { log, redact } from "./log.ts";
import type { DiscordMessage } from "./notify/discord.ts";
import type { RecapPlayer } from "./recap.ts";
import type { MatchPicker } from "./matchPicker.ts";
import { showChoices } from "./recapCommands.ts";
import { findMatch, type LookupDeps, MAX_MATCH_NUMBER, type MatchPick, parseMatchPick, type Person, recentMatches, resolvePlayer, type Target } from "./recapLookup.ts";
import { type Captions, type Judgement, judge, pickVerdict, type Verdict, type VerdictMode } from "./verdict.ts";

const playerOption = (o: SlashCommandStringOption) =>
  o.setName("player").setDescription("Who to judge: someone on the bot, a Discord username or a Riot ID; empty = the whole squad").setAutocomplete(true).setMaxLength(100);
const matchOption = (o: SlashCommandStringOption) =>
  o.setName("match").setDescription(`Pick from their recent matches, or 1 = latest, up to ${MAX_MATCH_NUMBER}`).setAutocomplete(true).setMaxLength(40);
export const praiseCommand = new SlashCommandBuilder().setName("praise").setDescription("Praise someone for your latest match together, or crown your squad's MVP").addStringOption(playerOption).addStringOption(matchOption);
export const blameCommand = new SlashCommandBuilder().setName("blame").setDescription("Blame someone for your latest match together, or roast your squad's bottom frag").addStringOption(playerOption).addStringOption(matchOption);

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
  /** Line, card and message for one player's judgement. */
  buildJudgement(j: Judgement): Promise<DiscordMessage>;
  matchPicker?: MatchPicker;
}

export async function handleVerdictCommand(i: ChatInputCommandInteraction, mode: VerdictMode, deps: VerdictCommandDeps): Promise<void> {
  await i.deferReply();
  const pick = parseMatchPick(i.options.getString("match"));
  try {
    if (!pick.ok) {
      await i.editReply({ content: pick.reason, allowedMentions: { parse: [] } });
      return;
    }
    const people = deps.people();
    const playerInput = i.options.getString("player");
    const target = await resolvePlayer(playerInput, i.user.id, people, deps.lookup.henrik);
    if (!target.ok) {
      await i.editReply({ content: target.reason, allowedMentions: { parse: [] } });
      return;
    }
    // A named player is judged on their own, in the newest match they played with the caller.
    if (playerInput?.trim() && (mode === "praise" || mode === "blame")) {
      await judgePlayer(i, mode, target.value, i.options.getString("match") ? pick.value : null, people, deps);
      return;
    }
    const found = await findMatch(target.value, pick.value, deps.lookup);
    if (!found.ok) {
      await i.editReply({ content: found.reason, allowedMentions: { parse: [] } });
      return;
    }
    const voice = deps.voiceMates(i.user.id);
    const squad = people.filter((p) => !voice || voice.includes(p.discordUserId)).map((p) => p.puuid);
    const v = pickVerdict(found.value.recap, squad, mode, found.value.puuid);
    if (!v) {
      await i.editReply({ content: "Nobody to judge in that match.", allowedMentions: { parse: [] } });
      return;
    }
    const message = await deps.build(v);
    const scope = v.pool === "squad" ? (voice ? "the squad in your voice channel" : "the squad") : "your whole team (fewer than two of the squad played)";
    const which = "matchId" in pick.value ? `Match ${pick.value.matchId.slice(0, 8)}` : pick.value.n === 1 ? "Latest match" : `Match ${pick.value.n} back`;
    await i.editReply({ ...message, content: `-# ${which}, judged among ${scope}\n${message.content}` });
  } catch (err) {
    log.warn(`/${mode} failed`, { error: err });
    await i.editReply({ content: redact(`Couldn't judge that match: ${err instanceof Error ? err.message : String(err)}`), allowedMentions: { parse: [] } });
  }
}

/** The newest match in both players' recent histories (10 each), newest first by the caller's list. */
export async function matchTogether(caller: Target, target: Target, deps: LookupDeps): Promise<string | null> {
  const [mine, theirs] = await Promise.all([recentMatches(caller, MAX_MATCH_NUMBER, deps), recentMatches(target, MAX_MATCH_NUMBER, deps)]);
  const ids = new Set(theirs.map((m) => m.matchId));
  return mine.find((m) => ids.has(m.matchId))?.matchId ?? null;
}

/** /blame player, /praise player: where they placed in a match, and a line for it. */
async function judgePlayer(i: ChatInputCommandInteraction, mode: "praise" | "blame", target: Target, pick: MatchPick | null, people: Person[], deps: VerdictCommandDeps): Promise<void> {
  const targetPuuid = target.kind === "person" ? target.person.puuid : target.account.puuid;
  const me = people.find((p) => p.discordUserId === i.user.id);
  let chosen = pick;
  let together = false;
  if (!chosen) {
    if (me && me.puuid !== targetPuuid) {
      const id = await matchTogether({ kind: "person", person: me }, target, deps.lookup);
      if (!id) {
        await i.editReply({ content: "You haven't played together in either of your last 10 matches. Pick a match with `match:`.", allowedMentions: { parse: [] } });
        return;
      }
      chosen = { matchId: id };
      together = true;
    } else {
      chosen = { n: 1 };
    }
  }
  const found = await findMatch(target, chosen, deps.lookup);
  if (!found.ok) {
    await i.editReply({ content: found.reason, allowedMentions: { parse: [] } });
    return;
  }
  const j = judge(found.value.recap, targetPuuid, mode);
  if (!j) {
    await i.editReply({ content: "They weren't in that match.", allowedMentions: { parse: [] } });
    return;
  }
  const message = await deps.buildJudgement(j);
  const which = together ? "Your latest match together" : "matchId" in chosen ? `Match ${chosen.matchId.slice(0, 8)}` : chosen.n === 1 ? "Their latest match" : `Match ${chosen.n} back`;
  await i.editReply({ ...message, content: `-# ${which}\n${message.content}` });
}

const STANDING_WORDS = { top: "top frag", mid: "mid", bottom: "bottom frag" } as const;
export const JUDGEMENT_FILE = "judgement.png";

/** The judgement post: the verdict in a line, pinging the judged player when the bot knows them, and the card. */
export function judgementMessage(j: Judgement, line: string, png: Uint8Array | null, discordIds: Record<string, string>, nameOf: (p: RecapPlayer) => string): DiscordMessage {
  const id = discordIds[j.target.puuid];
  const who = id ? `<@${id}> (**${escapeMarkdown(nameOf(j.target))}**)` : `**${escapeMarkdown(nameOf(j.target))}**`;
  const icon = { top: "👑", mid: "😐", bottom: "💀" }[j.standing];
  const head = `${icon} **${j.mode === "blame" ? "Blame" : "Praise"}** · ${who} · ${STANDING_WORDS[j.standing]} (#${j.place} of ${j.ranked.length})`;
  return {
    content: `${head}\n> ${escapeMarkdown(line)}`,
    embeds: png ? [{ color: j.standing === "top" ? 0xfab387 : j.standing === "bottom" ? 0xf38ba8 : 0xcba6f7, image: { url: `attachment://${JUDGEMENT_FILE}` } }] : [],
    allowedMentions: { users: id ? [id] : [] },
    ...(png ? { files: [{ attachment: Buffer.from(png), name: JUDGEMENT_FILE }] } : {}),
  };
}

export function listenForVerdictCommands(client: Client, deps: VerdictCommandDeps): void {
  // Tracked, so a shutdown waits for commands still being answered (src/inflight.ts).
  client.on(Events.InteractionCreate, (interaction) =>
    void track(async () => {
      if (interaction.isAutocomplete() && (interaction.commandName === "praise" || interaction.commandName === "blame")) {
        await interaction.respond(await showChoices(interaction, deps.people, deps.matchPicker)).catch(() => {});
        return;
      }
      if (!interaction.isChatInputCommand()) return;
      if (interaction.commandName === "praise") await handleVerdictCommand(interaction, "praise", deps);
      else if (interaction.commandName === "blame") await handleVerdictCommand(interaction, "blame", deps);
    }),
  );
}
