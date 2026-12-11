// Agent voice lines for the web page's flex stage. valorant-api no longer carries them, so each agent's
// agent-select line ("{Agent}Pick.mp3") is looked up on the Valorant Fandom wiki once per catalog build.
// Only the file's address is kept: the page plays it from the wiki's own host.

import type { Http } from "./http.ts";
import { FANDOM_API, USER_AGENT } from "./links.ts";
import { log } from "./log.ts";

/** The wiki's file host; nothing else is accepted as a voice line from it. */
export const WIKI_MEDIA = "https://static.wikia.nocookie.net/";
const AUDIO = /\.(mp3|ogg|wav)$/i;

/** The wiki's file name for an agent's select line: letters and digits only ("KAY/O" → "KAYOPick.mp3"). */
export const pickFile = (agentName: string) => `File:${agentName.replace(/[^A-Za-z0-9]/g, "")}Pick.mp3`;

/** A voice line's address, if it may be played: valorant-api's media host, or an audio file on the wiki's. */
export function allowedVoice(url: string | null | undefined, fileTitle?: string): string | null {
  if (!url) return null;
  if (url.startsWith("https://media.valorant-api.com/")) return url;
  if (url.startsWith(WIKI_MEDIA) && (fileTitle ? AUDIO.test(fileTitle) : AUDIO.test(new URL(url).pathname.split("/revision/")[0] ?? ""))) return url;
  return null;
}

interface ImageInfoAnswer {
  query?: {
    normalized?: { from: string; to: string }[];
    pages?: Record<string, { title: string; missing?: string; imageinfo?: { url?: string }[] }>;
  };
}

/** Each agent's select line on the wiki, by agent id (lowercase UUID). Best-effort: an agent without one is left out,
 *  and the whole lookup gives null if the wiki can't be reached (the page then plays its own short sound). */
export async function resolveAgentVoices(http: Http, agents: Record<string, string>): Promise<Record<string, string> | null> {
  const ids = Object.keys(agents);
  if (!ids.length) return {};
  try {
    const found: Record<string, string> = {};
    for (let i = 0; i < ids.length; i += 50) {
      const batch = ids.slice(i, i + 50);
      const params = new URLSearchParams({ action: "query", format: "json", prop: "imageinfo", iiprop: "url", titles: batch.map((id) => pickFile(agents[id] as string)).join("|") });
      const res = await http.request(`${FANDOM_API}?${params}`, { headers: { "User-Agent": USER_AGENT }, timeoutMs: 15_000 });
      if (!res.ok) throw new Error(`Fandom API answered ${res.status}`);
      const query = ((await res.json()) as ImageInfoAnswer).query;
      if (!query?.pages) throw new Error("Fandom API answer has no pages");
      const normalized = new Map((query.normalized ?? []).map((n) => [n.from, n.to]));
      const pages = new Map(Object.values(query.pages).map((p) => [p.title, p]));
      for (const id of batch) {
        const asked = pickFile(agents[id] as string);
        const title = normalized.get(asked) ?? asked;
        const url = allowedVoice(pages.get(title)?.imageinfo?.[0]?.url, title);
        if (url) found[id] = url;
      }
    }
    log.info("found agent voice lines on Fandom", { agents: ids.length, lines: Object.keys(found).length });
    return found;
  } catch (err) {
    log.warn("could not look up agent voice lines on Fandom; the flex page plays its own sound", { error: err });
    return null;
  }
}
