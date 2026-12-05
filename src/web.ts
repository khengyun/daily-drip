// The wishlist web page: live search over every store skin, with pictures, at WEB_URL (on the
// owner's server, a Cloudflare tunnel route). Web-standard Request and Response only; src/http.ts
// runs it.
//
// Nobody signs in. ♥ Wishlist in /drip hands each member a private link: a token signed with a key
// derived from TOKEN_KEY, good for 10 minutes and once. It sits after "#", which browsers never send,
// so it stays out of server and proxy logs; the page trades it for a 14-day session token kept in the
// browser. Every API call carries that token; the server checks the signature and the expiry.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Catalog } from "./catalog.ts";
import type { UserShop } from "./commands.ts";
import { log } from "./log.ts";
import { S, type Strings } from "./strings.ts";
import { addEntry, MAX_ENTRIES, removeEntry } from "./wishlist.ts";

export const LINK_TTL_MS = 10 * 60_000;
export const SESSION_TTL_MS = 14 * 24 * 3_600_000;

export interface WebDeps {
  /** The page's public address, e.g. https://drip.example.com (no trailing slash). */
  baseUrl: string;
  /** The signing key (32 bytes). */
  key: Uint8Array;
  catalog: () => Catalog | null;
  /** The user's shop and wishlist; null if they haven't linked. */
  shopFor: (userId: string) => UserShop | null;
  /** Today's offer names for this shop, if fetched since the last reset. */
  todayFor: (shop: UserShop) => string[];
  /** Folder with index.html and app.js. */
  webDir: string;
  fontDir: string;
  now?: () => number;
}

/** A store skin as the page gets it: short keys, about 1,400 of them. */
export interface WebSkin {
  /** Name. */
  n: string;
  /** Gun. */
  w: string;
  /** Skin line, or null. */
  l: string | null;
  /** Rarity name, or null. */
  r: string | null;
  /** Rarity colour "rrggbb", or null. */
  c: string | null;
  /** Picture URL (valorant-api's media host), or null. */
  i: string | null;
}

const MEDIA = "https://media.valorant-api.com/";
const FONT_FILE = /^\/fonts\/(BricolageGrotesque-ExtraBold|Geist-Regular|Geist-Medium|Geist-SemiBold|GeistMono-Regular|GeistMono-SemiBold)\.ttf$/;

/** The page's words, from the strings table (so the lines file can translate them). */
const PAGE_STRINGS = [
  "actTitle", "actSearch", "actYours", "actEmpty", "actNoMatch", "actWatch", "actWatching", "actFull", "actLoading",
  "actOutside", "actExpired", "actFailed", "actResults", "actMoreResults", "wishInShop", "actAdded", "actRemoved", "actNotLinked",
] as const satisfies readonly (keyof Strings)[];

/** No scripts or connections but our own; pictures from valorant-api; never framed. */
const SECURITY_HEADERS = {
  "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: ${MEDIA}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

/** The signing key for web links, derived from TOKEN_KEY so the two never share a key. */
export function webKey(tokenKey: string): Uint8Array {
  return createHmac("sha256", Buffer.from(tokenKey.trim(), "base64")).update("daily-drip web links v1").digest();
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sign = (key: Uint8Array, payload: string) => b64(createHmac("sha256", key).update(payload).digest());

/** "l" (a link, once) or "s" (a session): kind.user.expires.nonce.signature. */
export function makeToken(key: Uint8Array, kind: "l" | "s", userId: string, expires: number): string {
  const payload = `${kind}.${userId}.${expires}.${b64(randomBytes(12))}`;
  return `${payload}.${sign(key, payload)}`;
}

/** The token's user and nonce if it is this kind, correctly signed and not expired. */
export function readToken(key: Uint8Array, kind: "l" | "s", token: string, now: number): { userId: string; nonce: string; expires: number } | null {
  const m = /^([ls])\.(\d{17,20})\.(\d{13})\.([\w-]{16})\.([\w-]{43})$/.exec(token);
  if (!m || m[1] !== kind) return null;
  const want = Buffer.from(sign(key, `${m[1]}.${m[2]}.${m[3]}.${m[4]}`));
  const got = Buffer.from(m[5] as string);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const expires = Number(m[3]);
  return expires > now ? { userId: m[2] as string, nonce: m[4] as string, expires } : null;
}

/** Store skins for the page: the base level the shop sells, with line, rarity and picture. Pure. */
export function webSkins(catalog: Catalog | null): WebSkin[] {
  const out = new Map<string, WebSkin>();
  for (const s of Object.values(catalog?.skins ?? {})) {
    if (s.level !== 1 || !s.tier || out.has(s.name)) continue;
    const tier = catalog?.tiers[s.tier];
    out.set(s.name, { n: s.name, w: s.weapon, l: s.collection, r: tier?.name ?? null, c: tier?.color ?? null, i: s.icon?.startsWith(MEDIA) ? s.icon : null });
  }
  return [...out.values()].sort((a, b) => a.n.localeCompare(b.n));
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS } });

