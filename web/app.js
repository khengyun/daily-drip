// The wishlist page: every store skin, filtered on each keystroke (name, gun, skin line, rarity, any
// word order, accents ignored), grouped by skin line with the rarest first. Tap a skin to add or
// remove it. Plain JavaScript, no build step; the server is src/web.ts.

const RARITY = ["ultra", "exclusive", "premium", "deluxe", "select"];
const MAX_TILES = 160;
const SESSION = "daily-drip.session";

const $ = (sel) => document.querySelector(sel);
const app = $("#app");
let T = {};
let skins = [];
let state = { entries: [], today: [], max: 25 };
let session = null;
let query = "";

const fill = (text, values) => String(text ?? "").replace(/\{(\w+)\}/g, (m, k) => (k in values ? String(values[k]) : m));
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rarityRank = (r) => {
  const i = RARITY.findIndex((x) => fold(r).startsWith(x));
  return i < 0 ? RARITY.length : i;
};

let toastTimer = 0;
function toast(text, bad = false) {
  const el = $("#toast");
  el.textContent = text;
  el.className = `toast on${bad ? " bad" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), 2200);
}

function center(text) {
  app.className = "center";
  app.textContent = text;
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

// ---------- what's on the wishlist ----------

const exactNames = () => {
  const names = new Map(skins.map((s) => [fold(s.n), s.n]));
  return new Map(state.entries.filter((e) => names.has(fold(e))).map((e) => [fold(e), e]));
};
const patterns = () => {
  const names = new Set(skins.map((s) => fold(s.n)));
  return state.entries.filter((e) => !names.has(fold(e)));
};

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
  const scored = [];
  for (const s of skins) {
    const name = fold(s.n);
    const hay = `${name} ${fold(s.w)} ${fold(s.l)} ${fold(s.r)}`;
    if (!tokens.every((t) => hay.includes(t))) continue;
    const words = name.split(/\s+/);
    const score = name.startsWith(whole) ? 0 : tokens.every((t) => words.some((w) => w.startsWith(t))) ? 1 : tokens.every((t) => name.includes(t)) ? 2 : 3;
    scored.push({ s, score });
  }
  return scored;
}

/** Skin line + rarity groups (a line's knife can be rarer than its guns), best match first, then the rarest, then by name. */
function grouped(list) {
  const groups = new Map();
  for (const { s, score } of list) {
    const line = s.l ?? s.n;
    const key = `${line}|${s.r ?? ""}`;
    const g = groups.get(key) ?? { line, rarity: s.r, color: s.c, score, skins: [] };
    g.score = Math.min(g.score, score);
    g.skins.push(s);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.score - b.score || rarityRank(a.rarity) - rarityRank(b.rarity) || a.line.localeCompare(b.line));
}

// ---------- drawing ----------

function tile(s, mark, today) {
  const cls = ["tile", mark, today.has(fold(s.n)) ? "today" : ""].filter(Boolean).join(" ");
  return `<button class="${cls}" data-skin="${esc(s.n)}" title="${esc(s.n)}">
    <span class="heart">${mark ? "♥" : "♡"}</span>
    <span class="pic">${s.i ? `<img loading="lazy" decoding="async" alt="" src="${esc(s.i)}">` : ""}</span>
    <span class="name">${esc(s.n)}</span>
    <span class="sub"><span>${esc(s.w)}</span></span>${today.has(fold(s.n)) ? `<span class="tag">${esc(T.wishInShop)}</span>` : ""}
  </button>`;
}

function groupHtml(g, exact, pats, today) {
  const color = g.color ? `#${g.color}` : "var(--accent)";
  const skinsSorted = [...g.skins].sort((a, b) => a.n.localeCompare(b.n));
  return `<section class="group">
    <div class="ghead">
      <span class="bar" style="background:${color}"></span>
      <span class="gname">${esc(g.line)}</span>
      ${g.rarity ? `<span class="rar" style="color:${color};border-color:${color}66">${esc(g.rarity)}</span>` : ""}
    </div>
    <div class="grid">${skinsSorted.map((s) => tile(s, markOf(s, exact, pats), today)).join("")}</div>
  </section>`;
}

