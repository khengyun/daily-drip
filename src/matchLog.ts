// The match log: one line per tracked player per recapped match, kept for the web page's stats
// (Match Recap Spec: Match log). Only players on the recap roster are written, never the rest of the
// lobby. JSON lines in the data folder; appended as recaps are built, read whole (it stays small: a
// few friends' matches).

import { appendFile, readFile } from "node:fs/promises";
import type { CatalogNames } from "./catalog.ts";
import type { MatchRecap } from "./recap.ts";

export interface MatchRow {
  matchId: string;
  at: string;
  queue: string;
  map: string;
  puuid: string;
  riotName: string | null;
  agent: string;
  /** "win" | "loss" | "draw" for the player's team. */
  result: "win" | "loss" | "draw";
  kills: number | null;
  deaths: number | null;
  assists: number | null;
  acs: number | null;
  adr: number | null;
  hs: number | null;
  rounds: number;
}

/** The rows a recap adds: one per tracked player. Pure. */
export function rowsOf(recap: MatchRecap, tracked: Set<string>, names: CatalogNames | null): MatchRow[] {
  const map = recap.mapName ?? names?.maps[recap.mapId] ?? names?.maps[recap.mapId.toLowerCase()] ?? recap.mapId;
  return recap.players
    .filter((p) => tracked.has(p.puuid))
    .map((p) => {
      const team = recap.teams.find((t) => t.teamId === p.teamId);
      const other = recap.teams.find((t) => t.teamId !== p.teamId);
      const result = team && other && team.roundsWon === other.roundsWon ? "draw" : team?.won ? "win" : "loss";
      return {
        matchId: recap.matchId,
        at: recap.startedAt,
        queue: recap.queue,
        map,
        puuid: p.puuid,
        riotName: p.riotName,
        agent: names?.agents[p.agentId] ?? names?.agents[p.agentId.toLowerCase()] ?? "?",
        result,
        kills: p.kills,
        deaths: p.deaths,
        assists: p.assists,
        acs: p.acs,
        adr: p.adr,
        hs: p.hsPercent,
        rounds: recap.rounds,
      };
    });
}

export interface MatchLog {
  /** Writes a recap's rows once (a match seen again is skipped). */
  add(recap: MatchRecap, tracked: Set<string>, names: CatalogNames | null): Promise<void>;
  rows(): Promise<MatchRow[]>;
}

export function createMatchLog(file: string): MatchLog {
  let cache: MatchRow[] | null = null;
  async function rows(): Promise<MatchRow[]> {
    if (cache) return cache;
    const text = await readFile(file, "utf8").catch(() => "");
    cache = text
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as MatchRow];
        } catch {
          return [];
        }
      });
    return cache;
  }
  return {
    rows,
    async add(recap, tracked, names) {
      const have = await rows();
      const fresh = rowsOf(recap, tracked, names).filter((r) => !have.some((h) => h.matchId === r.matchId && h.puuid === r.puuid));
      if (!fresh.length) return;
      await appendFile(file, fresh.map((r) => JSON.stringify(r)).join("\n") + "\n");
      have.push(...fresh);
    },
  };
}
