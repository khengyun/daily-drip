// The wishlist page: a 25-slot bento board you fill, today's shop beside it, and every store skin a
// keystroke away (name, gun, skin line, rarity, any word order, accents ignored), grouped by skin
// line + rarity. Tap a result and its art flies into its slot. Plain JavaScript, no build step; the
// server is src/web.ts.

const RARITY = ["ultra", "exclusive", "premium", "deluxe", "select"];
const MAX_TILES = 160;
const SESSION = "daily-drip.session";
const DAY = 86_400_000;

const $ = (sel, root = document) => root.querySelector(sel);
const svg = (body, cls = "i") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
// Lucide geometry: stroke 1.75 at 20px, 2 at 16px.
const ICON = {
  heart: (cls) => svg('<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>', `${cls} mark`),
  search: () => svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  close: (cls = "i s") => svg('<path d="M18 6 6 18M6 6l12 12"/>', cls),
  link: () => svg('<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>', "i s"),
  hex: () => svg('<path d="M12 2.5 20.5 7.25v9.5L12 21.5l-8.5-4.75v-9.5Z"/><path d="M12 2.5v19M3.5 7.25l17 9.5M20.5 7.25l-17 9.5"/>', "i s"),
  plus: () => svg('<path d="M12 5v14M5 12h14"/>', "i plus"),
  play: () => svg('<polygon points="6 3 20 12 6 21 6 3"/>', "i"),
  sound: () => svg('<path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.4 18.4a9 9 0 0 0 0-12.8"/>', "i s"),
  mute: () => svg('<path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z"/><path d="m22 9-6 6M16 9l6 6"/>', "i s"),
  // The section tabs: wishlist (heart), collection (gem), shops (bag), stats (bars), agents (a helmeted head), settings (sliders).
  wishlist: () => svg('<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>', "i s"),
  collection: () => svg('<path d="M6 3h12l4 6-10 12L2 9Z"/><path d="M11 3 8 9l4 12 4-12-3-6"/><path d="M2 9h20"/>', "i s"),
  shops: () => svg('<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>', "i s"),
  stats: () => svg('<path d="M3 3v18h18"/><path d="M8 17v-5M13 17V8M18 17v-9"/>', "i s"),
  agents: () => svg('<path d="M12 2a6 6 0 0 0-6 6v3l2 3h8l2-3V8a6 6 0 0 0-6-6Z"/><path d="M8.5 9.5h7"/><path d="M5 22a7 7 0 0 1 14 0"/>', "i s"),
  settings: () => svg('<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>', "i s"),
  eye: () => svg('<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>', "i s"),
};

const app = $("#app");
let T = {};
let skins = [];
let byName = new Map();
let state = { entries: [], today: [], offers: [], night: null, owned: null, max: 25 };
const SECTIONS = ["wishlist", "collection", "shops", "stats", "agents", "settings"];
let section = "wishlist";
const cache = {};
let statsWho = "all";
let session = null;
let query = "";

const fill = (text, values) => String(text ?? "").replace(/\{(\w+)\}/g, (m, k) => (k in values ? String(values[k]) : m));
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rarityRank = (r) => {
  const i = RARITY.findIndex((x) => fold(r).startsWith(x));
  return i < 0 ? RARITY.length : i;
};
const two = (n) => String(n).padStart(2, "0");
const rc = (s) => (s?.c ? `--rc:#${s.c}` : "");
/** A card in its skin's own colours (worked out on the server): CSS variables, and whether its fill needs light ink. */
function paint(s) {
  const p = s?.p;
  if (!p?.length) return { style: "", cls: "" };
  const [a, b = a, c = b] = p;
  const lum = (hex) => { const n = parseInt(hex, 16); const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]; };
  const avg = (lum(a) + lum(b)) / 2;
  return { style: `--s1:#${a};--s2:#${b};--s3:#${c};`, cls: avg < 0.2 ? "ink-light" : "" };
}
/** A label that rolls up on hover (Enhalation): the text, and a copy waiting below it. */
const roll = (label) => `<span class="roll" data-t="${esc(label)}"><span>${esc(label)}</span></span>`;
let justAdded = null;

