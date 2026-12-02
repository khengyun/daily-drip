// The coach: one short tip per tracked player on what to work on, from the match's numbers alone,
// written by Gemini. Optional: without GEMINI_API_KEY there are no tips and recaps are unchanged.
//
// Only numbers, agents, the map and the mode go to Google; players are labelled P1..P10, never by
// Riot ID or Discord name. Tips are cached per match, so the RR edit of a recap doesn't ask again.

import type { CatalogNames } from "./catalog.ts";
import { addSecret, log } from "./log.ts";
import { type MatchRecap, type RecapPlayer, teamResult } from "./recap.ts";
import { queueName } from "./notify/recapMessage.ts";

// gemini-flash-latest answered 503 ("high demand") every time on 2026-12-02; 2.5 Flash took under 1 s.
/**
 * Tried in order, newest first (Google's models page, 2026-12-02: Gemini 4 Hydrogen is recommended
 * for new projects, 3.6 Flash is the newest Flash that answered, 3.5 Flash-Lite is fast and always
 * answered). gemini-2.5-flash was shut down on 2026-12-01 and now routes to 3.5 Flash-Lite.
 * GEMINI_MODEL replaces the chain: one model, or several separated by commas.
 */
export const DEFAULT_GEMINI_MODELS = ["gemini-4-hydrogen", "gemini-3.6-flash", "gemini-3.5-flash-lite"] as const;
const TIP_MAX = 280;

export interface CoachDeps {
  key: string;
  model?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export type Tips = Record<string, string>;

export interface Coach {
  /** PUUID -> tip, for the tracked players Gemini answered for. Never throws: failures give {}. */
  tips(recap: MatchRecap, tracked: string[], names: CatalogNames | null): Promise<Tips>;
}

/** The prompt: the whole lobby's numbers, with the players to coach marked. Pure, for tests. */
export function coachPrompt(recap: MatchRecap, tracked: string[], names: CatalogNames | null): { prompt: string; labels: Map<string, string> } {
  const labels = new Map(recap.players.map((p, i) => [p.puuid, `P${i + 1}`]));
  const result = teamResult(recap, tracked);
  const map = recap.mapName ?? names?.maps[recap.mapId] ?? names?.maps[recap.mapId.toLowerCase()] ?? "unknown map";
  const v = (x: number | null | undefined, suffix = "") => (x === null || x === undefined ? "n/a" : `${x}${suffix}`);
  const line = (p: RecapPlayer) =>
    [
      labels.get(p.puuid),
      tracked.includes(p.puuid) ? "(COACH)" : "",
      `team ${p.teamId}`,
      names?.agents[p.agentId] ?? "unknown agent",
      `K/D/A ${p.kills ?? "n/a"}/${p.deaths ?? "n/a"}/${p.assists ?? "n/a"}`,
      `ACS ${v(p.acs)}`,
      `ADR ${v(p.adr)}`,
      `HS ${v(p.hsPercent, "%")}`,
      `KAST ${v(p.kast, "%")}`,
      `first kills ${v(p.firstKills)}`,
      `first deaths ${v(p.firstDeaths)}`,
      `4Ks ${v(p.fourKs)}`,
      `aces ${v(p.aces)}`,
      `plants ${v(p.plants)}`,
      `defuses ${v(p.defuses)}`,
    ]
      .filter(Boolean)
      .join(" | ");
  const teams = recap.teams.map((t) => `team ${t.teamId}: ${t.roundsWon}${t.won ? " (won)" : ""}`).join(", ");
  const prompt = [
    "You are a VALORANT coach. From one match's statistics alone, tell each player marked (COACH) the one area that would help them most next game.",
    "Rules: base every tip on their numbers compared with the rest of this lobby (name the numbers); one or two sentences, at most 240 characters; concrete and actionable;",
    "no generic praise, no greetings; don't invent anything the numbers don't show (no positions, utility usage or comms).",
    "Answer with the player's label exactly as given (P1, P2, ...), one entry per (COACH) player; write to them as \"you\".",
    `Match: ${queueName(recap.queue)} on ${map}, ${recap.rounds} rounds, ${recap.lengthMinutes} min. Score: ${teams}.${result && result.kind !== "split" ? ` The coached team ${result.kind === "victory" ? "won" : result.kind === "defeat" ? "lost" : "drew"}.` : ""}`,
    "Players:",
    ...recap.players.map(line),
  ].join("\n");
  return { prompt, labels };
}

export function createCoach(deps: CoachDeps): Coach {
  addSecret(deps.key);
  const models = deps.model ? deps.model.split(",").map((m) => m.trim()).filter(Boolean) : [...DEFAULT_GEMINI_MODELS];
  const fetchFn = deps.fetch ?? fetch;
  const cache = new Map<string, Promise<Tips>>();

  function generate(m: string, prompt: string, coached: string[]): Promise<Response> {
    return fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": deps.key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.4,
          responseMimeType: "application/json",
          responseSchema: {
            type: "ARRAY",
            // The label exactly ("P3"): without the enum, models answer with agent names.
            items: { type: "OBJECT", properties: { player: { type: "STRING", enum: coached }, tip: { type: "STRING" } }, required: ["player", "tip"] },
          },
        },
      }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
    });
  }

  async function ask(recap: MatchRecap, tracked: string[], names: CatalogNames | null): Promise<Tips> {
    const { prompt, labels } = coachPrompt(recap, tracked, names);
    const coached = tracked.flatMap((puuid) => labels.get(puuid) ?? []);
    if (coached.length === 0) return {};
    // A busy answer (429, 5xx), a timeout or a network error moves on: the model once more, then the
    // fallback. Anything else (a bad key, a bad request) stops.
    // Each model in turn until one answers. Busy (5xx), out of quota (429), gone (404), a timeout or
    // a network error moves on to the next; a bad request or a bad key (400, 401, 403) stops.
    let res: Response | null = null;
    const failures: string[] = [];
    for (const m of models) {
      try {
        res = await generate(m, prompt, coached);
      } catch (err) {
        res = null;
        failures.push(`${m} ${err instanceof Error ? err.name : "error"}`);
        continue;
      }
      if (res.ok) {
        log.info("coach tips written", { model: m, players: coached.length, ...(failures.length ? { skipped: failures.join(", ") } : {}) });
        break;
      }
      failures.push(`${m} ${res.status}`);
      if ([400, 401, 403].includes(res.status)) break;
    }
    if (!res?.ok) throw new Error(`Gemini failed (${failures.join(", ")})`);
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    const answers = JSON.parse(text) as unknown;
    const byLabel = new Map([...labels].map(([puuid, label]) => [label, puuid]));
    const tips: Tips = {};
    for (const a of Array.isArray(answers) ? answers : []) {
      const label = typeof a?.player === "string" ? a.player.trim() : "";
      const puuid = byLabel.get(label);
      const tip = typeof a?.tip === "string" ? a.tip.trim() : "";
      if (puuid && tracked.includes(puuid) && tip) tips[puuid] = tip.length > TIP_MAX ? `${tip.slice(0, TIP_MAX - 1)}…` : tip;
    }
    return tips;
  }

  return {
    tips(recap, tracked, names) {
      const key = `${recap.matchId}|${[...tracked].sort().join(",")}`;
      let found = cache.get(key);
      if (!found) {
        found = ask(recap, tracked, names).catch((err: unknown) => {
          log.warn("coach tips failed; the recap goes out without them", { error: err });
          cache.delete(key);
          return {};
        });
        cache.set(key, found);
        // Keep the newest 50 matches.
        if (cache.size > 50) cache.delete(cache.keys().next().value as string);
      }
      return found;
    },
  };
}
