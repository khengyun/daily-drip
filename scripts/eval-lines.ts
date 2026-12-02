// Evaluate the blame, praise, appeal and squad lines against the real Gemini API: every case once,
// scoring Gemini's first answer (no retry, no fallback) on the checks the bot applies, so a prompt
// change can be measured instead of guessed.
//
//   GEMINI_API_KEY=… bun scripts/eval-lines.ts [--lines config/verdict-lines.json] [--runs 1]
//
// Prints one row per case (pass, grounded, language, length, model) and the totals. Uses one Gemini
// call per case and run; the free tier's daily quota is small, so keep --runs low. Synthetic players,
// no real data, nothing saved.

import { readFile } from "node:fs/promises";
import { createGemini } from "../src/gemini.ts";
import type { MatchRecap, RecapPlayer } from "../src/recap.ts";
import {
  appealPrompt,
  captionPrompt,
  englishLeak,
  factSheet,
  grounded,
  judge,
  lineOk,
  judgementPrompt,
  pickVerdict,
  type Prompt,
  setVerdictLines,
} from "../src/verdict.ts";

const args = process.argv.slice(2);
const opt = (name: string, d: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? (args[i + 1] as string) : d;
};
const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.log("Set GEMINI_API_KEY.");
  process.exit(1);
}
const linesFile = opt("lines", "config/verdict-lines.json");
const runs = Math.max(1, Number(opt("runs", "1")) || 1);
const file = await readFile(linesFile, "utf8").catch(() => null);
const used = setVerdictLines(file ? JSON.parse(file) : null, process.env.VERDICT_LANGUAGE);
console.log(`language: ${used.language} · own lines: ${file ? linesFile : "no"} · examples: ${used.examples?.length ?? 0} · runs: ${runs}\n`);

// A competitive match: a clear top frag, a few mids, and a bottom frag with bad habits.
const P = (puuid: string, k: number, d: number, a: number, acs: number, adr: number, hs: number, kast: number, fk: number, fd: number, extra: Partial<RecapPlayer> = {}): RecapPlayer => ({
  puuid, riotName: null, teamId: "Blue", partyId: null, agentId: "", tier: 0, kills: k, deaths: d, assists: a, acs, adr, hsPercent: hs, kast, firstKills: fk, firstDeaths: fd, fourKs: 0, aces: 0, plants: 1, defuses: 0,
  bodyPercent: 100 - hs - 6, legPercent: 6, damageTaken: Math.round(adr * 0.9 + d * 2), afkRounds: 0,
  abilities: { grenade: 4, ability1: 6, ability2: 14, ultimate: 2 }, economy: { avgSpent: 2300 + acs, pistol: "Ghost", eco: "Sheriff", buy: "Vandal" }, ...extra,
});
const recap: MatchRecap = {
  matchId: "eval-0000", mapId: "", mapName: "Sunset", queue: "competitive", startedAt: new Date().toISOString(), lengthMinutes: 38, completed: true, rounds: 22,
  teams: [{ teamId: "Blue", won: false, roundsWon: 10 }, { teamId: "Red", won: true, roundsWon: 12 }],
  players: [
    P("top", 24, 14, 5, 301, 196, 31, 82, 5, 2, { fourKs: 1 }),
    P("mid", 17, 15, 6, 228, 151, 19, 77, 2, 2),
    P("mid2", 15, 16, 9, 204, 140, 17, 73, 1, 2),
    P("sup", 10, 16, 14, 171, 118, 14, 75, 0, 1),
    P("bot", 7, 19, 4, 112, 79, 8, 55, 1, 6, { afkRounds: 2, abilities: { grenade: 1, ability1: 2, ability2: 3, ultimate: 0 }, economy: { avgSpent: 3100, pistol: "Classic", eco: "Classic", buy: "Operator" } }),
    ...[1, 2, 3, 4, 5].map((i) => ({ ...P(`r${i}`, 15, 15, 5, 200, 140, 20, 70, 2, 2), teamId: "Red" })),
  ],
};

type Case = { name: string; prompt: Prompt; schema: unknown; fields: { key: string; player: RecapPlayer }[] };
const line = { type: "OBJECT", properties: { line: { type: "STRING" } }, required: ["line"] };
const cases: Case[] = [];
for (const mode of ["blame", "praise"] as const) {
  for (const who of ["bot", "mid", "top"]) {
    const j = judge(recap, who, mode)!;
    cases.push({ name: `${mode} · ${j.standing}`, prompt: judgementPrompt(j, null), schema: line, fields: [{ key: "line", player: j.target }] });
  }
}
for (const mode of ["blame", "praise"] as const) {
  const player = recap.players.find((p) => p.puuid === (mode === "blame" ? "bot" : "top"))!;
  cases.push({ name: `appeal · ${mode}`, prompt: appealPrompt({ mode, recap, player }, null), schema: line, fields: [{ key: "line", player }] });
}
const v = pickVerdict(recap, ["top", "mid", "bot"], "both", "top")!;
cases.push({ name: "squad · mvp", prompt: captionPrompt(v, null, 0, "mvp"), schema: line, fields: [{ key: "line", player: v.best! }] });
cases.push({ name: "squad · bottom", prompt: captionPrompt(v, null, 0, "bottom"), schema: line, fields: [{ key: "line", player: v.worst! }] });

const gemini = createGemini({ key });
let total = 0;
let passed = 0;
let groundedN = 0;
let pureN = 0;
let length = 0;
for (let run = 1; run <= runs; run++) {
  for (const c of cases) {
    let answer: Record<string, unknown> = {};
    try {
      answer = (await gemini.json(c.prompt.user, c.schema, { temperature: 1, what: `eval ${c.name}`, system: c.prompt.system, maxOutputTokens: 1024 })) as Record<string, unknown>;
    } catch (err) {
      console.log(`${c.name.padEnd(16)} ERROR ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    for (const f of c.fields) {
      const text = typeof answer[f.key] === "string" ? (answer[f.key] as string) : "";
      const g = grounded(text, factSheet(recap, f.player, null).numbers);
      const leak = englishLeak(text);
      const ok = lineOk(text, factSheet(recap, f.player, null).numbers);
      total++;
      passed += ok ? 1 : 0;
      groundedN += g ? 1 : 0;
      pureN += leak.length === 0 ? 1 : 0;
      length += text.length;
      console.log(`${`${c.name}${c.fields.length > 1 ? ` (${f.key})` : ""}`.padEnd(22)} ${ok ? "PASS" : "FAIL"} grounded=${g ? "y" : "n"} language=${leak.length ? `n [${leak.join(",")}]` : "y"} ${String(text.length).padStart(3)} chars\n    ${text.length > 400 ? `${text.slice(0, 400)}… (runaway)` : text}`);
    }
  }
}
const pct = (n: number) => `${total ? Math.round((100 * n) / total) : 0}%`;
console.log(`\nfirst answers: ${total} · pass ${pct(passed)} · grounded ${pct(groundedN)} · in the language ${pct(pureN)} · average ${total ? Math.round(length / total) : 0} chars`);