let toastTimer = 0;
function toast(text, bad = false) {
  const el = $("#toast");
  el.textContent = text;
  el.className = "toast";
  void el.offsetWidth;
  el.className = `toast on${bad ? " bad" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), 2400);
}

function center(text) {
  app.className = "center";
  app.innerHTML = `<div class="panel">${esc(text)}</div>`;
}

async function api(path, init = {}) {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(session ? { authorization: `Bearer ${session}` } : {}), ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) {
    if (session) localStorage.removeItem(SESSION);
    throw Object.assign(new Error(body.message || T.actExpired), { fatal: true });
  }
  if (res.status === 403) throw Object.assign(new Error(body.message || T.actNotLinked), { fatal: true });
  if (!res.ok && !body.entries) throw new Error(body.error || `HTTP ${res.status}`);
  return { ok: res.ok, body };
}

// ---------- the wishlist's shape ----------

const isExact = (entry) => byName.has(fold(entry));
const patterns = () => state.entries.filter((e) => !isExact(e));
const exactSet = () => new Set(state.entries.filter(isExact).map(fold));
const todaySet = () => new Set(state.today.map(fold));
const ownedSet = () => new Set((state.owned ?? []).map(fold));
const vpOf = (name) => state.offers.find((o) => fold(o.name) === fold(name))?.vp ?? null;

function markOf(skin, exact, pats) {
  if (exact.has(fold(skin.n))) return "mine";
  const name = fold(skin.n);
  return pats.some((p) => name.includes(fold(p))) ? "covered" : "";
}

// ---------- search ----------

function search(q) {
  const tokens = fold(q).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const whole = fold(q).trim();
  const out = [];
  for (const s of skins) {
    const name = fold(s.n);
    const hay = `${name} ${fold(s.w)} ${fold(s.l)} ${fold(s.r)}`;
    if (!tokens.every((t) => hay.includes(t))) continue;
    const words = name.split(/\s+/);
    const score = name.startsWith(whole) ? 0 : tokens.every((t) => words.some((w) => w.startsWith(t))) ? 1 : tokens.every((t) => name.includes(t)) ? 2 : 3;
    out.push({ s, score });
  }
  return out.sort((a, b) => a.score - b.score);
}

/** Skin line + rarity groups (a line's knife can be rarer than its guns): best match, then rarest. */
function grouped(list) {
  const groups = new Map();
  for (const { s, score } of list) {
    const line = s.l ?? s.n;
    const key = `${line}|${s.r ?? ""}`;
    const g = groups.get(key) ?? { line, skin: s, score, skins: [] };
    g.score = Math.min(g.score, score);
    g.skins.push(s);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.score - b.score || rarityRank(a.skin.r) - rarityRank(b.skin.r) || a.line.localeCompare(b.line));
}

// ---------- drawing ----------

let cascade = 0;
function tile(s, mark, hit, cls = "", vp = null) {
  const owned = ownedSet().has(fold(s.n));
  const just = justAdded && fold(justAdded) === fold(s.n) ? "just" : "";
  const pt = paint(s);
  return `<div class="tile ${mark} ${hit ? "hit" : ""} ${owned ? "owned" : ""} ${just} ${pt.cls} ${cls}" style="--i:${cascade++};${pt.style}">
    <button class="open" data-open="${esc(s.n)}" aria-label="${esc(s.n)}"></button>
    <button class="heart" data-skin="${esc(s.n)}" aria-pressed="${mark === "mine"}" aria-label="${esc(mark === "mine" ? T.stageOn : T.stageAdd)}">${ICON.heart("i s")}</button>
    <span class="art">${s.i ? `<img loading="lazy" decoding="async" alt="" src="${esc(s.i)}">` : ""}</span>
    <span class="nm">${esc(s.n)}</span>
    <span class="gn">${esc(s.w)}${vp ? ` · <b class="vp">${vp.toLocaleString()} VP</b>` : ""}</span>
    ${hit ? `<span class="flag">${esc(T.wishInShop)}</span>` : owned ? `<span class="flag own">${esc(T.colOwnedMark)}</span>` : ""}
  </div>`;
}

function renderResults() {
  const box = $("#results");
  const q = query.trim();
  $(".clear").classList.toggle("on", query.length > 0);
  const exact = exactSet();
  const pats = patterns();
  const today = todaySet();
  box.hidden = false;
  cascade = 0;
  if (!q) {
    // Nothing typed: complete the sets already started, or (an empty list) the rarest skins.
    const lines = new Set([...state.entries.filter(isExact).map((e) => byName.get(fold(e))?.l), ...skins.filter((s) => pats.some((p) => fold(s.n).includes(fold(p)))).map((s) => s.l)].filter(Boolean));
    const owned = ownedSet();
    const missing = skins.filter((s) => lines.has(s.l) && markOf(s, exact, pats) === "" && !owned.has(fold(s.n)));
    const pool = missing.length ? missing : skins.filter((s) => rarityRank(s.r) === 0);
    const title = missing.length ? T.actSuggest : T.actRarest;
    box.innerHTML = `<div class="rhead"><h2 class="rtitle">${esc(title)}</h2></div>${grouped(pool.slice(0, 90).map((s) => ({ s, score: 0 })))
      .map(
        (g) => `<div class="line"><span class="name">${esc(g.line)}</span>${g.skin.r ? `<span class="chip" style="${rc(g.skin)}">${esc(g.skin.r)}</span>` : ""}</div>
        <div class="tiles">${[...g.skins].sort((a, b) => a.n.localeCompare(b.n)).map((s) => tile(s, "", today.has(fold(s.n)))).join("")}</div>`,
      )
      .join("")}`;
    return;
  }
  const found = search(q);
  const inNames = found.filter(({ s }) => fold(s.n).includes(fold(q))).length;
  const canWatch = q.length >= 2 && !state.entries.some((e) => fold(e) === fold(q)) && (inNames > 1 || found.length === 0);
  const watch = canWatch ? `<button class="watch" data-watch="${esc(q)}">${ICON.eye()}${roll(fill(T.actWatch, { q }))}</button>` : "";
  const count = found.length > MAX_TILES ? fill(T.actMoreResults, { shown: MAX_TILES, n: found.length }) : fill(T.actResults, { n: found.length });
  if (!found.length) {
    box.innerHTML = `<div class="rhead"><span>${esc(count)}</span>${watch}</div><div class="none">${esc(fill(T.actNoMatch, { q }))}</div>`;
    return;
  }
  const groups = grouped(found.slice(0, MAX_TILES));
  box.innerHTML = `<div class="rhead"><span>${esc(count)}</span>${watch}</div>${groups
    .map(
      (g) => `<div class="line"><span class="name">${esc(g.line)}</span>${g.skin.r ? `<span class="chip" style="${rc(g.skin)}">${esc(g.skin.r)}</span>` : ""}</div>
      <div class="tiles">${[...g.skins].sort((a, b) => a.n.localeCompare(b.n)).map((s) => tile(s, markOf(s, exact, pats), today.has(fold(s.n)))).join("")}</div>`,
    )
    .join("")}`;
}

function renderToday() {
  const box = $("#today");
  const exact = exactSet();
  const pats = patterns();
  const offers = state.today.map((n) => byName.get(fold(n))).filter(Boolean);
  const body = offers.length
    ? `<div class="offers">${offers.map((s) => tile(s, markOf(s, exact, pats), markOf(s, exact, pats) !== "", "", vpOf(s.n))).join("")}</div>`
    : `<div class="quiet">${esc(T.actNoToday)}</div>`;
  box.innerHTML = `<div class="thead"><h2>${esc(T.actToday)}</h2></div>${body}`;
  tickReset();
}

/** The board: today's hits 2x2 in the warm core, Ultra/Exclusive and watched names 2x1, the rest 1x1, then empty slots to 25. */
function renderBoard() {
  const board = $("#board");
  const today = todaySet();
  const exact = state.entries.filter(isExact).map((e) => byName.get(fold(e)));
  const pats = patterns();
  exact.sort((a, b) => Number(today.has(fold(b.n))) - Number(today.has(fold(a.n))) || rarityRank(a.r) - rarityRank(b.r) || (a.l ?? "").localeCompare(b.l ?? "") || a.n.localeCompare(b.n));
  let n = 0;
  const slots = exact.map((s) => {
    n++;
    const hit = today.has(fold(s.n));
    const size = hit ? "big" : rarityRank(s.r) <= 1 ? "w2" : "";
    const just = justAdded && fold(justAdded) === fold(s.n) ? "just" : "";
    const pt = paint(s);
    return `<div class="slot ${size} ${hit ? "hit" : ""} ${just} ${pt.cls}" style="--i:${n - 1};${pt.style}" data-slot="${esc(s.n)}" data-open="${esc(s.n)}" title="${esc(s.n)}">
      <div class="top"><span class="chip" style="${rc(s)}">${esc(hit ? T.wishInShop : (s.r ?? ""))}</span><span class="no">${two(n)}</span></div>
      <div class="art">${s.i ? `<img alt="" src="${esc(s.i)}">` : ""}</div>
      <div class="nm">${esc(s.n)}</div>
      <div class="gn">${esc(s.l ? `${s.w} · ${s.l}` : s.w)}</div>
      <button class="rm" data-remove="${esc(s.n)}" aria-label="${esc(fill(T.actRemove, { entry: s.n }))}">${ICON.close()}</button>
    </div>`;
  });
  for (const p of pats) {
    n++;
    const matches = skins.filter((s) => fold(s.n).includes(fold(p)));
    // A watched name wears the colours of the first skin it matches that has any.
    const pt = paint(matches.find((m) => m.p?.length));
    slots.push(`<div class="slot w2 pat ${pt.cls}" style="${pt.style}" data-slot="${esc(p)}">
      <div class="top"><span class="chip">${esc(fill(T.actWatchCount, { n: matches.length }))}</span><span class="no">${two(n)}</span></div>
      <div class="word">${esc(p)}</div>
      <div class="strip">${matches.slice(0, 3).map((s) => (s.i ? `<img alt="" loading="lazy" src="${esc(s.i)}">` : "")).join("")}</div>
      <button class="rm" data-remove="${esc(p)}" aria-label="${esc(fill(T.actRemove, { entry: p }))}">${ICON.close()}</button>
    </div>`);
  }
  for (let k = n + 1; k <= state.max; k++) {
    slots.push(`<button class="slot empty${k > n + 4 ? " more" : ""}" data-empty aria-label="${esc(T.actSearch)}"><span class="no">${two(k)}</span>${ICON.plus()}</button>`);
  }
  board.innerHTML = slots.join("");
  for (const count of document.querySelectorAll(".count")) {
    count.innerHTML = `<b>${two(state.entries.length)}</b>/ ${state.max}`;
    count.classList.toggle("full", state.entries.length >= state.max);
  }
  fitBoard();
}

// ---------- the picker: one long button opens the six sections as the wedges of a hexagon; search sits in the middle ----------

const navName = (k) => T[`nav${k[0].toUpperCase()}${k.slice(1)}`];
const PICK_KEY = "g";
/** The middle's short name. */
const FIND_WORD = () => T.navSearch;
/** The finder's opener, set when the shell is built (the middle of the hexagon opens search). */
let findFrom = null;

function switchHtml() {
  return `<button class="switch" data-pick aria-haspopup="dialog" aria-expanded="false"><span class="sw-now"></span><span class="kbd" aria-hidden="true">${PICK_KEY.toUpperCase()}</span>${ICON.hex()}</button>`;
}
function pickerHtml() {
  return `<div class="picker" id="picker" role="dialog" aria-modal="true" aria-label="sections" hidden>
      <div class="scrim" data-pick-shut></div>
      <div class="hex-scene"><div class="hex-tilt"><div class="picker-box"><nav class="hex" aria-label="sections"></nav></div></div></div>
    </div>`;
}

/** A flat-top hexagon filling its box (the box is 2R wide and √3R tall), in percent of the box. */
const HEX_Y = 100 / Math.sqrt(3);
const hexPt = (deg, r = 1) => [50 + 50 * r * Math.cos((deg * Math.PI) / 180), 50 + HEX_Y * r * Math.sin((deg * Math.PI) / 180)];
const pctPts = (pts) => pts.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(", ");
const svgPts = (pts) => pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");

/** One wedge or the hub: a blurred glass face clipped to its shape, a hairline drawn over it, its icon and name. */
function hexPiece({ cls, attrs, pts, rim, mark, style = "" }) {
  return `<div class="${cls}" role="button" tabindex="0" ${attrs} style="--clip:polygon(${pctPts(pts)});${style}">
      <span class="face"></span>
      <svg class="line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points="${svgPts(pts)}"/>${rim ? `<line class="rim" x1="${rim[0][0].toFixed(2)}" y1="${rim[0][1].toFixed(2)}" x2="${rim[1][0].toFixed(2)}" y2="${rim[1][1].toFixed(2)}"/>` : ""}</svg>
      ${mark}</div>`;
}

/** Builds the hexagon: six wedges (a 4px gap between them comes from drawing each a little smaller), search in the middle. */
function buildHex() {
  const nav = $(".hex");
  if (!nav) return;
  const W = nav.offsetWidth || 500;
  const shrink = 1 - 8 / W; // ≈ 4px each side
  const wedges = SECTIONS.map((k, i) => {
    const a0 = 240 + i * 60, a1 = a0 + 60, mid = a0 + 30;
    const corners = [[50, 50], hexPt(a0), hexPt(a1)];
    const c = [(corners[0][0] + corners[1][0] + corners[2][0]) / 3, (corners[0][1] + corners[1][1] + corners[2][1]) / 3];
    const pts = corners.map(([x, y]) => [c[0] + (x - c[0]) * shrink, c[1] + (y - c[1]) * shrink]);
    const [lx, ly] = hexPt(mid, 0.62);
    return hexPiece({
      cls: "slice",
      attrs: `data-pick-section="${k}" data-i="${i}" aria-label="${esc(navName(k))}" aria-current="${k === section}"`,
      pts,
      rim: [pts[1], pts[2]],
      style: `--dx:${Math.cos((mid * Math.PI) / 180).toFixed(3)};--dy:${Math.sin((mid * Math.PI) / 180).toFixed(3)};--ga:${mid + 90}deg;--i:${i}`,
      mark: `<span class="mark" style="left:${lx.toFixed(2)}%;top:${ly.toFixed(2)}%">${ICON[k]()}<b>${esc(navName(k))}</b></span>`,
    });
  }).join("");
  const hub = hexPiece({
    cls: "hub",
    attrs: `data-pick-find aria-label="${esc(T.actSearch)}"`,
    pts: Array.from({ length: 6 }, (_, i) => hexPt(i * 60, 0.3)),
    style: "--i:6",
    mark: `<span class="mark">${ICON.search()}<b>${esc(FIND_WORD())}</b></span>`,
  });
  nav.innerHTML = wedges + hub;
  sizeHex();
}

/** Type and icons follow the hexagon's size. */
function sizeHex() {
  const nav = $(".hex");
  if (!nav?.offsetWidth) return;
  const R = nav.offsetWidth / 2;
  nav.style.setProperty("--fs", `${Math.max(9.5, Math.min(13, R / 21)).toFixed(1)}px`);
  nav.style.setProperty("--is", `${Math.max(18, Math.min(28, R / 10)).toFixed(1)}px`);
}

/** The long button names the current section; the picker's wedge for it is lit. */
function updateHex() {
  const now = $(".switch .sw-now");
  if (now) now.innerHTML = `${ICON[section]()}<span>${esc(navName(section))}</span>`;
  $(".switch")?.setAttribute("aria-label", navName(section));
  for (const g of document.querySelectorAll(".hex .slice")) g.setAttribute("aria-current", String(g.dataset.pickSection === section));
}

const hex = { closing: 0 };
const picking = () => $("#picker")?.hidden === false;
const calmHex = () => reduced() || document.documentElement.classList.contains("lite");

function openPicker() {
  const picker = $("#picker");
  if (!picker || picking()) return;
  clearTimeout(hex.closing);
  picker.classList.remove("out");
  picker.hidden = false;
  $(".switch")?.setAttribute("aria-expanded", "true");
  buildHex();
  $(`.hex .slice[data-pick-section="${section}"]`)?.focus({ preventScroll: true });
}
function shutPicker(then, refocus = true) {
  const picker = $("#picker");
  if (!picker || !picking()) return;
  $(".switch")?.setAttribute("aria-expanded", "false");
  if (refocus) $(".switch")?.focus({ preventScroll: true });
  const done = () => { picker.hidden = true; picker.classList.remove("out"); $(".hex-tilt")?.style.removeProperty("--rx"); $(".hex-tilt")?.style.removeProperty("--ry"); then?.(); };
  if (reduced()) return done();
  picker.classList.add("out");
  hex.closing = setTimeout(done, 150);
}
/** A wedge picked: it presses in for a moment, the picker closes, then the section opens (with its wipe). */
function pickSection(g) {
  const k = g.dataset.pickSection;
  for (const s of document.querySelectorAll(".hex .slice")) s.setAttribute("aria-current", String(s === g));
  if (reduced()) return shutPicker(() => go(k));
  g.classList.add("pressed");
  setTimeout(() => shutPicker(() => go(k)), 140);
}
/** The middle: the picker gives way to the finder. */
function pickFind() {
  shutPicker(() => findFrom?.($(".switch")), false);
}

/** The hexagon leans a few degrees toward the pointer, measured on the scene (which never moves), so it can't feed back. */
function leanHex(e) {
  const scene = $(".hex-scene"), tilt = $(".hex-tilt");
  if (!scene || !tilt || calmHex() || $("#picker")?.classList.contains("out")) return;
  const r = scene.getBoundingClientRect();
  const px = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2));
  const py = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2));
  tilt.style.setProperty("--ry", `${(px * 4).toFixed(2)}deg`);
  tilt.style.setProperty("--rx", `${(-py * 4).toFixed(2)}deg`);
}

/** In the picker: arrows walk the ring, Enter and Space pick, Esc closes, Tab goes wedges → search and stays inside. */
function pickerKeys(e) {
  if (e.key === "Escape") {
    e.stopPropagation();
    return shutPicker();
  }
  if (e.key === "Tab") {
    const stops = [...document.querySelectorAll("#picker .slice, #picker .hub")];
    const at = stops.indexOf(document.activeElement);
    e.preventDefault();
    return void stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
  }
  if ((e.key === "Enter" || e.key === " ") && e.target.closest?.(".hex .slice, .hex .hub")) {
    e.preventDefault();
    const b = e.target.closest(".hex .slice, .hex .hub");
    return void (b.classList.contains("hub") ? pickFind() : pickSection(b));
  }
  const g = e.target.closest?.(".hex .slice");
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!g || !step) return;
  e.preventDefault();
  const n = SECTIONS.length;
  $(`.hex .slice[data-i="${(Number(g.dataset.i) + step + n) % n}"]`)?.focus();
}

function wirePicker(openFinder) {
  const picker = $("#picker");
  if (!picker) return;
  findFrom = openFinder;
  updateHex();
  new ResizeObserver(() => { if (picking()) buildHex(); }).observe($(".hex"));
  picker.addEventListener("keydown", pickerKeys);
  picker.addEventListener("pointermove", leanHex, { passive: true });
  picker.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.target.closest(".hub")) return pickFind();
    const g = e.target.closest(".slice");
    if (g) return pickSection(g);
    // Anywhere else closes it: the scrim, and the empty corners around the hexagon.
    shutPicker();
  });
  $(".switch").addEventListener("click", (e) => { e.stopPropagation(); openPicker(); });
  // "G" opens it from anywhere (not while typing, and not over the finder or a skin's stage).
  document.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== PICK_KEY || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.("input, textarea")) return;
    if (picking() || $("#finder")?.hidden === false || document.documentElement.classList.contains("staged")) return;
    e.preventDefault();
    openPicker();
  });
}

/** Sizes the board to the space it has, so the page never scrolls: picks the column count that gives the
 *  largest cells; if all 25 slots would make them too small, shows only the open slots that fill the last row. */
function fitBoard() {
  const board = $("#board");
  const wrap = $(".board-wrap");
  if (!board || board.hidden || !wrap) return;
  const W = wrap.clientWidth;
  const H = wrap.clientHeight;
  if (!W || !H) return;
  const gap = parseFloat(getComputedStyle(board).rowGap) || 6;
  const slots = [...board.children];
  const empties = slots.filter((s) => s.matches(".empty"));
  const filled = slots.filter((s) => !s.matches(".empty"));
  const used = filled.reduce((a, s) => a + (s.matches(".big") ? 4 : s.matches(".w2") ? 2 : 1), 0);
  const minCols = filled.some((s) => s.matches(".big, .w2")) ? 2 : 1;
  const best = (units) => {
    let top = null;
    for (let c = minCols; c <= 14; c++) {
      const r = Math.max(1, Math.ceil(units / c));
      const size = Math.min((W - (c - 1) * gap) / c, (H - (r - 1) * gap) / r);
      if (!top || size > top.size) top = { c, r, size };
    }
    return top;
  };
  const min = W < 600 ? 70 : 104;
  let fit = best(used + empties.length);
  if (fit.size < min && empties.length) fit = best(used + 1);
  const apply = () => {
    const show = Math.min(empties.length, Math.max(1, fit.c * fit.r - used));
    empties.forEach((e, i) => (e.hidden = i >= show));
    board.style.setProperty("--cols", String(fit.c));
    board.style.setProperty("--rows", String(fit.r));
  };
  apply();
  // Wide and big slots can leave holes the dense flow can't fill: one more row while anything spills.
  for (let k = 0; k < 3 && board.scrollHeight > board.clientHeight + 1; k++) {
    fit = { ...fit, r: fit.r + 1 };
    apply();
  }
}

function render() {
  renderBoard();
  renderToday();
  renderResults();
  renderSection();
  updateHex();
}

// ---------- sections ----------

/** The section whose panels slide in when its content lands (once, after a tab change). */
let opening = null;
/** False until the first section is shown: the page's first paint isn't a tab change. */
let booted = false;
const still = () => reduced() || document.documentElement.classList.contains("lite");
const EASE_OPEN = "cubic-bezier(.16, 1, .3, 1)";

/** A tab's pane opens from the console's side to the right: a soft wipe with a short slide. */
function openPane(el) {
  if (!el) return;
  for (const a of el.getAnimations()) if (a.id === "open") a.cancel();
  const frames = still()
    ? [{ opacity: 0 }, { opacity: 1 }]
    : [
        { clipPath: "inset(0 100% 0 0 round 22px)", transform: "translateX(-28px)", opacity: 0.35 },
        { clipPath: "inset(0 0% 0 0 round 0px)", transform: "translateX(0)", opacity: 1 },
      ];
  el.animate(frames, { id: "open", duration: still() ? 180 : 560, easing: still() ? "linear" : EASE_OPEN });
}

/** The pane's panels follow the wipe, one after another. */
function openPanels(el) {
  if (!el || still()) return;
  [...el.children].slice(0, 10).forEach((c, i) =>
    c.animate([{ opacity: 0, transform: "translateX(-22px)" }, { opacity: 1, transform: "translateX(0)" }], { duration: 460, delay: 90 + i * 60, easing: EASE_OPEN, fill: "backwards" }),
  );
}

function go(name) {
  const before = section;
  section = SECTIONS.includes(name) ? name : "wishlist";
  if (location.hash !== `#/${section}`) history.replaceState(null, "", `#/${section}`);
  updateHex();
  $("#board").hidden = section !== "wishlist";
  $("#view").hidden = section === "wishlist";
  $(".page")?.classList.toggle("on-wishlist", section === "wishlist");
  fitBoard();
  const changed = before !== section && booted;
  booted = true;
  opening = changed ? section : null;
  renderSection();
  if (changed) openPane(section === "wishlist" ? $("#board") : $("#view"));
}

