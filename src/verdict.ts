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

const PRAISE = [
  "{name} put the whole team on their back: {acs} ACS. Someone check their PC.",
  "{name} was playing a different game. {kda}, {acs} ACS. Diff.",
  "Certified carry: {name}. The rest of you owe them a drink.",
  "{name} hit {acs} ACS and still had to explain the rotate. Legend.",
  "Main character energy from {name}: {kda}.",
];
const BLAME = [
  "{name} was the enemy team's sixth player: {kda}.",
  "{name}: {acs} ACS. The crosshair was decorative.",
  "Bottom frag check: {name}. Warming up in the range is free, by the way.",
  "{name} went {kda} and still asked for the Op.",
  "Moment of silence for {name}'s {adr} ADR.",
];

function fill(template: string, p: RecapPlayer, name: string): string {
  const kda = p.kills === null ? "no stats" : `${p.kills}/${p.deaths}/${p.assists}`;
  return template.replace("{name}", name).replace("{acs}", String(p.acs ?? "?")).replace("{kda}", kda).replace("{adr}", String(p.adr ?? "?"));
}

/** Built-in one-liners, picked by the match ID so a match always gets the same ones. */
export function cannedCaptions(v: Verdict, nameOf: (p: RecapPlayer) => string): Captions {
  let h = 0;
  for (const c of v.recap.matchId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return {
    best: v.best ? fill(PRAISE[h % PRAISE.length] as string, v.best, nameOf(v.best)) : undefined,
    worst: v.worst ? fill(BLAME[(h >>> 3) % BLAME.length] as string, v.worst, nameOf(v.worst)) : undefined,
  };
}

/** The prompt for Gemini's one-liners: numbers and agents only; the two players are MVP and BOTTOM. */
export function captionPrompt(v: Verdict, names: CatalogNames | null): string {
  const line = (label: string, p: RecapPlayer) =>
    `${label}: ${names?.agents[p.agentId] ?? "unknown agent"}, K/D/A ${p.kills}/${p.deaths}/${p.assists}, ACS ${p.acs}, ADR ${p.adr}, HS ${p.hsPercent}%, KAST ${p.kast ?? "n/a"}%, first kills ${p.firstKills ?? "n/a"}, first deaths ${p.firstDeaths ?? "n/a"}, aces ${p.aces ?? 0}`;
  const team = v.recap.teams.find((t) => t.teamId === v.teamId);
  return [
    "Friends just finished a VALORANT match together and want their bot to hype the best player and roast the worst one, meme style.",
    "Write one line for each player given: for MVP, over-the-top praise; for BOTTOM, a playful, good-natured roast. Gamer slang and meme references are welcome.",
    "Rules: at most 140 characters each; quote at least one of their numbers; write about them in the third person as {name} (the literal placeholder);",
    "never mention appearance, identity, nationality or anything outside the game; no slurs, no swearing at the player.",
    `Their team ${team?.won ? "won" : "lost"} ${team?.roundsWon ?? "?"} rounds to ${v.recap.teams.find((t) => t.teamId !== v.teamId)?.roundsWon ?? "?"}.`,
    ...(v.best ? [line("MVP", v.best)] : []),
    ...(v.worst ? [line("BOTTOM", v.worst)] : []),
  ].join("\n");
}

/** One-liners from Gemini when there is one, else (or when it fails) the built-in ones. */
export async function captions(v: Verdict, names: CatalogNames | null, nameOf: (p: RecapPlayer) => string, gemini: Gemini | null): Promise<Captions> {
  const canned = cannedCaptions(v, nameOf);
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
