// Praise and blame: after a match, the squad's best player (MVP) and worst (bottom frag), pinged,
// with a one-liner each. The squad is the people the bot knows who played the match on the same
// team (narrowed to a voice channel by the caller); with fewer than two of them, the whole team.
// Ranked by ACS, then KAST, then kills minus deaths. Pure apart from the optional Gemini call.

import type { CatalogNames } from "./catalog.ts";
import type { Gemini } from "./gemini.ts";
import { log } from "./log.ts";
import type { MatchRecap, RecapPlayer } from "./recap.ts";

export type VerdictMode = "praise" | "blame" | "both";

export interface Verdict {
  mode: VerdictMode;
  recap: MatchRecap;
  teamId: string;
  /** "squad": among the people the bot knows; "team": the whole team, too few of them played. */
  pool: "squad" | "team";
  /** Ranked best first. */
  ranked: RecapPlayer[];
  best: RecapPlayer | null;
  worst: RecapPlayer | null;
}

/** Best first: ACS, then KAST, then kills minus deaths; players without stats last. */
export function rank(players: RecapPlayer[]): RecapPlayer[] {
  const score = (p: RecapPlayer) => [p.acs ?? -1, p.kast ?? -1, (p.kills ?? 0) - (p.deaths ?? 0)];
  return [...players].sort((a, b) => {
    const [x, y] = [score(a), score(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return (y[i] as number) - (x[i] as number);
    return 0;
  });
}

/**
 * The verdict for a match. `squad`: PUUIDs of the people to judge among (the bot's known people,
 * maybe narrowed to a voice channel). `anchor`: whose team it is (the caller), when there is one;
 * otherwise the team with the most squad members. Null when there's nobody to judge.
 */
export function pickVerdict(recap: MatchRecap, squad: string[], mode: VerdictMode, anchor: string | null = null): Verdict | null {
  const inMatch = recap.players.filter((p) => squad.includes(p.puuid));
  const byTeam = new Map<string, RecapPlayer[]>();
  for (const p of inMatch) byTeam.set(p.teamId, [...(byTeam.get(p.teamId) ?? []), p]);
  const anchorTeam = anchor ? recap.players.find((p) => p.puuid === anchor)?.teamId : undefined;
  const teamId = anchorTeam ?? [...byTeam.entries()].sort((a, b) => b[1].length - a[1].length)[0]?.[0];
  if (!teamId) return null;
  const mates = byTeam.get(teamId) ?? [];
  const pool = mates.length >= 2 ? "squad" : "team";
  const ranked = rank(pool === "squad" ? mates : recap.players.filter((p) => p.teamId === teamId));
  if (ranked.length === 0) return null;
  const best = ranked[0] ?? null;
  const worst = ranked.length > 1 ? (ranked[ranked.length - 1] ?? null) : null;
  return { mode, recap, teamId, pool, ranked, best: mode === "blame" ? null : best, worst: mode === "praise" ? null : worst };
}

export interface Captions {
  best?: string;
  worst?: string;
}

// The lines: built-in English ones, which config/verdict-lines.json can replace (any of them), and
// the language Gemini writes in (VERDICT_LANGUAGE). Both are the owner's, kept out of the repo.

export interface VerdictLines {
  /** The language Gemini writes the lines in, e.g. "English". */
  language: string;
  /** A hint for Gemini on how players talk in that language: slang, game words. */
  slang?: string;
  praise: string[];
  blame: string[];
  judged: Record<"praise" | "blame", Record<Standing, string[]>>;
  appeal: Record<"praise" | "blame", string[]>;
}

export const DEFAULT_LINES: VerdictLines = {
  language: "English",
  praise: [
    "{name} put the whole team on their back: {acs} ACS. Someone check their PC.",
    "{name} was playing a different game: {kda}, {acs} ACS. Diff.",
    "Certified carry: {name}. The rest of you owe them a drink.",
    "{name} hit {acs} ACS and still had to call the rotate. Legend.",
    "Main character energy from {name}: {kda}.",
  ],
  blame: [
    "{name} was the enemy team's sixth player: {kda}.",
    "{name}: {acs} ACS. The crosshair was decorative.",
    "Bottom frag check: {name}. Warming up in the range is free, by the way.",
    "{name} went {kda} and still asked for the Op.",
    "Moment of silence for {name}'s {adr} ADR.",
  ],
  judged: {
    blame: {
      bottom: [
        "Guilty as charged: {name} bottom-fragged with {acs} ACS, {kda}. No further questions.",
        "{name} went {kda}. The enemy team thanks them for their generous donations.",
        "{name}, {acs} ACS. The crosshair was decorative.",
      ],
      mid: [
        "{name} wasn't the problem. Wasn't the solution either: {acs} ACS, perfectly mid.",
        "Can't fully blame {name}: #{place} of {of}, {kda}. Confidently average.",
        "{name} hid in the middle of the scoreboard ({acs} ACS) and hoped nobody would notice.",
      ],
      top: [
        "Objection! {name} top-fragged with {acs} ACS. The real culprit is {other}.",
        "You can't blame {name}: {kda}, #1 on the team. Look at {other} instead.",
        "{name} carried with {acs} ACS. Blame denied; {other} has some explaining to do.",
      ],
    },
    praise: {
      top: [
        "{name} put the team on their back: {acs} ACS, #1 on the team. Diff.",
        "All hail {name}: {kda}, top frag. The rest were spectators.",
        "{name} was playing a different game: {acs} ACS.",
      ],
      mid: [
        "{name} showed up and did their job: {acs} ACS, #{place} of {of}. Not legendary, but solid.",
        "A respectable {kda} from {name}. Their mum would be proud. Probably.",
        "{name}: middle of the pack, {acs} ACS. Participation trophy, polished.",
      ],
      bottom: [
        "We looked for something to praise about {name}. {kda}. Nice crosshair colour, presumably.",
        "{name} bottom-fragged ({acs} ACS), but they believed. The carry was {other}'s.",
        "Praise for {name}: they never gave up. The scoreboard did ({acs} ACS).",
      ],
    },
  },
  appeal: {
    blame: [
      "⚖️ Counsel for {name} appeals: 200 ping, a dead mouse battery, and teammates who never traded. The court adjourns.",
      "⚖️ {name} appeals: \"I was testing a new crosshair.\" Noted, but {kda} stays on the record.",
      "⚖️ The defence for {name}: losses are the team's fault, wins are {name}'s. The court reconsiders… and upholds the verdict.",
    ],
    praise: [
      "⚖️ The haters object: {name} just got lucky. Overruled; {acs} ACS doesn't lie.",
      "⚖️ Someone sued {name} for \"carrying too hard\". The court finds them not guilty: {kda}.",
      "⚖️ Objection to praising {name}: denied. Carry a little less next time so the team has something to do.",
    ],
  },
};

let lines: VerdictLines = DEFAULT_LINES;

/** The lines in use. */
export function verdictLines(): VerdictLines {
  return lines;
}

/** Replace any of the built-in lines and the language; what's missing or malformed keeps the default. */
export function setVerdictLines(over: unknown, language?: string): VerdictLines {
  const o = (typeof over === "object" && over !== null ? over : {}) as Record<string, unknown>;
  const list = (v: unknown, d: string[]) => (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && x.trim()) ? (v as string[]) : d);
  const byStanding = (v: unknown, d: Record<Standing, string[]>) => {
    const r = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
    return { top: list(r.top, d.top), mid: list(r.mid, d.mid), bottom: list(r.bottom, d.bottom) };
  };
  const judged = (typeof o.judged === "object" && o.judged !== null ? o.judged : {}) as Record<string, unknown>;
  const appeal = (typeof o.appeal === "object" && o.appeal !== null ? o.appeal : {}) as Record<string, unknown>;
  const d = DEFAULT_LINES;
  lines = {
    language: language?.trim() || (typeof o.language === "string" && o.language.trim() ? o.language.trim() : d.language),
    ...(typeof o.slang === "string" && o.slang.trim() ? { slang: o.slang.trim() } : {}),
    praise: list(o.praise, d.praise),
    blame: list(o.blame, d.blame),
    judged: { blame: byStanding(judged.blame, d.judged.blame), praise: byStanding(judged.praise, d.judged.praise) },
    appeal: { blame: list(appeal.blame, d.appeal.blame), praise: list(appeal.praise, d.appeal.praise) },
  };
  return lines;
}

/** How Gemini is told which language to write in. */
function languageRule(): string {
  const l = lines;
  if (l.language.toLowerCase() === "english") return "in English, casual gamer talk";
  return `in ${l.language}, the casual way ${l.language}-speaking VALORANT players talk${l.slang ? ` (${l.slang})` : ""}; English game words like ACS, top frag or carry are fine`;
}

function fill(template: string, p: RecapPlayer, name: string): string {
  const kda = p.kills === null ? "no stats" : `${p.kills}/${p.deaths}/${p.assists}`;
  return template.replace("{name}", name).replace("{acs}", String(p.acs ?? "?")).replace("{kda}", kda).replace("{adr}", String(p.adr ?? "?"));
}

/** Built-in one-liners, picked by the match ID (plus `variant`, for another line) so a match always gets the same ones. */
export function cannedCaptions(v: Verdict, nameOf: (p: RecapPlayer) => string, variant = 0): Captions {
  let h = variant;
  for (const c of v.recap.matchId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  h = (h + variant) >>> 0;
  return {
    best: v.best ? fill(lines.praise[h % lines.praise.length] as string, v.best, nameOf(v.best)) : undefined,
    worst: v.worst ? fill(lines.blame[(h >>> 3) % lines.blame.length] as string, v.worst, nameOf(v.worst)) : undefined,
  };
}

/** The prompt for Gemini's one-liners: numbers and agents only; the two players are MVP and BOTTOM. */
export function captionPrompt(v: Verdict, names: CatalogNames | null): string {
  const line = (label: string, p: RecapPlayer) =>
    `${label}: ${names?.agents[p.agentId] ?? "unknown agent"}, K/D/A ${p.kills}/${p.deaths}/${p.assists}, ACS ${p.acs}, ADR ${p.adr}, HS ${p.hsPercent}%, KAST ${p.kast ?? "n/a"}%, first kills ${p.firstKills ?? "n/a"}, first deaths ${p.firstDeaths ?? "n/a"}, aces ${p.aces ?? 0}`;
  const team = v.recap.teams.find((t) => t.teamId === v.teamId);
  return [
    "Friends just finished a VALORANT match together and want their bot to hype the best player and roast the worst one, meme style.",
    `Write one line for each player given, ${languageRule()}:`,
    "for MVP, over-the-top praise; for BOTTOM, a playful, good-natured roast.",
    "Rules: at most 140 characters each; quote at least one of their numbers; write about them in the third person as {name} (the literal placeholder, kept as is);",
    "never mention appearance, identity, nationality or anything outside the game; no slurs, no swearing at the player.",
    `Their team ${team?.won ? "won" : "lost"} ${team?.roundsWon ?? "?"} rounds to ${v.recap.teams.find((t) => t.teamId !== v.teamId)?.roundsWon ?? "?"}.`,
    ...(v.best ? [line("MVP", v.best)] : []),
    ...(v.worst ? [line("BOTTOM", v.worst)] : []),
  ].join("\n");
}

/** One-liners from Gemini when there is one, else (or when it fails) the built-in ones. */
export async function captions(v: Verdict, names: CatalogNames | null, nameOf: (p: RecapPlayer) => string, gemini: Gemini | null, variant = 0): Promise<Captions> {
  const canned = cannedCaptions(v, nameOf, variant);
  if (!gemini) return canned;
  try {
    const answer = (await gemini.json(
      captionPrompt(v, names),
      { type: "OBJECT", properties: { mvp: { type: "STRING" }, bottom: { type: "STRING" } } },
      { temperature: 1, what: "verdict lines" },
    )) as { mvp?: unknown; bottom?: unknown };
    const clean = (text: unknown, p: RecapPlayer | null) =>
      p && typeof text === "string" && text.trim() ? text.trim().replaceAll("{name}", nameOf(p)).slice(0, 200) : undefined;
    return { best: clean(answer.mvp, v.best) ?? canned.best, worst: clean(answer.bottom, v.worst) ?? canned.worst };
  } catch (err) {
    log.warn("verdict lines from Gemini failed; using the built-in ones", { error: err });
    return canned;
  }
}

// ---------- judging one player: /blame player, /praise player ----------

export type Standing = "top" | "mid" | "bottom";

export interface Judgement {
  mode: "praise" | "blame";
  recap: MatchRecap;
  target: RecapPlayer;
  /** Who they're ranked against: their team (best first), or the whole lobby in modes without teams. */
  ranked: RecapPlayer[];
  /** 1-based place in `ranked`, and in the whole lobby. */
  place: number;
  lobbyPlace: number;
  standing: Standing;
  /** Blame on a top frag points here instead: their team's bottom frag. */
  culprit: RecapPlayer | null;
  /** Praise on a bottom frag points here instead: their team's top frag. */
  hero: RecapPlayer | null;
}

/** Where `puuid` placed in that match: top frag, bottom frag, or mid, within their team. */
export function judge(recap: MatchRecap, puuid: string, mode: "praise" | "blame"): Judgement | null {
  const target = recap.players.find((p) => p.puuid === puuid);
  if (!target) return null;
  const team = recap.players.filter((p) => p.teamId === target.teamId);
  // Deathmatch puts everyone on their own team: rank the lobby instead.
  const ranked = rank(team.length >= 3 ? team : recap.players);
  const lobby = rank(recap.players);
  const place = ranked.findIndex((p) => p.puuid === puuid) + 1;
  const standing: Standing = place === 1 ? "top" : place === ranked.length ? "bottom" : "mid";
  const last = ranked[ranked.length - 1] ?? null;
  return {
    mode,
    recap,
    target,
    ranked,
    place,
    lobbyPlace: lobby.findIndex((p) => p.puuid === puuid) + 1,
    standing,
    culprit: mode === "blame" && standing === "top" && last && last.puuid !== puuid ? last : null,
    hero: mode === "praise" && standing === "bottom" && ranked[0] && ranked[0].puuid !== puuid ? ranked[0] : null,
  };
}

function judgedFill(template: string, j: Judgement, nameOf: (p: RecapPlayer) => string): string {
  const p = j.target;
  const kda = p.kills === null ? "no stats" : `${p.kills}/${p.deaths}/${p.assists}`;
  const other = j.culprit ?? j.hero;
  return template
    .replaceAll("{name}", nameOf(p))
    .replaceAll("{acs}", String(p.acs ?? "?"))
    .replaceAll("{kda}", kda)
    .replaceAll("{place}", String(j.place))
    .replaceAll("{of}", String(j.ranked.length))
    .replaceAll("{other}", other ? nameOf(other) : "the rest of the team");
}

/** A built-in line for the judgement, the same one for a given match and player (and `variant`, for another line). */
export function cannedJudgement(j: Judgement, nameOf: (p: RecapPlayer) => string, variant = 0): string {
  const pool = lines.judged[j.mode][j.standing];
  let h = 0;
  for (const c of j.recap.matchId + j.target.puuid) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  h = (h + variant) >>> 0;
  return judgedFill(pool[h % pool.length] as string, j, nameOf);
}

/** The prompt for Gemini's line: numbers, agents and places only; the judged player is {name}, the other {other}. */
export function judgementPrompt(j: Judgement, names: CatalogNames | null): string {
  const p = j.target;
  const what =
    j.mode === "blame"
      ? { bottom: "They bottom-fragged: roast them, good-naturedly.", mid: "They were mid: tease them for being average; not really the problem.", top: "They top-fragged: refuse to blame them, and point at {other} (their team's bottom frag) instead." }[j.standing]
      : { top: "They top-fragged: over-the-top hype.", mid: "They were mid: a backhanded compliment.", bottom: "They bottom-fragged: a mock-desperate search for something to praise, crediting {other} (their top frag) for the carry." }[j.standing];
  return [
    `A friend asked their Discord bot to ${j.mode} a teammate after a VALORANT match. Write one meme-style line about them,`,
    `${languageRule()}.`,
    what,
    "Rules: at most 160 characters; quote at least one of their numbers; write {name} (the literal placeholder, kept as is) for them and {other} for the other player;",
    "never mention appearance, identity, nationality or anything outside the game; no slurs, no swearing at the player.",
    `${names?.agents[p.agentId] ?? "unknown agent"}, K/D/A ${p.kills}/${p.deaths}/${p.assists}, ACS ${p.acs}, ADR ${p.adr}, HS ${p.hsPercent}%, KAST ${p.kast ?? "n/a"}%, first kills ${p.firstKills ?? "n/a"}, first deaths ${p.firstDeaths ?? "n/a"}, aces ${p.aces ?? 0}.`,
    `Place: #${j.place} of ${j.ranked.length} on their team by ACS, #${j.lobbyPlace} of ${j.recap.players.length} in the lobby.`,
  ].join("\n");
}

/** Gemini's line when there is one, else (or when it fails) a built-in one. */
export async function judgementLine(j: Judgement, names: CatalogNames | null, nameOf: (p: RecapPlayer) => string, gemini: Gemini | null, variant = 0): Promise<string> {
  const canned = cannedJudgement(j, nameOf, variant);
  if (!gemini) return canned;
  try {
    const answer = (await gemini.json(judgementPrompt(j, names), { type: "OBJECT", properties: { line: { type: "STRING" } }, required: ["line"] }, { temperature: 1, what: `${j.mode} line` })) as { line?: unknown };
    if (typeof answer.line !== "string" || !answer.line.trim()) return canned;
    const other = j.culprit ?? j.hero;
    return answer.line.trim().replaceAll("{name}", nameOf(j.target)).replaceAll("{other}", other ? nameOf(other) : "the rest of the team").slice(0, 220);
  } catch (err) {
    log.warn("judgement line from Gemini failed; using a built-in one", { error: err });
    return canned;
  }
}

// ---------- the appeal ----------

/** Who an appeal speaks for: the judged player, or the verdict's bottom frag (blame) or MVP (praise). */
export type AppealCase = { mode: "praise" | "blame"; recap: MatchRecap; player: RecapPlayer };

export function cannedAppeal(c: AppealCase, nameOf: (p: RecapPlayer) => string, variant = 0): string {
  const pool = lines.appeal[c.mode];
  let h = variant;
  for (const ch of c.recap.matchId + c.player.puuid) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const p = c.player;
  return (pool[(h + variant) % pool.length] as string)
    .replaceAll("{name}", nameOf(p))
    .replaceAll("{acs}", String(p.acs ?? "?"))
    .replaceAll("{kda}", p.kills === null ? "?" : `${p.kills}/${p.deaths}/${p.assists}`);
}

/** The appeal: a mock defence (blame) or a mock objection (praise), from Gemini or built in. */
export async function appealLine(c: AppealCase, names: CatalogNames | null, nameOf: (p: RecapPlayer) => string, gemini: Gemini | null, variant = 0): Promise<string> {
  const canned = cannedAppeal(c, nameOf, variant);
  if (!gemini) return canned;
  const p = c.player;
  const prompt = [
    c.mode === "blame"
      ? `A VALORANT player was blamed by their friends' Discord bot after a match. Write their mock courtroom appeal ${languageRule()}, like a dramatic lawyer with ridiculous excuses.`
      : `A VALORANT player was praised by their friends' Discord bot after a match. Write a salty mock objection from a hater ${languageRule()}, courtroom style, that the court then rejects.`,
    "Start with ⚖️. At most 200 characters; quote at least one of their numbers; write {name} (the literal placeholder) for them; no slurs, nothing outside the game.",
    `${names?.agents[p.agentId] ?? "unknown agent"}, K/D/A ${p.kills}/${p.deaths}/${p.assists}, ACS ${p.acs}, ADR ${p.adr}, HS ${p.hsPercent}%, KAST ${p.kast ?? "n/a"}%.`,
  ].join("\n");
  try {
    const answer = (await gemini.json(prompt, { type: "OBJECT", properties: { line: { type: "STRING" } }, required: ["line"] }, { temperature: 1, what: "appeal" })) as { line?: unknown };
    return typeof answer.line === "string" && answer.line.trim() ? answer.line.trim().replaceAll("{name}", nameOf(p)).slice(0, 260) : canned;
  } catch (err) {
    log.warn("appeal from Gemini failed; using a built-in one", { error: err });
    return canned;
  }
}
