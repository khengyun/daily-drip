// Each skin picture's own colours, for the web page's cards: the three strongest hues of its PNG,
// worked out once per picture in the background and kept on disk (data/palettes.json). The PNG is
// decoded with the renderer the recap cards already use (src/notify/recapCard.ts).

import { readFile, writeFile } from "node:fs/promises";
import { log } from "./log.ts";
import { pixelsOf } from "./notify/recapCard.ts";

/** Up to three colours ("rrggbb"), strongest first: saturated, opaque, not near-black hues, by 30° bins.
 * A picture with no real colour (silver, white, black skins) gets its own average instead, so it still
 * has a light of its own. Pure. */
export function paletteFrom(px: Uint8Array): string[] {
  const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let n = 0, sr = 0, sg = 0, sb = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    const r = px[i] as number, g = px[i + 1] as number, b = px[i + 2] as number, a = px[i + 3] as number;
    if (a < 160) continue;
    n++; sr += r; sg += g; sb += b;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const sat = max ? (max - min) / max : 0;
    if (sat < 0.25 || max < 50) continue;
    let h = max === min ? 0 : max === r ? ((g - b) / (max - min)) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
    h = (h * 60 + 360) % 360;
    const bin = bins[Math.floor(h / 30) % 12] as (typeof bins)[number];
    const w = sat * sat * (max / 255);
    bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
  }
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  const strong = bins
    .filter((x) => x.w > 0.4)
    .sort((x, y) => y.w - x.w)
    .slice(0, 3)
    .map((x) => `${hex(x.r / x.w)}${hex(x.g / x.w)}${hex(x.b / x.w)}`);
  return strong.length || !n ? strong : [`${hex(sr / n)}${hex(sg / n)}${hex(sb / n)}`];
}

export interface Palettes {
  get(url: string | null): string[] | undefined;
  /** Works out the pictures not known yet, a few at a time, in the background. */
  fill(urls: string[]): Promise<void>;
  /** Bumped whenever a colour is added, so cached skin lists know to rebuild. */
  version(): number;
}

export function createPalettes(file: string, fetchFn: typeof fetch = fetch): Palettes {
  let known: Record<string, string[]> = {};
  let ver = 0;
  const loaded = readFile(file, "utf8")
    .then((t) => void (known = JSON.parse(t) as Record<string, string[]>))
    .catch(() => undefined);
  let running: Promise<void> | null = null;
  return {
    get: (url) => (url ? known[url] : undefined),
    version: () => ver,
    fill(urls) {
      running ??= (async () => {
        await loaded;
        // Unknown pictures, and any that came out empty before pictures without colour got their average.
        const todo = [...new Set(urls)].filter((u) => !known[u]?.length);
        if (!todo.length) return;
        log.info("working out skin colours", { pictures: todo.length });
        let done = 0;
        const worker = async () => {
          for (let url = todo.shift(); url; url = todo.shift()) {
            try {
              const res = await fetchFn(url, { signal: AbortSignal.timeout(15_000) });
              if (!res.ok) continue;
              known[url] = paletteFrom(await pixelsOf(new Uint8Array(await res.arrayBuffer())));
              ver++;
              if (++done % 100 === 0) await writeFile(file, JSON.stringify(known));
            } catch (err) {
              log.debug("skin colour failed", { url, error: err });
            }
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        await writeFile(file, JSON.stringify(known));
        log.info("skin colours ready", { pictures: Object.keys(known).length });
      })().finally(() => (running = null));
      return running;
    },
  };
}