async function load(key, path) {
  if (!cache[key]) cache[key] = api(path).then((r) => r.body).catch((err) => { delete cache[key]; throw err; });
  return cache[key];
}

function renderSection() {
  const view = $("#view");
  if (!view || section === "wishlist") return;
  const landed = () => {
    if (opening !== section) return;
    opening = null;
    openPanels(view);
  };
  if (section === "collection") {
    view.innerHTML = collectionHtml();
    return landed();
  }
  const draw = { shops: [shopsHtml, "shops", "/api/shops"], stats: [statsHtml, "stats", "/api/stats"], agents: [agentsHtml, "agents", "/api/agents"], settings: [settingsHtml, "settings", "/api/settings"] }[section];
  if (!draw) return;
  const [html, key, path] = draw;
  if (!cache[key]) view.innerHTML = `<div class="view-note panel">${esc(T.actLoading)}</div>`;
  load(key, path)
    .then((data) => {
      if (section !== key) return;
      view.innerHTML = html(data);
      landed();
    })
    .catch((err) => { if (err.fatal) center(err.message); else view.innerHTML = `<div class="view-note panel">${esc(fill(T.actFailed, { why: err.message }))}</div>`; });
}

function collectionHtml() {
  cascade = 0;
  if (!state.owned) return `<div class="view-note panel">${esc(T.colNone)}</div>`;
  const owned = ownedSet();
  const exact = exactSet();
  const pats = patterns();
  const lines = new Map();
  for (const s of skins) {
    if (!s.l) continue;
    const g = lines.get(s.l) ?? { line: s.l, all: [], have: 0 };
    g.all.push(s);
    if (owned.has(fold(s.n))) g.have++;
    lines.set(s.l, g);
  }
  const started = [...lines.values()].filter((g) => g.have > 0).sort((a, b) => b.have / b.all.length - a.have / a.all.length || b.have - a.have);
  return `<div class="view-head"><h2>${esc(T.colTitle)}</h2><span class="overline">${esc(fill(T.colOwned, { n: owned.size }))}</span></div>
    <div class="sets">${started
      .map((g) => {
        const pct = Math.round((g.have / g.all.length) * 100);
        const sorted = [...g.all].sort((a, b) => Number(owned.has(fold(b.n))) - Number(owned.has(fold(a.n))) || a.n.localeCompare(b.n));
        return `<section class="set panel" style="--pct:${pct / 100}">
          <div class="set-head"><span class="name">${esc(g.line)}</span><span class="frac"><b>${g.have}</b>/${g.all.length}</span></div>
          <div class="progress"><i></i></div>
          <div class="tiles">${sorted.map((s) => tile(s, markOf(s, exact, pats), false, owned.has(fold(s.n)) ? "" : "missing")).join("")}</div>
        </section>`;
      })
      .join("")}</div>`;
}

function shopsHtml(list) {
  cascade = 0;
  const night = state.night;
  const left = (iso) => { const ms = Date.parse(iso) - Date.now(); return `${Math.floor(ms / 86_400_000)}d ${Math.floor((ms % 86_400_000) / 3_600_000)}h`; };
  const nightHtml = night
    ? `<section class="night panel"><div class="set-head"><span class="name">${esc(T.nightTitle)}</span><span class="overline">${esc(fill(T.nightLeft, { time: left(night.expiresAt) }))}</span></div>
        <div class="tiles">${night.offers.map((o) => { const s = byName.get(fold(o.name)); return s ? tile(s, markOf(s, exactSet(), patterns()), false, "deal", o.discountedVp).replace("</button>", `<span class="off">-${o.percent ?? "?"}%</span></button>`) : ""; }).join("")}</div></section>`
    : "";
  const people = [...list].sort((a, b) => Number(b.self) - Number(a.self) || (a.name ?? "").localeCompare(b.name ?? ""));
  return `<div class="view-head"><h2>${esc(T.shopsTitle)}</h2></div>${nightHtml}
    ${people.length ? `<div class="people">${people
      .map((p) => `<section class="person panel"><div class="set-head"><span class="name">${esc(p.self ? T.shopsYou : (p.name ?? "?"))}</span></div>
        <div class="tiles four">${p.offers.map((o) => { const s = byName.get(fold(o.name)); return s ? tile(s, markOf(s, exactSet(), patterns()), markOf(s, exactSet(), patterns()) === "mine" && p.self, "", o.vp) : ""; }).join("")}</div></section>`)
      .join("")}</div>` : `<div class="view-note panel">${esc(T.shopsNone)}</div>`}`;
}

const PLAYER_COLORS = ["#fab387", "#cba6f7", "#94e2d5", "#f5c2e7", "#89dceb", "#a6e3a1", "#f9e2af", "#eba0ac"];

function statsHtml(rows) {
  if (!rows.length) return `<div class="view-head"><h2>${esc(T.statsTitle)}</h2></div><div class="view-note panel">${esc(T.statsNone)}</div>`;
  const players = new Map();
  for (const r of [...rows].sort((a, b) => a.at.localeCompare(b.at))) {
    const p = players.get(r.puuid) ?? { puuid: r.puuid, name: r.riotName, rows: [] };
    p.name = r.riotName ?? p.name;
    p.rows.push(r);
    players.set(r.puuid, p);
  }
  const list = [...players.values()].sort((a, b) => b.rows.length - a.rows.length);
  list.forEach((p, i) => (p.color = PLAYER_COLORS[i % PLAYER_COLORS.length]));
  const shown = statsWho === "all" ? list : list.filter((p) => p.puuid === statsWho);
  const avg = (xs) => { const v = xs.filter((x) => typeof x === "number"); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const sum = (xs) => xs.reduce((a, b) => a + (b ?? 0), 0);
  const fmt = (x, d = 0) => (x === null || Number.isNaN(x) ? "–" : x.toFixed(d));
  const nm = (p) => esc((p.name ?? "?").split("#")[0]);
  const chips = `<div class="who"><i class="pill" aria-hidden="true"></i><button data-who="all" aria-current="${statsWho === "all"}">${roll(T.statsEveryone)}</button>${list.map((p) => `<button data-who="${esc(p.puuid)}" aria-current="${statsWho === p.puuid}"><i style="background:${p.color}"></i>${roll((p.name ?? "?").split("#")[0])}</button>`).join("")}</div>`;
  const table = `<table class="table"><thead><tr><th></th><th>${esc(T.statsMatches)}</th><th>${esc(T.statsWin)}</th><th>${esc(T.statsAcs)}</th><th>${esc(T.statsKd)}</th><th>${esc(T.statsHs)}</th></tr></thead><tbody>${shown
    .map((p) => { const r = p.rows; const wins = r.filter((x) => x.result === "win").length; const kd = sum(r.map((x) => x.kills)) / Math.max(1, sum(r.map((x) => x.deaths)));
      return `<tr><td><i style="background:${p.color}"></i>${nm(p)}</td><td>${r.length}</td><td>${fmt((wins / r.length) * 100)}%</td><td>${fmt(avg(r.map((x) => x.acs)))}</td><td>${fmt(kd, 2)}</td><td>${fmt(avg(r.map((x) => x.hs)))}%</td></tr>`; })
    .join("")}</tbody></table>`;
  // ACS, match by match: the last 30 per player, oldest on the left.
  const W = 1000, H = 280, pad = 34;
  const series = shown.map((p) => ({ p, pts: p.rows.slice(-30).map((r) => r.acs).filter((x) => typeof x === "number") }));
  const maxN = Math.max(2, ...series.map((x) => x.pts.length));
  const maxY = Math.max(100, ...series.flatMap((x) => x.pts)) * 1.08;
  const X = (i) => pad + (i / (maxN - 1)) * (W - pad * 2);
  const Y = (v) => H - pad - (v / maxY) * (H - pad * 2);
  const grid = [0, 100, 200, 300, 400].filter((v) => v < maxY).map((v) => `<line x1="${pad}" x2="${W - pad}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${pad - 8}" y="${Y(v) + 4}" class="gt">${v}</text>`).join("");
  const lines = series.map(({ p, pts }) => `<polyline points="${pts.map((v, i) => `${X(i)},${Y(v)}`).join(" ")}" style="stroke:${p.color}"/>${pts.map((v, i) => `<circle cx="${X(i)}" cy="${Y(v)}" r="4" style="fill:${p.color}"><title>${nm(p)} · ${v}</title></circle>`).join("")}`).join("");
  const chart = `<figure class="chart panel"><figcaption class="overline">${esc(T.statsAcsChart)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(T.statsAcsChart)}">${grid}${lines}</svg></figure>`;
  const rowsShown = shown.flatMap((p) => p.rows);
  const by = (key) => { const m = new Map(); for (const r of rowsShown) { const g = m.get(r[key]) ?? { k: r[key], n: 0, w: 0, acs: [] }; g.n++; if (r.result === "win") g.w++; g.acs.push(r.acs); m.set(r[key], g); } return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 6); };
  const list2 = (title, groups) => `<section class="panel facts"><div class="overline">${esc(title)}</div>${groups.map((g) => `<div class="fact"><span>${esc(g.k)}</span><span class="bar"><i style="--w:${g.n / groups[0].n}"></i></span><span>${g.n} · ${fmt((g.w / g.n) * 100)}% · ${fmt(avg(g.acs))}</span></div>`).join("")}</section>`;
  return `<div class="view-head"><h2>${esc(T.statsTitle)}</h2></div>${chips}<div class="stats-grid">${chart}<section class="panel">${table}</section>${list2(T.statsAgents, by("agent"))}${list2(T.statsMaps, by("map"))}</div>`;
}

// ---------- agents: the #1 agent as a mastery-style card, its numbers, and every agent owned ----------

let agentPick = null;
let agentBoardData = null;
const agentVars = (a) => {
  const [c1 = "313244", c2 = "11111b", c3 = c1] = a.colors ?? [];
  return `--a1:#${c1};--a2:#${c2};--a3:#${c3};`;
};
const pct = (x) => `${Math.round(x * 100)}%`;
const num = (x, d = 0) => (typeof x === "number" && !Number.isNaN(x) ? x.toFixed(d) : "–");

function agentCard(a, top) {
  const s = a.stats;
  return `<button class="ag-card" data-flex="${esc(a.id)}" style="${agentVars(a)}" aria-label="${esc(`${T.agFlex}: ${a.name}`)}">
    <span class="ag-bgc"></span><span class="ag-word" style="background-image:url('${esc(a.background)}')"></span>
    <img class="ag-por" alt="" src="${esc(a.portrait)}">
    <span class="ag-top"><span class="ag-role">${a.roleIcon ? `<img alt="" src="${esc(a.roleIcon)}">` : ""}${esc(a.role ?? "")}</span>${top ? `<span>${esc(T.agTop)}</span>` : ""}</span>
    ${s ? `<span class="ag-badge"><small>${esc(T.agGames)}</small><b>${s.games}</b></span>` : ""}
    <span class="ag-foot"><span class="ag-name">${esc(a.name)}</span>
      ${s ? `<span class="ag-line">${esc(T.agWin)} ${pct(s.winRate)} · ${esc(T.agKd)} ${num(s.kd, 2)}</span><span class="ag-bar"><i style="--w:${s.winRate}"></i></span>` : `<span class="ag-line">${esc(fill(T.agNoGames, { agent: a.name }))}</span>`}
    </span>
    <span class="ag-sheen"></span><span class="ag-foil"></span>
  </button>`;
}