function render() {
  const exact = exactNames();
  const pats = patterns();
  const today = new Set(state.today.map(fold));
  const count = $(".count");
  count.textContent = `${state.entries.length}/${state.max}`;
  count.classList.toggle("full", state.entries.length >= state.max);
  $(".clear").classList.toggle("on", query.length > 0);
  const out = $("#out");
  const hint = $(".hint");

  if (!query.trim()) {
    hint.textContent = "";
    const mine = skins.filter((s) => exact.has(fold(s.n)));
    const chips = pats.length
      ? `<div class="over">${esc(T.actWatching)}</div><div class="chips">${pats.map((p) => `<span class="chip">${esc(p)}<button data-remove="${esc(p)}" aria-label="remove">×</button></span>`).join("")}</div>`
      : "";
    const groups = grouped(mine.map((s) => ({ s, score: 0 })));
    out.innerHTML = state.entries.length
      ? `${chips}${mine.length ? `<div class="over">${esc(T.actYours)}</div>` : ""}<div class="flow">${groups.map((g) => groupHtml(g, exact, pats, today)).join("")}</div>`
      : `<div class="empty">${esc(T.actEmpty)}</div>`;
    return;
  }

  const found = search(query);
  const q = query.trim();
  // Watching a name only helps when it's part of skin names (several now, or none yet): "vandal exclusive" matches skins, but no name.
  const inNames = found.filter(({ s }) => fold(s.n).includes(fold(q))).length;
  const canWatch = q.length >= 2 && !state.entries.some((e) => fold(e) === fold(q)) && (inNames > 1 || found.length === 0);
  const watch = canWatch ? `<button class="watch" data-watch="${esc(q)}">＋ ${esc(fill(T.actWatch, { q }))}</button>` : "";
  if (!found.length) {
    hint.textContent = "";
    out.innerHTML = `${watch}<div class="empty">${esc(fill(T.actNoMatch, { q }))}</div>`;
    return;
  }
  found.sort((a, b) => a.score - b.score);
  const shown = found.slice(0, MAX_TILES);
  hint.textContent = found.length > MAX_TILES ? fill(T.actMoreResults, { shown: MAX_TILES, n: found.length }) : "";
  out.innerHTML = `${watch}<div class="flow">${grouped(shown).map((g) => groupHtml(g, exact, pats, today)).join("")}</div>`;
}

function shell() {
  app.className = "wrap";
  app.innerHTML = `
    <header><span class="brand"><img class="logo" src="/logo.png" alt="daily-drip"><h1>${esc(T.actTitle)}</h1></span><span class="count"></span></header>
    <div class="search">
      <label>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input id="q" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(T.actSearch)}">
        <button class="clear" aria-label="clear">×</button>
      </label>
      <div class="hint"></div>
    </div>
    <div id="out"></div>`;
  const input = $("#q");
  input.addEventListener("input", () => {
    query = input.value;
    render();
  });
  $(".clear").addEventListener("click", () => {
    input.value = query = "";
    render();
    input.focus();
  });
  $("#out").addEventListener("click", (e) => {
    const el = e.target.closest("[data-skin],[data-remove],[data-watch]");
    if (!el) return;
    if (el.dataset.remove) return void change({ remove: el.dataset.remove });
    if (el.dataset.watch) return void change({ add: el.dataset.watch });
    const name = el.dataset.skin;
    const existing = state.entries.find((x) => fold(x) === fold(name));
    void change(existing ? { remove: existing } : { add: name });
  });
  input.focus();
  render();
}

let busy = false;
async function change(what) {
  if (busy) return;
  if (what.add && state.entries.length >= state.max) return toast(fill(T.actFull, { max: state.max }), true);
  busy = true;
  try {
    const { ok, body } = await api("/api/wishlist", { method: "POST", body: JSON.stringify(what) });
    state = { entries: body.entries, today: body.today, max: body.max };
    render();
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
    const link = decodeURIComponent(location.hash.slice(1));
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
    state = mine.body;
    shell();
  } catch (err) {
    center(err.fatal ? err.message : fill(T.actFailed || "Couldn't load: {why}", { why: err.message }));
  }
}

void main();
