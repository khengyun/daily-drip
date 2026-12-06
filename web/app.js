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
  plus: () => svg('<path d="M12 5v14M5 12h14"/>', "i plus"),
  play: () => svg('<polygon points="6 3 20 12 6 21 6 3"/>', "i"),
  sound: () => svg('<path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.4 18.4a9 9 0 0 0 0-12.8"/>', "i s"),
  mute: () => svg('<path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z"/><path d="m22 9-6 6M16 9l6 6"/>', "i s"),
  eye: () => svg('<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>', "i s"),
};

const app = $("#app");
let T = {};
let skins = [];
let byName = new Map();
let state = { entries: [], today: [], offers: [], night: null, owned: null, max: 25 };
const SECTIONS = ["wishlist", "collection", "shops", "stats", "settings"];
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
  const page = $(".page");
  const q = query.trim();
  page.classList.toggle("searching", q.length > 0);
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
    return `<div class="slot ${size} ${hit ? "hit" : ""} ${just} ${pt.cls}" style="--i:${n - 1};${pt.style}" data-slot="${esc(s.n)}" data-open="${esc(s.n)}">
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
  const count = $(".count");
  count.innerHTML = `<b>${two(state.entries.length)}</b>/ ${state.max}`;
  count.classList.toggle("full", state.entries.length >= state.max);
}

function render() {
  renderBoard();
  renderToday();
  renderResults();
  renderSection();
}

// ---------- sections ----------

function go(name) {
  section = SECTIONS.includes(name) ? name : "wishlist";
  if (location.hash !== `#/${section}`) history.replaceState(null, "", `#/${section}`);
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-current", String(b.dataset.section === section));
  $("#board").hidden = section !== "wishlist";
  $("#view").hidden = section === "wishlist";
  renderSection();
}

async function load(key, path) {
  if (!cache[key]) cache[key] = api(path).then((r) => r.body).catch((err) => { delete cache[key]; throw err; });
  return cache[key];
}