function agentStatsHtml(a) {
  const s = a.stats;
  if (!s) return `<div class="ag-stats panel"><div class="view-note">${esc(fill(T.agNoGames, { agent: a.name }))}</div></div>`;
  const tile = (v, label, hot = false) => `<div class="ag-s${hot ? " hot" : ""}"><b>${v}</b>${esc(label)}</div>`;
  return `<div class="ag-stats panel">
    <div class="ag-grid">
      ${tile(s.games, T.agGames)}${tile(pct(s.winRate), T.agWin, s.winRate >= 0.5)}${tile(num(s.kd, 2), T.agKd, s.kd >= 1)}
      ${tile(num(s.acs), T.agAcs)}${tile(`${num(s.hs)}%`, T.agHs)}${tile(num(s.adr), T.agAdr)}
      ${tile(s.kills, T.agKills)}${tile(s.assists, T.agAssists)}${tile(s.wins, T.agWins)}
    </div>
    ${s.bestMap ? `<div class="ag-row"><span class="overline">${esc(T.agBestMap)}</span><b>${esc(s.bestMap.name)}</b><span class="overline">${pct(s.bestMap.winRate)} · ${s.bestMap.games}</span></div>` : ""}
    <div class="ag-row"><span class="overline">${esc(fill(T.agForm, { n: s.form.length }))}</span><span class="ag-form">${s.form.map((r) => `<i class="${r}">${r.toUpperCase()}</i>`).join("")}</span></div>
  </div>`;
}

function agentsHtml(board) {
  agentBoardData = board;
  if (!board.agents.length) return `<div class="view-note panel">${esc(T.statsNone)}</div>`;
  const pick = board.agents.find((a) => a.id === agentPick) ?? board.agents.find((a) => a.id === board.top) ?? board.agents[0];
  agentPick = pick.id;
  const list = board.agents
    .map((a) => `<button class="ag-pick" data-agent="${esc(a.id)}" aria-current="${a.id === pick.id}" title="${esc(a.name)}" style="${agentVars(a)}">${a.icon ? `<img alt="" src="${esc(a.icon)}">` : esc(a.name.slice(0, 2))}${a.stats ? `<small>${a.stats.games}</small>` : ""}</button>`)
    .join("");
  return `<div class="agents">
    ${agentCard(pick, pick.id === board.top)}
    <div class="ag-side">
      ${agentStatsHtml(pick)}
      <div class="ag-roster panel"><div class="set-head"><span class="overline">${esc(fill(T.agOwned, { n: board.agents.length }))}</span></div>
        <div class="ag-list">${list}</div>
        ${board.ownedKnown ? "" : `<div class="ag-note">${esc(T.agOwnedGuess)}</div>`}
      </div>
    </div>
  </div>`;
}

/** The words for flex sharing (the strings table; the brand stays as it is). */
const W_FLEX = {
  share: () => T.flexShare,
  copied: () => T.flexCopied,
  turnOn: () => T.flexTurnOn,
  setShare: () => T.setShare,
  setShareHint: () => T.setShareHint,
  setShareNoName: () => T.setShareNoName,
  copy: () => T.flexCopy,
  notShared: () => T.flexNotShared,
  own: () => "daily-drip",
};

// ---------- the flex stage's sound (removable as a block): the agent's voice line (the Fandom wiki's select
// line, found at catalog build), else a short reveal made in the browser (no file); the ring pulses with it ----------

const W_SOUND = { play: () => T.flexPlay };
let flexAudio = null;
/** A reveal, about 1.5s: a filtered noise swell rising into a three-note chime. Returns its output and end. */
function revealSting(ctx) {
  const out = ctx.createGain();
  out.gain.value = 0.6;
  const t = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * 1.2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buf;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = 1.2;
  band.frequency.setValueAtTime(300, t);
  band.frequency.exponentialRampToValueAtTime(3200, t + 0.5);
  const swell = ctx.createGain();
  swell.gain.setValueAtTime(0.0001, t);
  swell.gain.exponentialRampToValueAtTime(0.35, t + 0.45);
  swell.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
  noise.connect(band).connect(swell).connect(out);
  noise.start(t);
  noise.stop(t + 1.2);
  for (const [f, at] of [[659.25, 0.42], [987.77, 0.5], [1318.5, 0.58]]) {
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(0.22, t + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + 1);
    o.connect(g).connect(out);
    o.start(t + at);
    o.stop(t + at + 1.05);
  }
  return { out, end: t + 1.7 };
}
/** Voice lines, fetched once each. The wiki's host refuses requests without a referrer (and this page sends
 *  none), so this one request sends the page's origin only; the file is decoded and played through Web Audio. */
const flexVoices = new Map();
function loadVoice(ctx, url) {
  if (!flexVoices.has(url)) {
    const loading = fetch(url, { mode: "cors", credentials: "omit", referrerPolicy: "origin" })
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`voice ${r.status}`))))
      .then((bytes) => ctx.decodeAudioData(bytes));
    loading.catch(() => flexVoices.delete(url));
    flexVoices.set(url, loading);
  }
  return flexVoices.get(url);
}
/** Adds the speaker button to a flex stage; plays at once when `auto` (opened by a click, sound on). Returns stop.
 *  The agent's voice line when there is one and it loads; otherwise the short reveal. The ring follows the level. */