export interface Web {
  handle(req: Request): Promise<Response>;
  /** A fresh private link to the page for this Discord user. */
  linkFor(userId: string): string;
}

export function createWeb(deps: WebDeps): Web {
  const now = deps.now ?? Date.now;
  /** Link nonces already traded for a session, until they expire anyway. */
  const used = new Map<string, number>();
  let skinsCache: { catalog: Catalog | null; body: string } | null = null;

  function userOf(req: Request): string | null {
    const token = /^Bearer (\S{60,120})$/.exec(req.headers.get("authorization") ?? "")?.[1];
    return token ? (readToken(deps.key, "s", token, now())?.userId ?? null) : null;
  }

  const state = (shop: UserShop) => ({ entries: shop.getWishlist(), today: deps.todayFor(shop), max: MAX_ENTRIES });

  async function file(path: string, type: string, cache: string): Promise<Response> {
    const body = await readFile(path).catch(() => null);
    return body ? new Response(body, { headers: { "content-type": type, "cache-control": cache, ...SECURITY_HEADERS } }) : new Response("not found", { status: 404 });
  }

  async function handle(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    try {
      if (req.method === "GET" && (path === "/" || path === "/index.html")) {
        // The script's address carries a fingerprint of its contents: proxies (Cloudflare gives .js
        // files a 4-hour browser cache, whatever we send) can then never pair a new page with an old script.
        const [html, js] = await Promise.all([readFile(join(deps.webDir, "index.html"), "utf8"), readFile(join(deps.webDir, "app.js"))]);
        const v = createHash("sha256").update(js).digest("hex").slice(0, 12);
        return new Response(html.replace('src="/app.js"', `src="/app.js?v=${v}"`), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", ...SECURITY_HEADERS } });
      }
      if (req.method === "GET" && path === "/app.js") {
        const versioned = new URL(req.url).searchParams.has("v");
        return await file(join(deps.webDir, "app.js"), "text/javascript; charset=utf-8", versioned ? "public, max-age=31536000, immutable" : "no-cache");
      }
      if (req.method === "GET" && (path === "/logo.png" || path === "/favicon.png")) return await file(join(deps.webDir, path.slice(1)), "image/png", "public, max-age=86400");
      if (req.method === "GET" && FONT_FILE.test(path)) return await file(join(deps.fontDir, path.slice("/fonts/".length)), "font/ttf", "public, max-age=2592000, immutable");
      if (req.method === "GET" && path === "/api/strings") return json(Object.fromEntries(PAGE_STRINGS.map((k) => [k, S()[k]])));
      if (req.method === "POST" && path === "/api/session") {
        const body = (await req.json().catch(() => null)) as { link?: unknown } | null;
        const link = typeof body?.link === "string" ? readToken(deps.key, "l", body.link, now()) : null;
        if (!link || used.has(link.nonce)) return json({ error: "expired", message: S().actExpired }, 401);
        for (const [nonce, until] of used) if (until <= now()) used.delete(nonce);
        used.set(link.nonce, link.expires);
        return json({ session: makeToken(deps.key, "s", link.userId, now() + SESSION_TTL_MS) });
      }
      if (path.startsWith("/api/")) {
        const userId = userOf(req);
        if (!userId) return json({ error: "expired", message: S().actExpired }, 401);
        if (path === "/api/skins" && req.method === "GET") {
          const catalog = deps.catalog();
          if (skinsCache?.catalog !== catalog) skinsCache = { catalog, body: JSON.stringify(webSkins(catalog)) };
          return new Response(skinsCache.body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "private, max-age=600", ...SECURITY_HEADERS } });
        }
        const shop = deps.shopFor(userId);
        if (!shop) return json({ error: "not linked", message: S().actNotLinked }, 403);
        if (path === "/api/wishlist" && req.method === "GET") return json(state(shop));
        if (path === "/api/wishlist" && req.method === "POST") {
          const body = (await req.json().catch(() => null)) as { add?: unknown; remove?: unknown } | null;
          const add = typeof body?.add === "string" ? body.add : null;
          const remove = typeof body?.remove === "string" ? body.remove : null;
          if (!add && !remove) return json({ error: "nothing to do" }, 400);
          const change = add ? addEntry(shop.getWishlist(), add) : removeEntry(shop.getWishlist(), remove as string);
          if (!change.ok) return json({ ...state(shop), error: change.reason }, 409);
          await shop.setWishlist(change.entries);
          return json(state(shop));
        }
      }
      return new Response("not found", { status: 404 });
    } catch (err) {
      log.warn("web request failed", { path, error: err });
      return json({ error: "server error" }, 500);
    }
  }

  return {
    handle,
    linkFor: (userId) => `${deps.baseUrl}/#${makeToken(deps.key, "l", userId, now() + LINK_TTL_MS)}`,
  };
}
