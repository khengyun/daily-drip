// The words on recaps (the message, the card, /recap's reply and the buttons under it). English by
// default; the owner's lines file can replace any of them (its "ui"), like the blame lines and the
// legend. Game words (ACS, K/D/A, queue names) aren't here: they stay as players say them.

export const DEFAULT_STRINGS = {
  victory: "Victory",
  defeat: "Defeat",
  draw: "Draw",
  split: "Split",
  match: "Match",
  minutes: "min",
  yourTeam: "Your team",
  enemyTeam: "Enemy team",
  /** {id}: Riot's team name. */
  team: "Team {id}",
  rounds: "rounds",
  points: "points",
  coach: "Coach",
  coachNote: "From the match stats alone, written by Gemini.",
  recap: "Recap",
  /** {who}: the player. */
  latestMatch: "{who}'s latest match",
  /** {who}, {n}: how many back. */
  matchBack: "{who}'s match {n} back",
  /** {who}, {id}: the short match ID. */
  matchById: "{who}'s match {id}",
  matchFooter: "Match",
  late: "late",
  legendHint: "📖 Legend: the button below",
  praise: "👑 Praise",
  blame: "💀 Blame",
  coachMe: "🧠 Coach me",
  legend: "📖 Legend",
  anotherLine: "🎲 Another line",
  appeal: "⚖️ Appeal",
};

export type Strings = typeof DEFAULT_STRINGS;
let strings: Strings = DEFAULT_STRINGS;

/** The words in use. */
export function S(): Strings {
  return strings;
}

/** Replace any of the words (strings only; the rest keep the defaults). */
export function setStrings(over: unknown): Strings {
  const o = (typeof over === "object" && over !== null ? over : {}) as Record<string, unknown>;
  strings = Object.fromEntries(Object.entries(DEFAULT_STRINGS).map(([k, d]) => [k, typeof o[k] === "string" && (o[k] as string).trim() ? (o[k] as string) : d])) as Strings;
  return strings;
}

/** A string with its {placeholders} filled in. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}