function flexSound(el, a, { auto = false } = {}) {
  const btn = document.createElement("button");
  btn.className = "fx-sound";
  btn.setAttribute("aria-label", W_SOUND.play());
  btn.innerHTML = `${ICON.sound()}<span>${esc(W_SOUND.play())}</span>`;
  el.append(btn);
  const calm = reduced() || document.documentElement.classList.contains("lite");
  let source = null, raf = 0, run = 0;
  const level = (v) => el.style.setProperty("--pulse", v.toFixed(3));
  const stop = () => {
    run++;
    cancelAnimationFrame(raf);
    try { source?.stop(); } catch {}
    source = null;
    el.classList.remove("sounding");
    level(0);
  };
  const play = async () => {
    stop();
    const mine = run;
    try {
      flexAudio ??= new AudioContext();
      if (flexAudio.state === "suspended") await flexAudio.resume();
    } catch {
      btn.hidden = true;
      return;
    }
    let out, end;
    let why = "no voice line for this agent";
    const voice = a.voice ? await loadVoice(flexAudio, a.voice).catch((err) => ((why = `voice failed: ${err?.message ?? err}`), null)) : null;
    if (mine !== run) return;
    console.info(`[daily-drip] flex sound: ${voice ? `${a.name}'s voice (${decodeURIComponent(a.voice.split("/images/")[1]?.split("/revision")[0] ?? a.voice)})` : `the chime (${why})`}`);
    if (voice) {
      source = flexAudio.createBufferSource();
      source.buffer = voice;
      out = flexAudio.createGain();
      out.gain.value = 0.6;
      source.connect(out);
      source.start();
      end = flexAudio.currentTime + voice.duration + 0.05;
    } else ({ out, end } = revealSting(flexAudio));
    const meter = flexAudio.createAnalyser();
    meter.fftSize = 256;
    out.connect(meter).connect(flexAudio.destination);
    const wave = new Uint8Array(meter.frequencyBinCount);
    el.classList.add("sounding");
    const tick = () => {
      if (mine !== run) return;
      meter.getByteTimeDomainData(wave);
      let peak = 0;
      for (const v of wave) peak = Math.max(peak, Math.abs(v - 128));
      if (!calm) level(Math.min(1, peak / 48));
      if (flexAudio.currentTime < end) raf = requestAnimationFrame(tick);
      else stop();
    };
    raf = requestAnimationFrame(tick);
  };
  btn.addEventListener("click", (e) => { e.stopPropagation(); void play(); });
  if (auto) void play();
  return stop;
}

/** Show off: one of your agents on the stage (from the agents page). */
function openFlex(id) {
  const a = agentBoardData?.agents.find((x) => x.id === id);
  if (!a || $(".flex")) return;
  flexStage(a, { share: agentBoardData.share ?? null });
}

/** A shared flex, opened from /?flex=Name-TAG: no sign-in, only the stage, and a way back to daily-drip. */
async function publicFlexPage(id) {
  // Revalidated every time: proxies may keep it 5 minutes, this browser shouldn't show a stale flex.
  const res = await fetch(`/api/flex?id=${encodeURIComponent(id)}`, { cache: "no-cache" }).catch(() => null);
  const f = res?.ok ? await res.json().catch(() => null) : null;
  if (!f?.agent) return center(W_FLEX.notShared());
  document.title = `${f.riotName} · daily-drip`;
  app.className = "";
  app.innerHTML = "";
  flexStage({ ...f.agent, stats: f.stats }, { open: f.riotName });
}

/** The agent on a stage that turns under the pointer, its layers at different depths.
 *  `share`: the viewer's own sharing state (adds a Share button); `open`: a public page for this Riot ID (no close). */
function flexStage(a, { share = null, open = null } = {}) {
  const s = a.stats;
  const tile = (v, label) => `<div class="ag-s"><b>${v}</b>${esc(label)}</div>`;
  const el = document.createElement("div");
  el.className = "flex";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", a.name);
  el.style.cssText = agentVars(a);
  el.innerHTML = `<div class="fx-room"></div><div class="fx-floor"></div>
    <div class="fx-rig"><div class="fx-word" style="background-image:url('${esc(a.background)}')"></div><div class="fx-ring"></div>
      <img class="fx-ghost" alt="" src="${esc(a.portrait)}"><img class="fx-por" alt="" src="${esc(a.portrait)}">
      ${Array.from({ length: 22 }, (_, i) => `<i class="fx-p" style="left:${(i * 37) % 90 + 5}%;--x:${((i * 53) % 80) - 40}px;--z:${((i * 71) % 300) - 150}px;animation-duration:${3 + (i % 5)}s;animation-delay:-${i % 6}s"></i>`).join("")}
      <div class="fx-name"><small>${esc([open, a.role, s ? `${s.games} ${T.agGames}` : null].filter(Boolean).join(" · "))}</small>${esc(a.name)}</div>
      ${s ? `<div class="fx-stats"><div class="ag-grid">${tile(pct(s.winRate), T.agWin)}${tile(num(s.kd, 2), T.agKd)}${tile(num(s.acs), T.agAcs)}${tile(`${num(s.hs)}%`, T.agHs)}${tile(num(s.adr), T.agAdr)}${tile(s.wins, T.agWins)}</div>
        ${s.bestMap ? `<div class="ag-row"><span class="overline">${esc(T.agBestMap)}</span><b>${esc(s.bestMap.name)}</b><span class="overline">${pct(s.bestMap.winRate)}</span></div>` : ""}
        <div class="ag-row"><span class="overline">${esc(fill(T.agForm, { n: s.form.length }))}</span><span class="ag-form">${s.form.map((r) => `<i class="${r}">${r.toUpperCase()}</i>`).join("")}</span></div></div>` : ""}
    </div>
    <div class="fx-hint">${esc(T.agDrag)}</div>
    ${open ? `<a class="fx-mark" href="/"><img alt="" src="/logo.png">${esc(W_FLEX.own())}</a>` : `<button class="x" aria-label="${esc(T.stageClose)}">${ICON.close("i")}</button>`}
    ${share ? `<button class="fx-share">${ICON.link()}<span>${esc(W_FLEX.share())}</span></button>` : ""}`;
  document.body.append(el);
  document.documentElement.classList.add("staged");
  // Sound: plays by itself when opened from the app with sound on; a shared page waits for the button (autoplay rules).
  const stopSound = flexSound(el, a, { auto: !open && localStorage.getItem("daily-drip.sound") === "on" });
  const rig = $(".fx-rig", el);
  const calm = reduced();
  let ry = calm ? 0 : -16, rx = 3, drag = null, idle = 0, raf = 0;
  const set = () => rig.style.setProperty("transform", `rotateY(${ry}deg) rotateX(${rx}deg)`);
  set();
  el.addEventListener("pointerdown", (e) => {
    if (calm || e.target.closest(".x, .fx-share, .fx-mark, .fx-sound")) return;
    drag = { x: e.clientX, y: e.clientY, ry, rx };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener("pointermove", (e) => {
    if (!drag) return;
    ry = Math.max(-40, Math.min(40, drag.ry + (e.clientX - drag.x) * 0.3));
    rx = Math.max(-10, Math.min(12, drag.rx - (e.clientY - drag.y) * 0.1));
    set();
  });
  el.addEventListener("pointerup", () => { drag = null; idle = performance.now(); });
  // At rest the stage sways slowly, as if on a turntable.
  const loop = (t) => {
    if (!drag) { ry += (Math.sin(t / 2400) * 22 - ry) * Math.min(1, 0.01 + (t - idle) / 50000); rx += (3 - rx) * 0.03; set(); }
    raf = requestAnimationFrame(loop);
  };
  if (!calm && !document.documentElement.classList.contains("lite")) raf = requestAnimationFrame(loop);
  const close = () => {
    cancelAnimationFrame(raf);
    stopSound();
    removeEventListener("keydown", onKey);
    document.documentElement.classList.remove("staged");
    el.classList.add("out");
    setTimeout(() => el.remove(), calm ? 0 : 150);
  };
  $(".fx-share", el)?.addEventListener("click", async () => {
    if (!share?.on || !share.url) return toast(W_FLEX.turnOn(), true);
    const ok = await navigator.clipboard?.writeText(share.url).then(() => true, () => false);
    toast(ok ? W_FLEX.copied() : share.url);
  });
  if (open) return void $(".fx-mark", el)?.focus();
  const onKey = (e) => e.key === "Escape" && close();
  addEventListener("keydown", onKey);
  $(".x", el).addEventListener("click", close);
  $(".x", el).focus();
}

/** The agent card leans toward the pointer, its layers sliding at different depths. */
function tiltCard(e) {
  const card = e.target.closest?.(".ag-card");
  for (const c of document.querySelectorAll(".ag-card.live")) if (c !== card) c.classList.remove("live"), c.removeAttribute("style-tilt"), c.style.removeProperty("--rx"), c.style.removeProperty("--ry"), c.style.removeProperty("--px"), c.style.removeProperty("--py");
  if (!card || reduced() || document.documentElement.classList.contains("lite")) return;
  // Measured on the card's own size around its centre, not its tilted outline: the tilt must not
  // change the numbers it is worked out from, or the card chases itself.
  const box = card.getBoundingClientRect();
  const w = card.offsetWidth, h = card.offsetHeight;
  const r = { left: box.left + box.width / 2 - w / 2, top: box.top + box.height / 2 - h / 2 };
  const px = Math.max(-0.5, Math.min(0.5, (e.clientX - r.left) / w - 0.5));
  const py = Math.max(-0.5, Math.min(0.5, (e.clientY - r.top) / h - 0.5));
  card.classList.add("live");
  card.style.setProperty("--ry", `${px * 12}deg`);
  card.style.setProperty("--rx", `${-py * 10}deg`);
  card.style.setProperty("--px", String(px * 2));
  card.style.setProperty("--py", String(py * 2));
  card.style.setProperty("--mx", `${e.clientX - r.left}px`);
  card.style.setProperty("--my", `${e.clientY - r.top}px`);
}

function settingsHtml(s) {
  const seg = (name, value, options) => `<div class="seg" role="radiogroup"><i class="pill" aria-hidden="true"></i>${options.map(([v, label]) => `<button role="radio" data-set="${v}" aria-checked="${value === v}">${roll(label)}</button>`).join("")}</div>`;
  const recap = s.recap;
  return `<div class="view-head"><h2>${esc(T.setTitle)}</h2></div><div class="settings">
    <section class="panel row-set"><div><div class="label">${esc(T.setLinked)}</div>${s.dead ? `<div class="warn">${esc(T.setDead)}</div>` : ""}</div></section>
    ${s.recapsOn ? `<section class="panel row-set"><div><div class="label">${esc(T.setRecaps)}</div><div class="hint">${esc(T.setRecapsHint)}</div></div>
      ${recap ? seg("recap", recap.enabled ? "on" : "off", [["on", T.setOn], ["off", T.setOff]]) : `<button class="btn" data-set="on">${roll(T.setJoin)}</button>`}</section>
      ${recap ? `<section class="panel row-set"><div><div class="label">${esc(T.setTrigger)}</div></div>${seg("trigger", recap.trigger, [["presence", T.setPresence], ["poll", T.setPoll]])}</section>
      <section class="panel row-set"><div></div><button class="btn danger" data-set="leave">${roll(T.setLeave)}</button></section>` : ""}` : `<section class="panel row-set"><div class="hint">${esc(T.actRecapsOff)}</div></section>`}
    ${s.share ? `<section class="panel row-set"><div><div class="label">${esc(W_FLEX.setShare())}</div><div class="hint">${esc(s.share.known ? W_FLEX.setShareHint() : W_FLEX.setShareNoName())}</div>
      ${s.share.url ? `<div class="share-url"><code>${esc(s.share.url)}</code><button class="btn" data-copy="${esc(s.share.url)}">${roll(W_FLEX.copy())}</button></div>` : ""}</div>
      ${seg("share", s.share.on ? "share-on" : "share-off", [["share-on", T.setOn], ["share-off", T.setOff]])}</section>` : ""}
  </div>`;
}

async function setting(action) {
  try {
    const { body } = await api("/api/settings", { method: "POST", body: JSON.stringify({ action }) });
    cache.settings = Promise.resolve(body);
    // The agents page carries the share link too (for the stage's Share button).
    if (action.startsWith("share")) delete cache.agents;
    $("#view").innerHTML = settingsHtml(body);
    toast(body.message);
  } catch (err) {
    if (err.fatal) center(err.message);
    else toast(fill(T.actFailed, { why: err.message }), true);
  }
}

// The daily shop resets at 00:00 UTC: a bar that empties toward it.
let resetTimer = 0;
function tickReset() {
  clearTimeout(resetTimer);
  const now = Date.now();
  const next = Math.ceil(now / DAY) * DAY;
  const left = next - now;
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const sec = Math.ceil(left / 1000);
  const el = $(".reset");
  if (!el) return;
  const final = left <= 60_000;
  el.classList.toggle("final", final);
  $(".reset .lbl").textContent = resetting ? T.actResetting : T.actReset;
  $(".reset .time").textContent = resetting ? "0:00" : final ? `0:${two(sec % 60)}` : `${h}:${two(m)}`;
  el.style.setProperty("--left", (left / DAY).toFixed(4));
  // A second at a time in the last minute; the reset itself starts the ritual.
  resetTimer = setTimeout(() => (left <= 1000 && !resetting ? void awaitNewShop() : tickReset()), final ? Math.min(1000, left) : 30_000);
}

// ---------- the reset ritual ----------
// At 00:00 UTC the old offers dim and the page waits for the bot's new shop; when it arrives (or on the
// first visit after a reset), today's offers are dealt in one by one on a snappy spring, and a wishlist
// hit ignites: a pulse, then its colour washes the room from where it landed.
const SEEN = "daily-drip.seen-shop";
let resetting = false;
async function awaitNewShop() {
  resetting = true;
  const old = state.expiresAt;
  $("#today")?.classList.add("dim");
  tickReset();
  const until = Date.now() + 15 * 60_000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 4000));
    try {
      const { body } = await api("/api/wishlist");
      if (body.expiresAt && body.expiresAt !== old) {
        state = body;
        resetting = false;
        $("#today")?.classList.remove("dim");
        render();
        return ritual();
      }
    } catch {}
  }
  resetting = false;
  $("#today")?.classList.remove("dim");
  tickReset();
}
function ritual() {
  if (!state.expiresAt || !state.today.length) return;
  localStorage.setItem(SEEN, state.expiresAt);
  const tiles = [...document.querySelectorAll("#today .tile")];
  const calm = reduced();
  tiles.forEach((t) => { t.style.animation = "none"; t.style.opacity = "0"; });
  $("#today")?.classList.remove("pre-deal");
  tiles.forEach((t, i) => {
    setTimeout(() => {
      t.style.opacity = "";
      if (calm) return void t.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: "linear" });
      // Dealt from above: drop, tilt, settle (Apple's snappy spring: 0.5s, bounce 0.15).
      spring({ from: 0, to: 1, duration: 0.5, bounce: 0.15, onUpdate: (k) => {
        t.style.transform = `translateY(${(1 - k) * -46}px) rotate(${(1 - k) * (i % 2 ? 7 : -7)}deg) scale(${0.92 + 0.08 * k})`;
        t.style.opacity = String(Math.min(1, k * 1.6));
      }, onDone: () => { t.style.transform = ""; t.style.opacity = ""; } });
      if (t.classList.contains("hit")) setTimeout(() => ignite(t, true), calm ? 0 : 420);
    }, i * 130);
  });
  setTimeout(() => {
    for (const s of document.querySelectorAll(".slot.hit")) ignite(s, false);
  }, tiles.length * 130 + 500);
}
let ignited = false;
function ignite(el, wave) {
  el.classList.remove("ignite");
  void el.offsetWidth;
  el.classList.add("ignite");
  // One colour wave from the first hit that lands.
  const img = $("img", el);
  if (wave && !ignited && img) {
    ignited = true;
    const b = el.getBoundingClientRect();
    void light(img.src, 1, { x: b.left + b.width / 2, y: b.top + b.height / 2 });
  }
}

/** Pointer motion, delegated: the sheen follows the pointer, the warm core leans 3px toward it, and a pill glides under the hovered item of a group. */
let hovered = null;
let warmTimer = 0;
function pointerMotion() {
  let last = null;
  addEventListener("pointermove", (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (document.documentElement.classList.contains("lite")) return;
    const el = e.target.closest?.(".tile, .slot");
    if (last && last !== el) last.style.removeProperty("--lx"), last.style.removeProperty("--ly");
    last = el;
    if (el) {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
      if (el.classList.contains("hit")) {
        el.style.setProperty("--lx", `${((e.clientX - r.left) / r.width - 0.5) * 6}px`);
        el.style.setProperty("--ly", `${((e.clientY - r.top) / r.height - 0.5) * 6}px`);
      }
    }
    if (!stage && el !== hovered) {
      hovered = el;
      clearTimeout(lightTimer);
      const img = el && $("img", el);
      const box = el?.getBoundingClientRect();
      const from = box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { ...pointer };
      lightTimer = setTimeout(() => void light(img?.src ?? null, 1, from), img ? 120 : 400);
      // Lingering on a card warms its stage: details, the video's first seconds, the aura.
      clearTimeout(warmTimer);
      const name = el?.querySelector("[data-open]")?.dataset.open ?? el?.dataset.open;
      if (name) warmTimer = setTimeout(() => prewarm(byName.get(fold(name))), 220);
    }
    const item = e.target.closest?.(".seg button, .who button");
    for (const group of document.querySelectorAll(".seg, .who")) {
      const pill = group.querySelector(":scope > .pill");
      if (!pill) continue;
      if (item && group.contains(item)) {
        const g = group.getBoundingClientRect();
        const r = item.getBoundingClientRect();
        // Entering the group, or leaving the current item: the pill appears in place, fully under the
        // hovered item. Sliding out from under the current item's solid background always looked cut
        // off, so the pill only glides between other items, where it is seen whole.
        const isCurrent = (b) => b?.getAttribute("aria-current") === "true" || b?.getAttribute("aria-checked") === "true";
        const entering = pill.style.getPropertyValue("--po") !== "1" || isCurrent(pill.from) || !pill.from?.isConnected;
        pill.from = item;
        if (entering) pill.classList.add("place");
        pill.style.setProperty("--px", `${r.left - g.left}px`);
        pill.style.setProperty("--pw", String(r.width / 100));
        pill.style.top = `${r.top - g.top}px`;
        if (entering) void pill.offsetWidth, pill.classList.remove("place");
        pill.style.setProperty("--po", "1");
      } else pill.style.setProperty("--po", "0");
    }
  }, { passive: true });
}

// ---------- motion: Apple-style springs ----------
// Duration + bounce (WWDC23 "Animate with springs"): ω = 2π/duration, ζ = 1 − bounce. Integrated per
// frame, so an animation can be retargeted mid-flight and keep its velocity (WWDC18 "Designing Fluid
// Interfaces"). smooth = 0.5s/0, snappy = 0.5s/0.15.
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Developer switch for measuring: localStorage "daily-drip.off" = "aura,wave,video" turns pieces off. */
const off = (piece) => (localStorage.getItem("daily-drip.off") ?? "").split(",").includes(piece);
function spring({ from, to, velocity = 0, duration = 0.5, bounce = 0, onUpdate, onDone }) {
  const w = (2 * Math.PI) / duration;
  const k = w * w;
  const c = 2 * (1 - bounce) * w;
  let x = from, v = velocity, last = performance.now(), raf = 0, done = false;
  const step = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const n = Math.max(1, Math.ceil(dt / 0.004));
    for (let i = 0; i < n; i++) {
      v += (-k * (x - to) - c * v) * (dt / n);
      x += v * (dt / n);
    }
    if (Math.abs(x - to) < 0.0008 && Math.abs(v) < 0.02) {
      x = to; v = 0; done = true;
      onUpdate(x, v);
      return void onDone?.();
    }
    onUpdate(x, v);
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return { stop: () => cancelAnimationFrame(raf), get x() { return x; }, get v() { return v; }, get done() { return done; } };
}

