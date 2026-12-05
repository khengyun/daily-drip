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

let toastTimer = 0;
function toast(text, bad = false) {
  const el = $("#toast");
  el.textContent = text;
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

function tile(s, mark, hit, cls = "", vp = null) {
  const owned = ownedSet().has(fold(s.n));
  return `<button class="tile ${mark} ${hit ? "hit" : ""} ${owned ? "owned" : ""} ${cls}" data-skin="${esc(s.n)}" aria-pressed="${mark === "mine"}" title="${esc(s.n)}">
    ${ICON.heart("i s")}
    <span class="art">${s.i ? `<img loading="lazy" decoding="async" alt="" src="${esc(s.i)}">` : ""}</span>
    <span class="nm">${esc(s.n)}</span>
    <span class="gn">${esc(s.w)}${vp ? ` · <b class="vp">${vp.toLocaleString()} VP</b>` : ""}</span>
    ${hit ? `<span class="flag">${esc(T.wishInShop)}</span>` : owned ? `<span class="flag own">${esc(T.colOwnedMark)}</span>` : ""}
  </button>`;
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
  const watch = canWatch ? `<button class="watch" data-watch="${esc(q)}">${ICON.eye()}${esc(fill(T.actWatch, { q }))}</button>` : "";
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
    return `<div class="slot ${size} ${hit ? "hit" : ""}" data-slot="${esc(s.n)}">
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
    slots.push(`<div class="slot w2 pat" data-slot="${esc(p)}">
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
  const chips = `<div class="who"><button data-who="all" aria-current="${statsWho === "all"}">${esc(T.statsEveryone)}</button>${list.map((p) => `<button data-who="${esc(p.puuid)}" aria-current="${statsWho === p.puuid}"><i style="background:${p.color}"></i>${nm(p)}</button>`).join("")}</div>`;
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
  const seg = (name, value, options) => `<div class="seg" role="radiogroup">${options.map(([v, label]) => `<button role="radio" data-set="${v}" aria-checked="${value === v}">${esc(label)}</button>`).join("")}</div>`;
  const recap = s.recap;
  return `<div class="view-head"><h2>${esc(T.setTitle)}</h2></div><div class="settings">
    <section class="panel row-set"><div><div class="label">${esc(T.setLinked)}</div>${s.dead ? `<div class="warn">${esc(T.setDead)}</div>` : ""}</div></section>
    ${s.recapsOn ? `<section class="panel row-set"><div><div class="label">${esc(T.setRecaps)}</div><div class="hint">${esc(T.setRecapsHint)}</div></div>
      ${recap ? seg("recap", recap.enabled ? "on" : "off", [["on", T.setOn], ["off", T.setOff]]) : `<button class="btn" data-set="on">${esc(T.setJoin)}</button>`}</section>
      ${recap ? `<section class="panel row-set"><div><div class="label">${esc(T.setTrigger)}</div></div>${seg("trigger", recap.trigger, [["presence", T.setPresence], ["poll", T.setPoll]])}</section>
      <section class="panel row-set"><div></div><button class="btn danger" data-set="leave">${esc(T.setLeave)}</button></section>` : ""}` : `<section class="panel row-set"><div class="hint">${esc(T.actRecapsOff)}</div></section>`}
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
function tickReset() {
  const now = Date.now();
  const next = Math.ceil(now / DAY) * DAY;
  const left = next - now;
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const el = $(".reset");
  if (!el) return;
  $(".reset .lbl").textContent = T.actReset;
  $(".reset .time").textContent = `${h}:${two(m)}`;
  el.style.setProperty("--left", (left / DAY).toFixed(4));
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
      <nav class="tabs" aria-label="sections">${SECTIONS.map((k) => `<button data-section="${k}">${esc(T[`nav${k[0].toUpperCase()}${k.slice(1)}`])}</button>`).join("")}</nav>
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
    const el = e.target.closest("[data-skin],[data-remove],[data-watch],[data-empty]");
    if (!el) return;
    if (el.dataset.remove) return void change({ remove: el.dataset.remove });
    if (el.dataset.watch) return void change({ add: el.dataset.watch });
    if ("empty" in el.dataset) {
      input.focus();
      input.scrollIntoView({ block: "nearest" });
      return;
    }
    const name = el.dataset.skin;
    const existing = state.entries.find((x) => fold(x) === fold(name));
    void change(existing ? { remove: existing } : { add: name }, el);
  });
  render();
  go(location.hash.replace(/^#\/?/, ""));
  addEventListener("hashchange", () => go(location.hash.replace(/^#\/?/, "")));
  tickReset();
  setInterval(tickReset, 30_000);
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
    render();
    if (ok && what.add) fly(fromImg, what.add);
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
    const [list, mine] = await Promise.all([api("/api/skins"), api("/api/wishlist")]);
    skins = list.body;
    byName = new Map(skins.map((s) => [fold(s.n), s]));
    state = mine.body;
    shell();
  } catch (err) {
    center(err.fatal ? err.message : fill(T.actFailed || "Couldn't load: {why}", { why: err.message }));
  }
}

void main();