function renderSection() {
  const view = $("#view");
  if (!view || section === "wishlist") return;
  if (section === "collection") return void (view.innerHTML = collectionHtml());
  const draw = { shops: [shopsHtml, "shops", "/api/shops"], stats: [statsHtml, "stats", "/api/stats"], settings: [settingsHtml, "settings", "/api/settings"] }[section];
  if (!draw) return;
  const [html, key, path] = draw;
  if (!cache[key]) view.innerHTML = `<div class="view-note panel">${esc(T.actLoading)}</div>`;
  load(key, path)
    .then((data) => { if (section === key) view.innerHTML = html(data); })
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

function settingsHtml(s) {
  const seg = (name, value, options) => `<div class="seg" role="radiogroup"><i class="pill" aria-hidden="true"></i>${options.map(([v, label]) => `<button role="radio" data-set="${v}" aria-checked="${value === v}">${roll(label)}</button>`).join("")}</div>`;
  const recap = s.recap;
  return `<div class="view-head"><h2>${esc(T.setTitle)}</h2></div><div class="settings">
    <section class="panel row-set"><div><div class="label">${esc(T.setLinked)}</div>${s.dead ? `<div class="warn">${esc(T.setDead)}</div>` : ""}</div></section>
    ${s.recapsOn ? `<section class="panel row-set"><div><div class="label">${esc(T.setRecaps)}</div><div class="hint">${esc(T.setRecapsHint)}</div></div>
      ${recap ? seg("recap", recap.enabled ? "on" : "off", [["on", T.setOn], ["off", T.setOff]]) : `<button class="btn" data-set="on">${roll(T.setJoin)}</button>`}</section>
      ${recap ? `<section class="panel row-set"><div><div class="label">${esc(T.setTrigger)}</div></div>${seg("trigger", recap.trigger, [["presence", T.setPresence], ["poll", T.setPoll]])}</section>
      <section class="panel row-set"><div></div><button class="btn danger" data-set="leave">${roll(T.setLeave)}</button></section>` : ""}` : `<section class="panel row-set"><div class="hint">${esc(T.actRecapsOff)}</div></section>`}
  </div>`;
}

async function setting(action) {
  try {
    const { body } = await api("/api/settings", { method: "POST", body: JSON.stringify({ action }) });
    cache.settings = Promise.resolve(body);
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
    }
    const item = e.target.closest?.(".tabs button, .seg button, .who button");
    for (const group of document.querySelectorAll(".tabs, .seg, .who")) {
      const pill = group.querySelector(":scope > .pill");
      if (!pill) continue;
      if (item && group.contains(item)) {
        const g = group.getBoundingClientRect();
        const r = item.getBoundingClientRect();
        // Entering the group: the pill appears under the item in place; only moves between items glide.
        const entering = pill.style.getPropertyValue("--po") !== "1";
        if (entering) pill.classList.add("place");
        pill.style.setProperty("--px", `${r.left - g.left}px`);
        pill.style.setProperty("--pw", String(r.width));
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

// ---------- the aura: topographic lines radiating from the skin ----------
// A port of kinda-frame's `contours` generator (server/kindaframe/art/contours.py): isolines where a
// height field crosses equally spaced levels, at constant pixel width (|v − round(v)| / |∇v|), every
// fifth an index contour. Here the height is the distance from the skin's own silhouette, domain-
// warped by fractal value noise, so the lines ring the gun and meander outward, in its colours,
// fading into the room. Seeded by the skin's name: the same skin always gets the same aura.
function rng(seed) {
  let a = 0;
  for (const ch of seed) a = (Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0);
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** kinda-frame's _fbm: octaves of smooth random fields, each twice as fine and half as strong, normalized 0..1. */
function fbm(rand, w, h, base, octaves = 3) {
  const out = new Float32Array(w * h);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const gw = Math.max(2, base * 2 ** o), gh = Math.max(2, Math.round((gw * h) / w));
    const grid = Float32Array.from({ length: (gw + 2) * (gh + 2) }, rand);
    for (let y = 0; y < h; y++) {
      const fy = (y / h) * gh, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < w; x++) {
        const fx = (x / w) * gw, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
        const i = y0 * (gw + 2) + x0;
        const top = grid[i] * (1 - sx) + grid[i + 1] * sx;
        const bot = grid[i + gw + 2] * (1 - sx) + grid[i + gw + 3] * sx;
        out[y * w + x] += amp * (top * (1 - sy) + bot * sy);
      }
    }
    total += amp;
    amp *= 0.5;
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo || 1);
  return out;
}
/** Exact Euclidean distance (grid pixels) to the nearest silhouette pixel: Felzenszwalb & Huttenlocher's
 * separable transform (lower envelope of parabolas), rows then columns. Round rings, no octagons. */
function distanceField(mask, w, h) {
  const INF = 1e12;
  const f = new Float64Array(Math.max(w, h)), d = new Float64Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h)), z = new Float64Array(Math.max(w, h) + 1);
  const pass = (n) => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s2 = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s2 <= z[k]) { k--; s2 = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s2; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
  };
  const g = new Float64Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = mask[i] ? 0 : INF;
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = g[y * w + x]; pass(h); for (let y = 0; y < h; y++) g[y * w + x] = d[y]; }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = g[y * w + x]; pass(w); for (let x = 0; x < w; x++) g[y * w + x] = d[x]; }
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(g[i]);
  return out;
}
/** kinda-frame's _bilinear: sample at fractional coordinates (whole-pixel sampling folds lines). */
function bilinear(a, w, h, x, y) {
  x = Math.min(w - 1.001, Math.max(0, x)); y = Math.min(h - 1.001, Math.max(0, y));
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return a[i] * (1 - fx) * (1 - fy) + a[i + 1] * fx * (1 - fy) + a[i + w] * (1 - fx) * fy + a[i + w + 1] * fx * fy;
}
async function drawAura(canvas, skin, heroRect) {
  const scale = 0.5; // the field at half the stage's resolution, scaled up (soft lines read the same)
  const W = Math.max(16, Math.round(canvas.clientWidth * scale)), H = Math.max(16, Math.round(canvas.clientHeight * scale));
  canvas.width = W;
  canvas.height = H;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = `${skin.i}?light`;
  await img.decode();
  // The silhouette, where the picture sits on the stage.
  const cr = canvas.getBoundingClientRect();
  const off = document.createElement("canvas");
  off.width = W; off.height = H;
  const g = off.getContext("2d", { willReadFrequently: true });
  const ratio = Math.min(heroRect.width / img.naturalWidth, heroRect.height / img.naturalHeight);
  const iw = img.naturalWidth * ratio, ih = img.naturalHeight * ratio;
  g.drawImage(img, (heroRect.left - cr.left + (heroRect.width - iw) / 2) * scale, (heroRect.top - cr.top + (heroRect.height - ih) / 2) * scale, iw * scale, ih * scale);
  const alpha = g.getImageData(0, 0, W, H).data;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = alpha[i * 4 + 3] > 60 ? 1 : 0;
  const dist = distanceField(mask, W, H);
  // Domain warp (kinda-frame: sample the field at displaced coordinates -> meandering lines).
  const rand = rng(skin.n);
  const warp = 0.05 + rand() * 0.05;
  const dx = fbm(rand, W, H, 2, 2), dy = fbm(rand, W, H, 2, 2);
  const spacing = 9 + rand() * 4; // grid px between lines (about 18-26 CSS px)
  const v = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    v[i] = bilinear(dist, W, H, x + (dx[i] - 0.5) * warp * W, y + (dy[i] - 0.5) * warp * H) / spacing;
  }
  // Precompute what never changes: which pixels can carry a line, their level value, slope and fade.
  const colors = (skin.p?.length ? skin.p : ["fab387", "f5c2e7", "cba6f7"]).map((h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);
  const reach = Math.min(W, H) * 0.55;
  const idx = [], val = [], grd = [], fad = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const d = dist[i];
    if (d < 1.5 || d > reach) continue;
    const grad = Math.hypot((v[i + 1] - v[i - 1]) / 2, (v[i + W] - v[i - W]) / 2);
    if (grad < 0.004) continue;
    idx.push(i); val.push(v[i]); grd.push(grad); fad.push(Math.exp(-((d / (reach * 0.42)) ** 1.6)));
  }
  const n = idx.length;
  const I = Int32Array.from(idx), V = Float32Array.from(val), G = Float32Array.from(grd), F = Float32Array.from(fad);
  const out = g.createImageData(W, H);
  const px = out.data;
  const ctx = canvas.getContext("2d");
  // One frame: lines of constant width, |(v − phase) − round(v − phase)| / |∇v|, every fifth an index
  // contour; the phase grows, so the rings flow outward from the gun.
  const frame = (phase) => {
    for (let k = 0; k < n; k++) {
      const u = V[k] - phase;
      const level = Math.round(u);
      const index = ((level % 5) + 5) % 5 === 0;
      const line = 1 - Math.abs(u - level) / G[k] / (index ? 1.6 : 0.8);
      const o = I[k] * 4;
      if (line <= 0) { px[o + 3] = 0; continue; }
      const c = colors[((level % colors.length) + colors.length) % colors.length];
      px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2];
      px[o + 3] = 255 * line * F[k] * (index ? 0.95 : 0.6);
    }
    ctx.putImageData(out, 0, 0);
  };
  frame(0);
  // Flow slowly (0.22 rings a second) at about 20 frames a second while the stage is open; still for
  // light mode and reduced motion.
  let raf = 0, last = 0;
  const still = () => reduced() || document.documentElement.classList.contains("lite");
  const t0 = performance.now();
  const loop = (now) => {
    if (!canvas.isConnected) return;
    if (!document.hidden && !still() && now - last > 50) {
      last = now;
      frame(((now - t0) / 1000) * 0.22);
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  canvas.stopAura = () => cancelAnimationFrame(raf);
  // Reveal outward from the gun.
  const cx = (heroRect.left - cr.left + heroRect.width / 2) / cr.width * 100, cy = (heroRect.top - cr.top + heroRect.height / 2) / cr.height * 100;
  canvas.style.setProperty("--ax", `${cx}%`);
  canvas.style.setProperty("--ay", `${cy}%`);
  canvas.classList.add("on");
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
  el.className = "stage";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", s.n);
  el.innerHTML = `
    <div class="scrim"></div>
    <canvas class="aura" aria-hidden="true"></canvas>
    <div class="stage-in">
      <figure class="reel"><div class="reel-note overline">${esc(T.actLoading)}</div></figure>
      <div class="info">
        <div class="hero"><img class="hero-img" alt="" src="${esc(s.i ?? "")}"></div>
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
  const reelEl = $(".reel", el);
  const gunBox = fromImg?.getBoundingClientRect();
  void light(s.i, 2, gunBox?.width ? { x: gunBox.left + gunBox.width / 2, y: gunBox.top + gunBox.height / 2 } : pointer);

  // Where the art starts (its tile) and lands (the hero), as a transform on the hero. The tile's
  // picture is measured at rest (no hover lift or tilt), since that is where it will sit again.
  await (hero.decode?.().catch(() => null));
  // The hero's own resting box, measured fresh each time: the stage's column grows as levels load.
  const heroBox = () => {
    const t = hero.style.transform;
    hero.style.transform = "none";
    const r = hero.getBoundingClientRect();
    hero.style.transform = t;
    return r;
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
  const paint = () => {
    const q = Math.max(0, p);
    const x = from.x * (1 - p) + drag.x;
    const y = from.y * (1 - p) + drag.y;
    const sc = from.s + (1 - from.s) * p - Math.max(0, drag.y) / 2400;
    hero.style.transform = `translate(${x}px, ${y}px) scale(${sc})`;
    const fade = Math.min(1, q) * (1 - Math.min(0.85, Math.max(0, drag.y) / 500));
    scrim.style.opacity = String(fade);
    const rest = Math.max(0, (q - 0.35) / 0.65) * (1 - Math.min(1, Math.max(0, drag.y) / 240));
    for (const child of info.children) if (!child.classList.contains("hero")) { child.style.opacity = String(rest); child.style.transform = `translateY(${(1 - Math.min(1, q)) * 24}px)`; }
    reelEl.style.opacity = String(rest);
    reelEl.style.transform = `translateY(${(1 - Math.min(1, q)) * 32}px) scale(${0.97 + 0.03 * Math.min(1, q)})`;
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
  go(1, 0);
  // The aura is drawn once, around where the picture comes to rest.
  const auraCanvas = $(".aura", el);
  requestAnimationFrame(() => void drawAura(auraCanvas, s, heroBox()).catch(() => {}));

  // The stage's own content: levels, the preview video, who has it today.
  api(`/api/skin?name=${encodeURIComponent(s.n)}`).then(({ body }) => {
    if (!el.isConnected) return;
    const reel = $(".reel", el);
    // On a phone nothing heavy loads until asked: the preview shows its real download size first.
    const phone = matchMedia("(max-width: 700px), (pointer: coarse)").matches;
    let optedIn = !phone, muted = true;
    const mb = (bytes) => (bytes ? fill(T.stageSize, { mb: Math.max(1, Math.round(bytes / 1e6)) }) : "");
    const play = (url, bytes) => {
      reel.classList.toggle("none", !url);
      if (!url) return void (reel.innerHTML = `<div class="reel-note overline">${esc(T.stageNoVideo)}</div>`);
      if (!optedIn) {
        reel.innerHTML = `<button class="play" data-url="${esc(url)}">${ICON.play()}<span>${esc(T.stagePlay)}</span>${bytes ? `<span class="size">${esc(mb(bytes))}</span>` : ""}</button>`;
        return;
      }
      reel.innerHTML = `<video src="${esc(url)}" autoplay ${muted ? "muted" : ""} loop playsinline preload="auto"></video>
        <button class="snd" aria-pressed="${!muted}">${muted ? ICON.mute() : ICON.sound()}${roll(muted ? T.stageMute : T.stageSound)}</button>`;
      const v = $("video", reel);
      v.play?.().catch(() => { v.muted = true; muted = true; void v.play().catch(() => {}); });
    };
    reel.addEventListener("click", (e) => {
      const tap = e.target.closest(".play");
      if (tap) {
        optedIn = true;
        muted = false; // a tap is a gesture: start with sound
        return play(tap.dataset.url, null);
      }
      const snd = e.target.closest(".snd");
      if (snd) {
        muted = !muted;
        const v = $("video", reel);
        if (v) v.muted = muted;
        snd.setAttribute("aria-pressed", String(!muted));
        snd.innerHTML = `${muted ? ICON.mute() : ICON.sound()}${roll(muted ? T.stageMute : T.stageSound)}`;
      }
    });
    play(body.video, body.bytes);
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
      aura.stopAura?.();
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
        <label class="field">${ICON.search()}
          <input id="q" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(T.actSearch)}" aria-label="${esc(T.actSearch)}">
          <button class="clear" aria-label="clear">${ICON.close()}</button><span class="kbd" aria-hidden="true">/</span>
        </label>
      </div>
      <nav class="tabs" aria-label="sections"><i class="pill" aria-hidden="true"></i>${SECTIONS.map((k) => `<button data-section="${k}">${roll(T[`nav${k[0].toUpperCase()}${k.slice(1)}`])}</button>`).join("")}</nav>
      <div class="results" id="results" hidden></div>
    </section>
    <section class="margin"><div class="today panel" id="today"></div><div class="reset panel"><span class="lbl"></span><span class="time"></span><div class="bar"><i></i></div></div></section>
    <section class="board-wrap"><div class="board" id="board"></div><div class="view" id="view" hidden></div></section>`;
  const input = $("#q");
  input.addEventListener("input", () => {
    query = input.value;
    renderResults();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      input.value = query = "";
      renderResults();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== input) {
      e.preventDefault();
      input.focus();
    }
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
    const el = e.target.closest("[data-skin],[data-remove],[data-watch],[data-empty],[data-open]");
    if (!el) return;
    if (el.dataset.open && !el.dataset.skin && !el.dataset.remove) return void openStage(el.dataset.open, $("img", el.closest(".tile, .slot") ?? el));
    if (el.dataset.remove) return void change({ remove: el.dataset.remove });
    if (el.dataset.watch) return void change({ add: el.dataset.watch });
    if ("empty" in el.dataset) {
      input.focus();
      input.scrollIntoView({ block: "nearest" });
      return;
    }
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
  if (matchMedia("(hover: hover)").matches) input.focus();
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
    if (ok && what.add) fly(fromImg, what.add);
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