// ---------- the art lights the room ----------
// The halo's lights take their colours from the skin in view: sampled from its own picture
// (valorant-api serves it with access-control-allow-origin: *), the most saturated hues first.
const lightCache = new Map();
async function lightsOf(url) {
  if (!url) return null;
  const known = skins.find((x) => x.i === url)?.p;
  if (known?.length) return known.map((h) => `rgb(${parseInt(h.slice(0, 2), 16)} ${parseInt(h.slice(2, 4), 16)} ${parseInt(h.slice(4, 6), 16)})`);
  if (lightCache.has(url)) return lightCache.get(url);
  const job = (async () => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    // Its own address: the page's plain <img> copy is cached without the CORS header, and reusing it fails.
    img.src = `${url}?light`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 48;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, 48, 48);
    const px = g.getImageData(0, 0, 48, 48).data;
    const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    for (let i = 0; i < px.length; i += 4) {
      const [r, gg, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
      if (a < 160) continue;
      const max = Math.max(r, gg, b), min = Math.min(r, gg, b);
      const sat = max ? (max - min) / max : 0;
      if (sat < 0.25 || max < 50) continue;
      let h = max === min ? 0 : max === r ? ((gg - b) / (max - min)) % 6 : max === gg ? (b - r) / (max - min) + 2 : (r - gg) / (max - min) + 4;
      h = (h * 60 + 360) % 360;
      const bin = bins[Math.floor(h / 30)];
      const w = sat * sat * (max / 255);
      bin.w += w; bin.r += r * w; bin.g += gg * w; bin.b += b * w;
    }
    const top = bins.filter((b) => b.w > 0.5).sort((a, b) => b.w - a.w).slice(0, 3).map((b) => `rgb(${Math.round(b.r / b.w)} ${Math.round(b.g / b.w)} ${Math.round(b.b / b.w)})`);
    // No real colour (a silver or white skin): a neutral silver light, never the previous skin's.
    return top.length ? top : ["rgb(200 206 222)", "rgb(166 173 200)", "rgb(127 132 156)"];
  })().catch(() => null);
  lightCache.set(url, job);
  return job;
}
let lightTimer = 0;
let pointer = { x: innerWidth / 2, y: innerHeight / 2 };
/** Light the room with a skin's colours (or clear it with no url): a wave of the new light spreads
 * from `origin` (the card, the gun, or the pointer) across the screen and replaces the old one. */
async function light(url, strength = 1, origin = pointer) {
  clearTimeout(lightTimer);
  const root = document.documentElement;
  if (!url) {
    art.wave({ colors: null, level: 0 }, origin);
    return void root.classList.remove("lit", "lit-strong");
  }
  const colors = await lightsOf(url);
  if (!colors) return;
  const to = colors.slice(0, 3).map((c) => c.replace(/^rgb\(|\)$/g, ""));
  while (to.length < 3) to.push(to[to.length - 1]);
  art.wave({ colors: to, level: strength > 1 ? 1 : 0.55 }, origin);
  root.style.setProperty("--l1", colors[0]);
  root.style.setProperty("--l2", colors[1] ?? colors[0]);
  root.style.setProperty("--l3", colors[2] ?? colors[1] ?? colors[0]);
  root.classList.add("lit");
  root.classList.toggle("lit-strong", strength > 1);
}

// ---------- the aura (web/aura-worker.js): computed once per skin off the main thread ----------
let auraWorker = null;
const auraReady = new Set();
const worker = () => (auraWorker ??= new Worker("/aura-worker.js"));
/** Prepare a skin's aura in the background (on hover), so it is ready when the stage opens. */
async function prepareAura(skin) {
  if (!skin?.i || auraReady.has(skin.n) || typeof OffscreenCanvas === "undefined") return;
  auraReady.add(skin.n);
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = `${skin.i}?light`;
    await img.decode();
    const bitmap = await createImageBitmap(img);
    worker().postMessage({ type: "prepare", key: skin.n, bitmap, colors: skin.p?.length ? skin.p : ["fab387", "f5c2e7", "cba6f7"] }, [bitmap]);
  } catch {
    auraReady.delete(skin.n);
  }
}
/** Hand a canvas to the worker and lay it out around the picture once the worker says how. */
function showAura(canvas, skin, heroRect) {
  if (typeof OffscreenCanvas === "undefined" || !canvas.transferControlToOffscreen) return;
  void prepareAura(skin);
  const off = canvas.transferControlToOffscreen();
  const onShown = (e) => {
    if (e.data.type !== "shown" || e.data.key !== skin.n) return;
    worker().removeEventListener("message", onShown);
    // The field is laid out relative to the picture: scale it so its picture box sits on the hero.
    const { hero, W, H } = e.data;
    const k = heroRect.width / hero.w;
    const layer = canvas.parentElement;
    const stage = layer.getBoundingClientRect();
    Object.assign(canvas.style, {
      left: `${heroRect.left - stage.left + layer.scrollLeft - hero.x * k}px`,
      top: `${heroRect.top - stage.top + layer.scrollTop + (heroRect.height - hero.h * k) / 2 - hero.y * k}px`,
      width: `${W * k}px`,
      height: `${H * k}px`,
    });
    canvas.classList.add("on");
  };
  worker().addEventListener("message", onShown);
  worker().postMessage({ type: "show", key: skin.n, canvas: off, still: reduced() || document.documentElement.classList.contains("lite") }, [off]);
}

// ---------- skin details and preview videos, warmed on hover ----------
const details = new Map();
const detailsOf = (name) => {
  if (!details.has(name)) details.set(name, api(`/api/skin?name=${encodeURIComponent(name)}`).then((r) => r.body).catch((err) => { details.delete(name); throw err; }));
  return details.get(name);
};
/** Up to two hidden videos already buffering (desktop only); the stage takes the element itself. */
const warm = new Map();
function warmVideo(url) {
  if (!url || warm.has(url) || matchMedia("(max-width: 700px), (pointer: coarse)").matches) return;
  const v = Object.assign(document.createElement("video"), { muted: true, loop: true, playsInline: true, preload: "auto", src: url });
  warm.set(url, v);
  while (warm.size > 2) {
    const [old, el] = warm.entries().next().value;
    el.removeAttribute("src");
    el.load();
    warm.delete(old);
  }
}
function takeVideo(url) {
  const v = warm.get(url);
  warm.delete(url);
  return v ?? null;
}
/** Hovering a card for a moment: get its details, start its video and its aura. */
function prewarm(skin) {
  if (!skin) return;
  void prepareAura(skin);
  detailsOf(skin.n).then((d) => warmVideo(d.video)).catch(() => {});
}

// ---------- the stage: a skin zooms out of its tile (iOS 18's zoom transition) ----------
let stage = null;
async function openStage(name, fromImg) {
  const s = byName.get(fold(name));
  if (!s) return;
  if (stage) stage.close(0);
  const exact = exactSet();
  const owned = ownedSet().has(fold(s.n));
  const mine = exact.has(fold(s.n));
  const color = s.c ? `#${s.c}` : "var(--accent)";
  const el = document.createElement("div");
  // No preview video: the picture becomes the showcase in the big column instead of an empty frame.
  const showcase = !s.v;
  el.className = `stage${showcase ? " showcase-mode" : ""}`;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", s.n);
  el.innerHTML = `
    <div class="scrim"></div>
    <div class="stage-in">
      <canvas class="aura" aria-hidden="true"></canvas>
      ${showcase ? `<figure class="showcase"><div class="hero"><img class="hero-img" alt="" src="${esc(s.i ?? "")}"></div></figure>` : `<figure class="reel"><div class="reel-note overline">${esc(T.actLoading)}</div></figure>`}
      <div class="info">
        ${showcase ? "" : `<div class="hero"><img class="hero-img" alt="" src="${esc(s.i ?? "")}"></div>`}
        <div class="meta"><span class="chip" style="${rc(s)}">${esc(s.r ?? "")}</span><span class="overline">${esc(s.l ? `${s.l} · ${s.w}` : s.w)}</span></div>
        <h2 class="title">${esc(s.n)}</h2>
        <div class="acts">
          <button class="want ${mine ? "on" : ""}" data-skin="${esc(s.n)}">${ICON.heart("i")}${roll(mine ? T.stageOn : T.stageAdd)}</button>
          ${owned ? `<span class="flag own big">${esc(T.stageOwned)}</span>` : ""}
        </div>
        <div class="who-has" hidden></div>
        <div class="levels" hidden></div>
      </div>
      <button class="x" aria-label="${esc(T.stageClose)}">${ICON.close("i")}</button>
    </div>`;
  document.body.append(el);
  document.documentElement.classList.add("staged");
  const hero = $(".hero-img", el);
  const scrim = $(".scrim", el);
  const info = $(".info", el);
  const reelEl = $(".reel", el) ?? $(".showcase", el);
  const gunBox = fromImg?.getBoundingClientRect();
  if (!off("wave")) void light(s.i, 2, gunBox?.width ? { x: gunBox.left + gunBox.width / 2, y: gunBox.top + gunBox.height / 2 } : pointer);

  // Where the art starts (its tile) and lands (the hero), as a transform on the hero. The tile's
  // picture is measured at rest (no hover lift or tilt), since that is where it will sit again.
  await (hero.decode?.().catch(() => null));
  // The hero's own resting box, measured fresh each time: the stage's column grows as levels load.
  // The visible picture inside its fixed frame (contained, aligned left): what the zoom flies to and
  // the aura rings. The frame scales about that picture's centre, so the flight lands on it exactly.
  const heroBox = () => {
    const t = hero.style.transform;
    hero.style.transform = "none";
    const box = hero.getBoundingClientRect();
    hero.style.transform = t;
    const nw = hero.naturalWidth || box.width, nh = hero.naturalHeight || box.height;
    const k = Math.min(box.width / nw, box.height / nh);
    const w = nw * k, h = nh * k;
    const left = showcase ? (box.width - w) / 2 : 0;
    hero.style.transformOrigin = `${left + w / 2}px ${box.height / 2}px`;
    return new DOMRect(box.left + left, box.top + (box.height - h) / 2, w, h);
  };
  const offset = (img) => {
    const dst = heroBox();
    img?.classList.add("at-rest");
    const r = img?.isConnected ? img.getBoundingClientRect() : null;
    return r && r.width ? { x: r.left + r.width / 2 - (dst.left + dst.width / 2), y: r.top + r.height / 2 - (dst.top + dst.height / 2), s: Math.min(r.width / dst.width, r.height / dst.height) } : null;
  };
  let from = offset(fromImg) ?? { x: 0, y: 40, s: 0.92 };
  if (fromImg) fromImg.style.opacity = "0";
  /** The skin's picture on the page now (the board may have been redrawn while the stage was open). */
  const homeImg = () => {
    if (fromImg?.isConnected) return fromImg;
    const near = [...document.querySelectorAll(".page img")].filter((i) => i.src === hero.src && i.closest(".tile, .slot") && i.getBoundingClientRect().width);
    return near[0] ?? null;
  };
  let p = 0, drag = { x: 0, y: 0 }, anim = null;
  const tilt = { x: 0, y: 0, tx: 0, ty: 0, raf: 0 };
  const paint = () => {
    const q = Math.max(0, p);
    const x = from.x * (1 - p) + drag.x;
    const y = from.y * (1 - p) + drag.y;
    const sc = from.s + (1 - from.s) * p - Math.max(0, drag.y) / 2400;
    const tx = tilt.x, ty = tilt.y;
    hero.style.transform = `translate(${x + tx * 6}px, ${y + ty * 4}px) scale(${sc}) perspective(900px) rotateY(${tx * 11}deg) rotateX(${-ty * 9}deg)`;
    const fade = Math.min(1, q) * (1 - Math.min(0.85, Math.max(0, drag.y) / 500));
    scrim.style.opacity = String(fade);
    const rest = Math.max(0, (q - 0.15) / 0.85) * (1 - Math.min(1, Math.max(0, drag.y) / 240));
    for (const child of info.children) if (!child.classList.contains("hero")) { child.style.opacity = String(rest); child.style.transform = `translateY(${(1 - Math.min(1, q)) * 24}px)`; }
    if (!showcase) {
      reelEl.style.opacity = String(rest);
      reelEl.style.transform = `translateY(${(1 - Math.min(1, q)) * 32}px) scale(${0.97 + 0.03 * Math.min(1, q)})`;
    }
  };
  const go = (target, velocity, opts = {}) => {
    anim?.stop();
    if (reduced()) {
      p = target;
      paint();
      return void opts.onDone?.();
    }
    anim = spring({ from: p, to: target, velocity, duration: 0.5, bounce: opts.bounce ?? 0, onUpdate: (x) => ((p = x), paint()), onDone: opts.onDone });
  };
  paint();
  // Resolved when the zoom lands: the video waits for it, so starting its decoder never stalls the motion.
  let landed;
  const opened = new Promise((r) => (landed = r));
  go(1, 0, { onDone: () => landed() });
  setTimeout(() => landed(), 900);
  // The aura is drawn once, around where the picture comes to rest.
  if (!off("aura")) showAura($(".aura", el), s, heroBox());

  // The stage's own content: levels, the preview video, who has it today.
  detailsOf(s.n).then((body) => {
    if (!el.isConnected) return;
    const reel = $(".reel", el) ?? document.createElement("figure");
    // On a phone nothing heavy loads until asked: the preview shows its real download size first.
    const phone = matchMedia("(max-width: 700px), (pointer: coarse)").matches;
    // Sound is a remembered choice (on this device), the same every time a stage opens.
    const SOUND = "daily-drip.sound";
    let optedIn = !phone, muted = localStorage.getItem(SOUND) !== "on";
    const mb = (bytes) => (bytes ? fill(T.stageSize, { mb: Math.max(1, Math.round(bytes / 1e6)) }) : "");
    const play = (url, bytes) => {
      reel.classList.toggle("none", !url);
      if (!url) return void (reel.innerHTML = `<div class="reel-note overline">${esc(T.stageNoVideo)}</div>`);
      if (!optedIn) {
        reel.innerHTML = `<button class="play" data-url="${esc(url)}">${ICON.play()}<span>${esc(T.stagePlay)}</span>${bytes ? `<span class="size">${esc(mb(bytes))}</span>` : ""}</button>`;
        return;
      }
      // The picture stands in (with a shimmer) until the video actually plays, then the video fades in.
      reel.innerHTML = `<div class="reel-wait">${s.i ? `<img alt="" src="${esc(s.i)}">` : ""}</div>
        <button class="snd" aria-pressed="${!muted}">${muted ? ICON.mute() : ICON.sound()}${roll(muted ? T.stageMute : T.stageSound)}</button>`;
      const warmed = takeVideo(url);
      const v = warmed ?? Object.assign(document.createElement("video"), { loop: true, playsInline: true, preload: "auto", src: url });
      v.muted = muted;
      v.autoplay = true;
      v.classList.add("reel-video");
      // A warmed video is already decoding: it goes in at once. A cold one waits for the zoom to land,
      // so starting it can't hitch the motion.
      void (warmed ? Promise.resolve() : opened).then(() => {
        if (!reel.isConnected) return;
        reel.prepend(v);
        void v.play?.().then(shown).catch(() => {
          // The browser refused sound (no interaction yet): play muted, say so, keep the remembered choice.
          v.muted = true;
          const snd = reel.querySelector(".snd");
          if (snd) { snd.setAttribute("aria-pressed", "false"); snd.innerHTML = `${ICON.mute()}${roll(T.stageMute)}`; }
          void v.play().then(shown).catch(() => {});
        });
        if (!v.paused && v.readyState >= 3) shown();
      });
      const shown = () => v.isConnected && reel.classList.add("playing");
      // The button always shows what the video is actually doing (a browser can refuse sound).
      v.addEventListener("volumechange", () => {
        const snd = reel.querySelector(".snd");
        if (!snd) return;
        snd.setAttribute("aria-pressed", String(!v.muted));
        snd.innerHTML = `${v.muted ? ICON.mute() : ICON.sound()}${roll(v.muted ? T.stageMute : T.stageSound)}`;
      });
      v.addEventListener("playing", shown);
      v.play?.().catch(() => { v.muted = true; muted = true; void v.play().catch(() => {}); });
    };
    reel.addEventListener("click", (e) => {
      const tap = e.target.closest(".play");
      if (tap) {
        optedIn = true;
        return play(tap.dataset.url, null);
      }
      const snd = e.target.closest(".snd");
      if (snd) {
        muted = !muted;
        localStorage.setItem(SOUND, muted ? "off" : "on");
        const v = $("video", reel);
        if (v) v.muted = muted;
        snd.setAttribute("aria-pressed", String(!muted));
        snd.innerHTML = `${muted ? ICON.mute() : ICON.sound()}${roll(muted ? T.stageMute : T.stageSound)}`;
      }
    });
    if (!off("video")) play(body.video, body.bytes);
    const lv = body.levels.filter((l) => l.level > 1 || l.video);
    if (lv.length > 1) {
      const box = $(".levels", el);
      box.hidden = false;
      box.innerHTML = `<div class="overline">${esc(T.stageLevels)}</div><div class="seg lv">${body.levels.map((l) => `<button data-video="${esc(l.video ?? body.video ?? "")}" data-bytes="${l.video ? (l.bytes ?? "") : (body.bytes ?? "")}" aria-checked="false"><b>${l.level}</b>${roll(l.item ?? T.stageBase)}</button>`).join("")}</div>`;
      // The level that is playing when the stage opens is ticked: the one whose clip is the opening
      // video (the highest such level), else the base level.
      const buttons = [...box.querySelectorAll("button")];
      const playing = buttons.filter((b) => body.video && b.dataset.video === body.video).pop() ?? buttons[0];
      playing?.setAttribute("aria-checked", "true");
      box.addEventListener("click", (e) => {
        const b = e.target.closest("[data-video]");
        if (!b) return;
        for (const x of box.querySelectorAll("button")) x.setAttribute("aria-checked", String(x === b));
        play(b.dataset.video || null, Number(b.dataset.bytes) || null);
      });
    }
    const shops = body.inShops ?? [];
    if (shops.length) {
      const w = $(".who-has", el);
      w.hidden = false;
      w.innerHTML = `<span class="overline">${esc(T.stageInShops)}</span>${shops.map((n) => `<span class="pal">${esc(n ?? T.stageYou)}</span>`).join("")}`;
    }
  }).catch(() => { const r = $(".reel", el); if (r) r.innerHTML = ""; });

  // Parallax: inside a zone just around the picture, it tilts toward the pointer in 3D and the aura
  // drifts the other way, eased frame by frame only while moving; still for reduced motion and light mode.
  const auraEl = $(".aura", el);
  const tiltStep = () => {
    tilt.x += (tilt.tx - tilt.x) * 0.18;
    tilt.y += (tilt.ty - tilt.y) * 0.18;
    paint();
    if (auraEl) auraEl.style.translate = `${-tilt.x * 14}px ${-tilt.y * 10}px`;
    const settled = Math.abs(tilt.tx - tilt.x) < 0.002 && Math.abs(tilt.ty - tilt.y) < 0.002;
    tilt.raf = settled ? 0 : requestAnimationFrame(tiltStep);
  };
  el.addEventListener("pointermove", (e) => {
    if (start || reduced() || document.documentElement.classList.contains("lite") || p < 0.98) return;
    const r = heroBox();
    const zone = { x: r.width * 0.18, y: Math.max(r.height * 0.6, 60) };
    const inside = e.clientX > r.left - zone.x && e.clientX < r.right + zone.x && e.clientY > r.top - zone.y && e.clientY < r.bottom + zone.y;
    tilt.tx = inside ? Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2 + zone.x))) : 0;
    tilt.ty = inside ? Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 2 + zone.y))) : 0;
    if (!tilt.raf) tilt.raf = requestAnimationFrame(tiltStep);
  });
  el.addEventListener("pointerleave", () => { tilt.tx = tilt.ty = 0; if (!tilt.raf) tilt.raf = requestAnimationFrame(tiltStep); });

  // Drag down to dismiss: the art follows the finger, rubber-banded upward; a flick is projected forward.
  let start = null, hist = [], downAt = null, downOn = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, video, .levels")) return;
    if ($(".stage-in", el).scrollTop > 0) return;
    anim?.stop();
    downAt = { x: e.clientX, y: e.clientY };
    downOn = e.target;
    start = { x: e.clientX - drag.x, y: e.clientY - drag.y };
    hist = [{ t: performance.now(), y: e.clientY }];
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener("pointermove", (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    drag = { x: (e.clientX - start.x) * 0.5, y: dy < 0 ? -(1 - 1 / ((-dy * 0.55) / 300 + 1)) * 300 : dy };
    hist.push({ t: performance.now(), y: e.clientY });
    hist = hist.filter((h) => performance.now() - h.t < 100);
    paint();
  });
  const release = (e) => {
    if (!start) return;
    start = null;
    // A still press outside the stage's content is a click outside: close.
    const still = downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6;
    if (still && !downOn?.closest(".info > *, .reel")) return void close(0);
    const a = hist[0], b = hist[hist.length - 1];
    const vy = a && b && b.t > a.t ? ((b.y - a.y) / (b.t - a.t)) * 1000 : 0;
    const projected = drag.y + (vy / 1000) * (0.998 / (1 - 0.998));
    if (projected > 180 || drag.y > 220) close(vy);
    else {
      // Spring the drag offset home with no bounce (a tap's damping).
      const d0 = { ...drag };
      spring({ from: 1, to: 0, duration: 0.45, onUpdate: (k) => ((drag = { x: d0.x * k, y: d0.y * k }), paint()) });
      // Finish an opening the press interrupted, from where it was.
      if (p < 1) go(1, 0);
    }
  };
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);

  const onKey = (e) => e.key === "Escape" && close(0);
  addEventListener("keydown", onKey);
  history.pushState({ stage: true }, "");
  const onPop = () => close(0, true);
  addEventListener("popstate", onPop);
  $(".x", el).addEventListener("click", () => close(0));
  $(".scrim", el).addEventListener("click", () => close(0));

  let closed = false;
  function close(vy, fromBack = false) {
    if (closed) return;
    closed = true;
    removeEventListener("keydown", onKey);
    removeEventListener("popstate", onPop);
    if (!fromBack && history.state?.stage) history.back();
    for (const v of el.querySelectorAll("video")) v.pause();
    // The aura leaves first and fast (leave fast), so the picture flies home over the plain room.
    const aura = $(".aura", el);
    if (aura) {
      auraWorker?.postMessage({ type: "stop" });
      Object.assign(aura.style, { transition: "opacity 150ms cubic-bezier(.5, 0, .75, 0)", opacity: "0" });
    }
    if (stage === api_) stage = null;
    document.documentElement.classList.remove("staged");
    void light(null);
    // Land where the picture rests now: re-measured, and found again if the board was redrawn.
    const home = homeImg();
    if (home && home !== fromImg) {
      if (fromImg) fromImg.style.opacity = "", fromImg.classList.remove("at-rest");
      home.style.opacity = "0";
    }
    from = offset(home) ?? from;
    // A flick hands its speed to the way home (in progress units per second).
    const dist = Math.max(120, Math.hypot(from.x, from.y));
    go(0, -Math.max(0, vy) / dist, {
      onDone: () => {
        el.remove();
        if (home) home.style.opacity = "";
        // Let the hover effects come back only after the swap, so nothing moves at the hand-off.
        requestAnimationFrame(() => home?.classList.remove("at-rest"));
      },
    });
    const d0 = { ...drag };
    if (d0.x || d0.y) spring({ from: 1, to: 0, duration: 0.5, onUpdate: (k) => ((drag = { x: d0.x * k, y: d0.y * k }), paint()) });
  }
  const api_ = { close };
  stage = api_;
  $(".x", el).focus({ preventScroll: true });
}

// ---------- the Halo, drawn on one small canvas ----------
// Five lights (Enhalation: halo-1, halo-2, their bridge, halo-3, a small spark) drifting over 18s,
// plus the art's own three lights when a skin is in view. An eighth of the screen's resolution,
// redrawn at most 15 times a second, and only once when still (light mode, reduced motion).
const HALO = [
  // color, radius (vmax), start x,y (vw,vh), drift dx,dy (vw,vh), scale to, period (s)
  ["250 179 135", 29, 47, -0.5, 14, 12, 1.12, 18],
  ["245 194 231", 26, 104, 22, -18, 18, 0.92, 22.9],
  ["248 187 183", 22, 62, 52, -14, -10, 1.18, 14.9],
  ["203 166 247", 33, 37, 108, 22, -16, 0.94, 20.2],
  ["148 226 213", 11, 86, 86, -26, -22, 1.2, 16.4],
];
const ALPHA = [0.78, 0.7, 0.55, 0.65, 0.5];
// The art's light: a frozen snapshot of what is showing (from), the new light (to), and a wave that
// reveals the new over the old from an origin, with a soft edge, over about 0.7s.
const art = { to: { colors: null, level: 0 }, t0: 0, origin: { x: 0, y: 0 }, active: false, wave: () => {} };
function haloLoop() {
  const canvas = $(".halo-canvas");
  if (!canvas) return;
  const g = canvas.getContext("2d", { alpha: false });
  let lastDraw = 0;
  const size = () => {
    canvas.width = Math.max(64, Math.ceil(innerWidth / 8));
    canvas.height = Math.max(36, Math.ceil(innerHeight / 8));
  };
  size();
  addEventListener("resize", () => { size(); draw(performance.now()); });
  const still = () => reduced() || document.documentElement.classList.contains("lite");
  const draw = (now) => {
    const W = canvas.width, H = canvas.height, vmax = Math.max(W, H) / 100, vw = W / 100, vh = H / 100;
    const t = still() ? 0 : now / 1000;
    g.fillStyle = "#11111b";
    g.fillRect(0, 0, W, H);
    const blob = (x, y, r, rgb, a) => {
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgb(${rgb} / ${a})`);
      grad.addColorStop(1, `rgb(${rgb} / 0)`);
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    HALO.forEach(([rgb, r, x, y, dx, dy, sc, period], i) => {
      const k = (1 - Math.cos((2 * Math.PI * t) / (period * 2))) / 2; // alternate, ease-in-out
      blob((x + dx * k) * vw, (y + dy * k) * vh, r * vmax * (1 + (sc - 1) * k), rgb, ALPHA[i]);
    });
    // The art's light: the frozen old light, then the new one revealed through a growing soft circle.
    const spots = [[30, 30, 42], [75, 25, 38], [55, 85, 46]];
    const paintLight = (c, light) => {
      c.clearRect(0, 0, W, H);
      if (!light.colors || light.level <= 0) return;
      light.colors.forEach((rgb, i) => {
        const x = spots[i][0] * vw, y = spots[i][1] * vh, r = spots[i][2] * vmax;
        const grad = c.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, `rgb(${rgb} / ${0.72 * light.level})`);
        grad.addColorStop(1, `rgb(${rgb} / 0)`);
        c.fillStyle = grad;
        c.fillRect(x - r, y - r, r * 2, r * 2);
      });
    };
    const k = art.active ? Math.min(1, (now - art.t0) / 700) : 1;
    const e = 1 - (1 - k) ** 3; // ease-out
    const ox = (art.origin.x / innerWidth) * W, oy = (art.origin.y / innerHeight) * H;
    const far = Math.hypot(Math.max(ox, W - ox), Math.max(oy, H - oy));
    const feather = far * 0.35;
    const r = still() ? far + feather : e * (far + feather);
    // New light into its own layer, masked to the wave's circle (opaque inside, soft edge).
    paintLight(lightG, art.to);
    lightG.globalCompositeOperation = "destination-in";
    const mask = lightG.createRadialGradient(ox, oy, Math.max(0, r - feather), ox, oy, Math.max(1, r));
    mask.addColorStop(0, "#000");
    mask.addColorStop(1, "rgb(0 0 0 / 0)");
    lightG.fillStyle = mask;
    lightG.fillRect(0, 0, W, H);
    lightG.globalCompositeOperation = "source-over";
    // Old light outside the circle: the snapshot, with the circle cut out of it.
    shownG.clearRect(0, 0, W, H);
    shownG.drawImage(fromC, 0, 0);
    shownG.globalCompositeOperation = "destination-out";
    const hole = shownG.createRadialGradient(ox, oy, Math.max(0, r - feather), ox, oy, Math.max(1, r));
    hole.addColorStop(0, "#000");
    hole.addColorStop(1, "rgb(0 0 0 / 0)");
    shownG.fillStyle = hole;
    shownG.fillRect(0, 0, W, H);
    shownG.globalCompositeOperation = "source-over";
    shownG.drawImage(lightC, 0, 0);
    g.drawImage(shownC, 0, 0);
    if (k >= 1) art.active = false;
  };
  // Layers for the wave: the frozen old light, the new light, and what is showing now.
  const layer = () => { const c = document.createElement("canvas"); c.width = canvas.width; c.height = canvas.height; return [c, c.getContext("2d")]; };
  let [fromC, fromG] = layer(), [lightC, lightG] = layer(), [shownC, shownG] = layer();
  addEventListener("resize", () => { [fromC, fromG] = layer(); [lightC, lightG] = layer(); [shownC, shownG] = layer(); });
  art.wave = (to, origin) => {
    // Freeze what is showing right now (mid-wave included), then reveal the new light over it.
    fromG.clearRect(0, 0, fromC.width, fromC.height);
    fromG.drawImage(shownC, 0, 0);
    art.to = to;
    art.origin = origin;
    art.t0 = performance.now();
    art.active = true;
  };
  const loop = (now) => {
    const moving = art.active;
    if (!document.hidden && now - lastDraw > (moving ? 33 : 66) && (!still() || moving || lastDraw === 0)) {
      lastDraw = now;
      draw(now);
    }
    requestAnimationFrame(loop);
  };
  draw(performance.now());
  requestAnimationFrame(loop);
}

// ---------- light mode: protect weak GPUs ----------
// The page watches its own frames for a few seconds; if they drop (a long median, or many frames
// over 33ms), it turns off the ambient motion and remembers that on this device.
const LITE = "daily-drip.lite";
function watchFrames() {
  if (localStorage.getItem(LITE) === "1") return void document.documentElement.classList.add("lite");
  const times = [];
  let last = performance.now();
  const until = last + 4000;
  const tick = (now) => {
    times.push(now - last);
    last = now;
    if (now < until) return void requestAnimationFrame(tick);
    if (document.hidden || times.length < 30) return;
    const sorted = [...times].sort((x, y) => x - y);
    const median = sorted[Math.floor(sorted.length / 2)];
    const slow = times.filter((t) => t > 33).length / times.length;
    if (median > 22 || slow > 0.2) {
      localStorage.setItem(LITE, "1");
      document.documentElement.classList.add("lite");
    }
  };
  requestAnimationFrame(tick);
}

function shell() {
  app.className = "page";
  app.innerHTML = `
    <section class="console panel">
      <div class="head">
        <img class="logo" src="/logo.png" alt="">
        <h1>daily-drip</h1>
        <div class="count"></div>
      </div>
      ${switchHtml()}
    </section>
    <section class="margin"><div class="today panel"><div id="today"></div><div class="reset"><span class="lbl"></span><span class="time"></span><div class="bar"><i></i></div></div></div></section>
    <section class="board-wrap"><div class="board" id="board"></div><div class="view" id="view" hidden></div></section>
    ${pickerHtml()}
    <div class="finder" id="finder" role="dialog" aria-modal="true" aria-label="${esc(T.actSearch)}" hidden>
      <div class="scrim" data-shut></div>
      <div class="finder-box panel">
        <div class="finder-top">
          <label class="field">${ICON.search()}
            <input id="q" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(T.actSearch)}" aria-label="${esc(T.actSearch)}">
            <button class="clear" aria-label="clear">${ICON.close()}</button>
          </label>
          <div class="count"></div>
          <button class="shut" data-shut aria-label="close">${ICON.close()}</button>
        </div>
        <div class="results" id="results"></div>
      </div>
    </div>`;
  const input = $("#q");
  const finder = $("#finder");
  let opener = null;
  const finding = () => !finder.hidden;
  const openFinder = (from) => {
    if (!finding()) {
      opener = from ?? document.activeElement;
      finder.hidden = false;
      renderResults();
      $("#results").scrollTop = 0;
    }
    input.focus();
    input.select();
  };
  const shutFinder = () => {
    if (!finding()) return;
    finder.hidden = true;
    opener?.focus?.({ preventScroll: true });
    opener = null;
  };
  input.addEventListener("input", () => {
    query = input.value;
    renderResults();
  });
  input.addEventListener("keydown", (e) => {
    // Esc clears what was typed, then closes the finder.
    if (e.key === "Escape") {
      e.stopPropagation();
      if (input.value) {
        input.value = query = "";
        renderResults();
      } else shutFinder();
    }
  });
  document.addEventListener("keydown", (e) => {
    // An open skin (the stage) takes Esc first; the finder under it stays open.
    if (document.documentElement.classList.contains("staged")) return;
    if (e.key === "/" && document.activeElement !== input && !e.target.closest?.("input, textarea")) {
      e.preventDefault();
      openFinder();
    } else if (e.key === "Escape" && finding()) shutFinder();
  });
  $(".clear").addEventListener("click", () => {
    input.value = query = "";
    renderResults();
    input.focus();
  });
  app.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-section]");
    if (nav) return void go(nav.dataset.section);
    const who = e.target.closest("[data-who]");
    if (who) {
      statsWho = who.dataset.who;
      return renderSection();
    }
    const set = e.target.closest("[data-set]");
    if (set) return void setting(set.dataset.set);
    const pickAgent = e.target.closest("[data-agent]");
    if (pickAgent) {
      agentPick = pickAgent.dataset.agent;
      return renderSection();
    }
    const copy = e.target.closest("[data-copy]");
    if (copy) return void navigator.clipboard?.writeText(copy.dataset.copy).then(() => toast(W_FLEX.copied()), () => toast(copy.dataset.copy));
    const flex = e.target.closest("[data-flex]");
    if (flex) return void openFlex(flex.dataset.flex);
    const find = e.target.closest("[data-find]");
    if (find) return void openFinder(find);
    if (e.target.closest("[data-shut]")) return void shutFinder();
    const el = e.target.closest("[data-skin],[data-remove],[data-watch],[data-empty],[data-open]");
    if (!el) return;
    if (el.dataset.open && !el.dataset.skin && !el.dataset.remove) return void openStage(el.dataset.open, $("img", el.closest(".tile, .slot") ?? el));
    if (el.dataset.remove) return void change({ remove: el.dataset.remove });
    if (el.dataset.watch) return void change({ add: el.dataset.watch });
    if ("empty" in el.dataset) return void openFinder(el);
    const name = el.dataset.skin;
    const existing = state.entries.find((x) => fold(x) === fold(name));
    void change(existing ? { remove: existing } : { add: name }, el.closest(".tile") ?? el);
  });
  watchFrames();
  pointerMotion();
  render();
  go(location.hash.replace(/^#\/?/, ""));
  addEventListener("hashchange", () => go(location.hash.replace(/^#\/?/, "")));
  tickReset();
  // The ritual: on the first visit after a reset (or ?ritual, to see it again).
  if (state.expiresAt && (localStorage.getItem(SEEN) !== state.expiresAt || new URLSearchParams(location.search).has("ritual"))) {
    // Hidden from the first paint, so the offers never show and then vanish before they're dealt.
    $("#today")?.classList.add("pre-deal");
    setTimeout(ritual, 450);
  }
  new ResizeObserver(() => fitBoard()).observe($(".board-wrap"));
  app.addEventListener("pointermove", tiltCard, { passive: true });
  app.addEventListener("pointerleave", tiltCard);
  wirePicker(openFinder);
}

/** The added skin's art flies from the tile that was tapped into its new slot. */
function fly(fromImg, name) {
  if (!fromImg || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const slot = $(`[data-slot="${CSS.escape(name)}"] img`);
  if (!slot) return;
  const a = fromImg.getBoundingClientRect();
  const b = slot.getBoundingClientRect();
  if (!a.width || b.bottom < 0 || b.top > innerHeight) return;
  const ghost = Object.assign(document.createElement("img"), { src: fromImg.src, className: "flight", alt: "" });
  Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  document.body.append(ghost);
  slot.style.opacity = "0";
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const scale = Math.min(b.width / a.width, b.height / a.height);
  ghost
    .animate(
      [
        { transform: "translate(0, 0) scale(1) rotate(0deg)" },
        { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 60}px) scale(${(1 + scale) / 2}) rotate(-6deg)`, offset: 0.55 },
        { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(0deg)` },
      ],
      { duration: 620, easing: "cubic-bezier(.16, 1, .3, 1)" },
    )
    .finished.then(() => {
      slot.style.opacity = "";
      ghost.remove();
    });
}

let busy = false;
async function change(what, from) {
  if (busy) return;
  if (what.add && state.entries.length >= state.max) return toast(fill(T.actFull, { max: state.max }), true);
  busy = true;
  const fromImg = from ? $("img", from) : null;
  try {
    const { ok, body } = await api("/api/wishlist", { method: "POST", body: JSON.stringify(what) });
    state = body;
    justAdded = ok && what.add ? what.add : null;
    render();
    if (ok && what.add && $("#finder")?.hidden !== false) fly(fromImg, what.add);
    if (justAdded) setTimeout(() => (justAdded = null), 900);
    const want = document.querySelector(".stage .want");
    if (want && ok) {
      const on = state.entries.some((x) => fold(x) === fold(want.dataset.skin));
      want.classList.toggle("on", on);
      want.innerHTML = `${ICON.heart("i")}${roll(on ? T.stageOn : T.stageAdd)}`;
    }
    if (ok) toast(fill(what.add ? T.actAdded : T.actRemoved, { entry: what.add ?? what.remove }));
    else toast(body.error, true);
  } catch (err) {
    if (err.fatal) center(err.message);
    else toast(fill(T.actFailed, { why: err.message }), true);
  } finally {
    busy = false;
  }
}

async function main() {
  try {
    T = (await api("/api/strings")).body;
    document.title = `daily-drip · ${T.actTitle}`;
    center(T.actLoading);
    // A shared flex (/?flex=Name-TAG) needs no sign-in and shows nothing but that stage.
    const flexOf = new URLSearchParams(location.search).get("flex");
    if (flexOf) return void (await publicFlexPage(flexOf));
    // A fresh link (after "#") is traded once for a session; the "#" part is then wiped from the address.
    // Only a link token ("l.…") is a sign-in; "#/stats" and the like are sections.
    const hash = decodeURIComponent(location.hash.slice(1));
    const link = hash.startsWith("l.") ? hash : "";
    if (link) {
      history.replaceState(null, "", location.pathname);
      try {
        session = (await api("/api/session", { method: "POST", body: JSON.stringify({ link }) })).body.session;
        localStorage.setItem(SESSION, session);
      } catch (err) {
        // An old or reused link: a session this browser already has still works.
        session = localStorage.getItem(SESSION);
        if (!session) throw err;
      }
    } else {
      session = localStorage.getItem(SESSION);
      if (!session) return center(T.actOutside);
    }
    // The wishlist first: it names the skin list's current version, so a stale cached list is never used.
    const mine = await api("/api/wishlist");
    const list = await api(`/api/skins?v=${encodeURIComponent(mine.body.skins ?? "")}`);
    skins = list.body;
    byName = new Map(skins.map((s) => [fold(s.n), s]));
    state = mine.body;
    shell();
  } catch (err) {
    center(err.fatal ? err.message : fill(T.actFailed || "Couldn't load: {why}", { why: err.message }));
  }
}

// The room is lit before anything else, so even a sign-in message sits in it.
haloLoop();
void main();
