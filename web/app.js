import { APP_NAME } from "./config.js";
import * as L from "./logic.js";
import * as api from "./api.js";
import { muscleSvg } from "./body.js";
import { icon } from "./icons.js";
import { chime } from "./sound.js";

const $app = document.getElementById("app");
const $sheet = document.getElementById("sheet");
const $toast = document.getElementById("toast");

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const S = {
  token: null,
  boot: null, // what the Sheet last told us (cached for offline)
  view: "loading", // landing | loading | error | home | workout | finish | done | history | progress | watch
  error: null,
  pick: null, // session chosen on the home screen, if not the next one
  active: null, // the workout in progress, saved on every change
  sheet: null, // the open bottom sheet
  finishNote: "",
  done: null, // summary shown after finishing
  open: new Set(), // expanded history cards
  fetchedAt: 0,
  watch: null, // instance_id of a workout in progress elsewhere, shown read-only
  undo: null, // how an exercise's sets were before a delete or tick-all, while Undo is on screen
  warm: false, // count warm-up sets on the Progress screen
  staleOk: null, // instance_id of a forgotten workout the client chose to keep going with
};

// Plain mode: names and numbers only, no coach notes, cues or effort nudges. Kept per device.
const plainKey = () => `wt.plain.${S.token}`;
const plain = () => !!api.LS.get(plainKey(), false);

const activeKey = () => `wt.active.${S.token}`;

/* ---------- data ---------- */

// Server data with anything not yet synced laid on top.
function data() {
  const b = S.boot;
  if (!b) return null;
  return { ...b, ...L.applyOps(b, api.pending(S.token)), groups: L.groupProgram(b.program) };
}

const libFor = (d, name) => d.exercises[L.norm(name)] || { exercise: name };
const cur = () => S.active.exercises[S.active.idx];

// The plan's target with its kg moved on from what was logged last time (L.progressTarget).
const targetFor = (d, name, target, sessionName) =>
  L.progressTarget(target, name, libFor(d, name), d, sessionName, L.truthy(d.client.show_rir), S.active && S.active.instance_id);

function saveActive() {
  if (S.active) api.LS.set(activeKey(), S.active);
}

// A workout the coach finished in the Sheet (or another phone finished) shouldn't stay open
// here: the next Finish on this phone would overwrite that session's row with this phone's copy.
function dropIfClosed() {
  if (!S.boot || !L.closedElsewhere(S.active, S.boot.sessions)) return false;
  S.active = null;
  api.LS.del(activeKey());
  S.sheet = null;
  sleep();
  if (S.view === "workout" || S.view === "finish") S.view = "home";
  toast("This workout was already finished", 3500);
  return true;
}
let saveTimer;
function saveActiveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveActive, 300);
}

/* ---------- boot ---------- */

function resolveToken() {
  const url = new URL(location.href);
  const fromUrl = (url.searchParams.get("u") || "").trim();
  if (/^[\w-]{1,64}$/.test(fromUrl)) {
    api.LS.set("wt.token", fromUrl);
    return fromUrl;
  }
  const saved = api.LS.get("wt.token", null);
  if (saved && /^[\w-]{1,64}$/.test(saved)) {
    // Keep the token in the address so "Add to Home Screen" captures it.
    url.searchParams.set("u", saved);
    history.replaceState(null, "", url);
    return saved;
  }
  return null;
}

async function init() {
  S.token = resolveToken();
  if (!S.token) {
    S.view = "landing";
    render();
    return;
  }
  api.onSync(onSyncChange);
  api.startAutoFlush(S.token);
  S.boot = api.cachedBoot(S.token);
  const saved = api.LS.get(activeKey(), null);
  S.active = saved && saved.instance_id && Array.isArray(saved.exercises) && saved.exercises.length ? saved : null;
  dropIfClosed();
  S.view = S.boot ? (S.active ? "workout" : "home") : "loading";
  if (S.boot) checkStale();
  render();
  if (S.view === "workout") wake();
  await refresh();
  api.flush(S.token);
  // Keep the watch view current, and let home notice a workout starting on another phone.
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    if (S.view === "watch") refresh();
    else if (S.view === "home" && !S.active && Date.now() - S.fetchedAt > 60000) refresh();
  }, 15000);
}

async function refresh() {
  try {
    S.boot = await api.fetchBoot(S.token);
    S.error = null;
    S.fetchedAt = Date.now();
  } catch (e) {
    S.error = e;
    if (e.code === "unknown_link") S.boot = null;
  }
  if (!S.boot) {
    S.view = "error";
    render();
    return;
  }
  if (S.view === "loading" || S.view === "error") {
    S.view = S.active ? "workout" : "home";
    if (checkStale()) {
      render();
      return;
    }
  }
  // Never re-render under someone typing a set, unless the workout itself has gone.
  if (dropIfClosed() || S.view === "home" || S.view === "history" || S.view === "progress" || S.view === "watch") render();
}

function onSyncChange() {
  // A sync moves writes from the queue into the cached copy, so re-read it.
  const cached = api.cachedBoot(S.token);
  if (cached) S.boot = cached;
  if (S.view === "home" || S.view === "done" || S.view === "history" || S.view === "progress") render();
}

/* ---------- views ---------- */

function syncPill() {
  const st = api.syncStatus();
  if (!st.pending) return "";
  const label = st.syncing ? "Syncing…" : st.error ? "Saved on phone" : "Not synced yet";
  return `<button class="sync ${st.error ? "warn" : ""}" data-a="sync">${icon("cloud", 16)}<span>${label}</span></button>`;
}

// An exercise's picture: its video's thumbnail, over a figure of the muscles it works for when
// there's no video (or it doesn't load). label: a short name on it, where the name isn't beside it.
function thumb(lib, name, extra = "", label = false) {
  const t = L.thumbUrl(lib.video_url);
  return `<span class="tfig">${muscleSvg(L.splitList(lib.primary_muscles))}</span>${t ? `<img src="${esc(t)}" alt="" loading="lazy">` : ""}${label ? `<span class="tname"><span>${esc(L.shortName(name))}</span></span>` : ""}${extra}`;
}

function chips(lib) {
  const p = L.splitList(lib.primary_muscles).map((m) => `<span class="chip">${esc(m)}</span>`);
  const s = L.splitList(lib.secondary_muscles).map((m) => `<span class="chip ghost">${esc(m)}</span>`);
  return p.length + s.length ? `<div class="chips">${p.join("")}${s.join("")}</div>` : "";
}

function viewLanding() {
  return `<main class="page centered">
    <div class="mark">${icon("stopwatch", 34)}</div>
    <h1 class="title">${esc(APP_NAME)}</h1>
    <p class="sub">Open the link your coach sent you to see today's workout.</p>
    <button class="btn btn-secondary" data-a="demo">Try the demo</button>
  </main>`;
}

function viewLoading() {
  return `<main class="page centered"><div class="spinner" aria-hidden="true"></div><p class="sub">Loading your plan…</p></main>`;
}

function viewError() {
  const code = S.error && S.error.code;
  const copy = {
    unknown_link: ["This link isn't recognised", "Ask your coach to send your link again."],
    not_configured: ["Not connected yet", "This app isn't linked to the training sheet yet. (Coach: add the Apps Script URL to config.js.)"],
  }[code] || ["Can't reach your plan", "Check your internet connection and try again."];
  return `<main class="page centered">
    <h1 class="title">${copy[0]}</h1>
    <p class="sub">${copy[1]}</p>
    <button class="btn btn-primary" data-a="retry">Try again</button>
  </main>`;
}

function viewHome(d) {
  const top = `<header class="bar">
    <span class="brand">${esc(APP_NAME)}</span><span class="grow"></span>${syncPill()}
    <button class="ib" data-a="progress" aria-label="Progress">${icon("chart")}</button>
    <button class="ib" data-a="history" aria-label="History">${icon("history")}</button>
  </header>`;
  const groups = d.groups;
  if (!groups.length) {
    return `${top}<main class="page"><h1 class="title">No plan yet</h1><p class="sub">Your coach hasn't added any sessions for you yet.</p></main>`;
  }
  const next = L.nextSession(groups, d.sessions);
  const done = L.finishedNumbers(d.sessions);
  const activeGroup = S.active && groups.find((x) => x.session === S.active.session);
  const g = activeGroup || groups.find((x) => x.session === S.pick) || next || groups[groups.length - 1];
  const items = g.items.map((r) => ({ name: r.exercise, lib: libFor(d, r.exercise), target: targetFor(d, r.exercise, L.toTarget(r), g.name) }));
  const muscles = L.muscleSummary(items);
  // Timed at this client's own pace once they've finished a workout or two.
  const pace = L.paceRatio(d, groups, (n) => (libFor(d, n).per_side ? 2 : 1));
  const mins = L.estimateMinutes(items.map((i) => ({ target: i.target, sides: i.lib.per_side ? 2 : 1 })), pace.ratio);
  const tag = S.active ? "In progress" : g === next ? "Up next" : done.has(g.session) ? "Done before" : "Picked";
  const hi = d.client.name ? `Hi ${esc(d.client.name)} · ` : "";

  const complete = !next && !S.active
    ? `<div class="callout">You've done every session in this plan. Your coach will add the next block. You can repeat any session meanwhile.</div>`
    : "";

  // A workout being logged on another phone (the client's, when the coach opens their link).
  const live = S.active ? null : L.liveWorkouts(d)[0];
  const liveCard = live
    ? `<button class="livecard" data-a="watch" data-id="${esc(live.instance_id)}">
        <span class="livedot" aria-hidden="true"></span>
        <span class="livetext"><b>Workout in progress</b><small>${esc(live.session_name)} · ${plural(live.sets, "set")} · last ${esc(L.agoText(Date.now() - Date.parse(live.last)))}</small></span>
        <span class="livego">Watch ${icon("next", 18)}</span></button>`
    : "";

  // One row of small chips that scrolls sideways, so the exercise list starts on the first screen.
  const muscleCards = muscles.length
    ? `<h2 class="mlabel">Target muscles</h2>
       <ul class="mchips" data-keep="mchips">${muscles
         .map(
           (m) => `<li class="mchip"><span class="mfig">${muscleSvg(m.muscle)}</span>
             <span class="mtext"><span class="mname">${esc(m.muscle)}</span><span class="msub">${plural(m.sets, "set")}</span></span></li>`,
         )
         .join("")}</ul>`
    : "";

  // Supersets are bracketed together under a label, so it's clear before the workout starts.
  const rows = items
    .map(({ name, lib, target }, i) => {
      const ss = L.supersetOf(items, i);
      const label = ss && ss.from === i
        ? `<li class="sslabel">${icon("swap", 16)}<span>Superset: one set of each, back to back, then rest</span></li>`
        : "";
      return `${label}<li class="exrow${ss ? " ss" : ""}">
        <a class="thumb" href="${esc(L.videoHref(lib.video_url, name))}" target="_blank" rel="noopener" aria-label="Watch ${esc(name)}">${thumb(lib, name, `<span class="play">${icon("play", 14)}</span>`)}</a>
        <div class="exinfo">
          <div class="exname">${esc(name)}</div>
          <div class="exsub">${esc(L.planLine(target, lib))}</div>
          ${target.note && !plain() ? `<div class="exnote">${esc(target.note)}</div>` : ""}
          ${chips(lib)}
        </div>
      </li>`;
    })
    .join("");

  return `${top}
  <main class="page with-cta">
    ${liveCard}
    <p class="eyebrow">${hi}Session ${groups.indexOf(g) + 1} of ${groups.length} · ${tag}</p>
    <h1 class="title">${esc(g.name)}</h1>
    ${S.active ? "" : `<button class="linkbtn" data-a="pick">Choose a different session</button>`}
    ${complete}
    ${muscleCards}
    <div class="listhead">
      <h2 class="h2">${plural(items.length, "Exercise")}</h2>
      <p class="sub">Estimated workout time is ${mins} min${pace.sessions ? " at your usual pace" : ""}</p>
    </div>
    <ul class="exlist">${rows}</ul>
    ${S.token === "demo" ? `<button class="linkbtn muted" data-a="resetDemo">Reset demo data</button>` : ""}
  </main>
  <footer class="cta">
    ${S.active
      ? `<button class="btn btn-primary" data-a="resume">Resume Workout</button>`
      : `<button class="btn btn-primary" data-a="start" data-n="${g.session}">Start Workout</button>`}
  </footer>`;
}

function viewWatch(d) {
  const rows = d.log.filter((r) => r.instance_id === S.watch);
  const finished = d.sessions.find((x) => x.instance_id === S.watch && x.finished_at);
  const top = `<header class="bar">
    <button class="ib" data-a="home" aria-label="Back">${icon("back")}</button>
    <span class="bar-title">${finished ? "Finished" : "Live"}</span><span class="ib"></span>
  </header>`;
  if (!rows.length) {
    return `${top}<main class="page"><h1 class="title">Nothing logged</h1><p class="sub">This workout was discarded or hasn't synced yet.</p></main>`;
  }
  const first = rows[0];
  const g = d.groups.find((x) => x.session === L.numOrNull(first.session));
  const w = L.liveWorkout(g, rows);
  const times = rows.map((r) => Date.parse(r.logged_at)).filter((t) => !Number.isNaN(t));
  const last = Math.max(...times);
  const sets = rows.filter((r) => r.set_type !== "W").length;
  const status = finished
    ? `Finished · ${plural(L.numOrNull(finished.duration_min) || 0, "minute")} · ${plural(sets, "set")}`
    : `${plural(sets, "set")} logged · last set ${L.agoText(Date.now() - last)}`;
  const list = w.exercises
    .map((e, i) => {
      const bw = !!libFor(d, e.name).bodyweight;
      const working = e.sets.filter((x) => x.set_type !== "W").length;
      const state = !finished && i === w.current ? "now" : e.target && working >= e.target.sets ? "done" : "";
      const label = { now: "Now", done: "Done" }[state] || (working ? `${working} of ${e.target ? e.target.sets : working}` : "");
      const sub = e.swappedFrom ? `Instead of ${e.swappedFrom}` : e.added ? "Added today" : e.target ? L.planLine(e.target, libFor(d, e.name)) : "";
      const setsText = e.sets.length
        ? e.sets.map((x) => `${x.set_type === "W" ? "W " : ""}${L.setText(x, bw)}`).join(" · ")
        : "Not started";
      return `<li class="${state}"><span class="lhead"><span class="sname">${esc(e.name)}</span>${label ? `<span class="lstate">${esc(label)}</span>` : ""}</span>
        ${sub ? `<span class="lsub">${esc(sub)}</span>` : ""}<span class="ssets">${esc(setsText)}</span></li>`;
    })
    .join("");
  return `${top}
  <main class="page">
    <p class="eyebrow">${finished ? "Done" : `<span class="livedot" aria-hidden="true"></span> Updates every 15 seconds`}</p>
    <h1 class="title">${esc(first.session_name)}</h1>
    <p class="sub">${esc(status)}</p>
    <ul class="sumlist live">${list}</ul>
    <p class="sub small">Ticked sets show up here. Numbers typed but not ticked stay on their phone.</p>
  </main>`;
}

function restInfo() {
  return L.restState(S.active && S.active.rest, Date.now());
}
const restText = (r) => (r.phase === "over" ? L.fmtOver(r.over) : L.fmtClock(r.remaining));
const restLabel = (r) => (r.phase === "over" ? "Rest's up. Tap to clear" : "Rest timer");

// Display numbers for each set: warm-ups count W1, W2…, working sets 1, 2, 3…
function numbering(ex) {
  let n = 0;
  let w = 0;
  return ex.sets.map((s) => (s.type === "W" ? ++w : ++n));
}

// Barbell warm-ups start at the empty bar.
const barKg = (lib) => (L.splitList(lib.equipment).some((q) => L.norm(q) === "barbell") ? 20 : 0);

// The pre-filled numbers for every set of an exercise (see L.prefills). After a ticked set
// that was a struggle or clearly easy, the next set's numbers move (L.adjustNext).
function suggestions(ex, last, lib, d = data()) {
  const opts = {
    step: L.stepFor(ex.name, lib, d),
    name: ex.name,
    useRir: L.truthy(d.client.show_rir),
    unit: L.repsUnit(ex.name, lib, ex.target),
  };
  return L.prefills(ex.target, ex.sets, last, !!lib.bodyweight, barKg(lib), opts);
}

// A box's value: what was typed, else its pre-fill, marked data-pre so the two can be told
// apart. Ticked sets show only what was logged.
const isPre = (s, sg, f) => s[f] === "" && !s.done && sg[f] !== "";
const boxValue = (s, sg, f) => `value="${esc(isPre(s, sg, f) ? sg[f] : s[f])}"${isPre(s, sg, f) ? " data-pre" : ""}`;

function viewWorkout(d) {
  const a = S.active;
  const ex = cur();
  const lib = libFor(d, ex.name);
  const bw = !!lib.bodyweight;
  const showRir = d.client.show_rir;
  const last = L.lastPerformance(d.log, ex.name, a.instance_id);
  const nums = numbering(ex);
  const sugg = suggestions(ex, last, lib, d);
  const working = ex.sets.filter((s) => s.type === "N");
  const doneN = working.filter((s) => s.done).length;
  const wCount = ex.sets.length - working.length;
  const allDone = ex.sets.length > 0 && ex.sets.every((s) => s.done);
  const label = !working.length
    ? "No working sets"
    : doneN >= working.length
      ? `All ${working.length} sets done`
      : `Set ${doneN + 1} of ${working.length}`;
  const rest = restInfo();
  // The next set to do, when its numbers moved after the last one.
  const nextAdj = ex.sets.map((s, i) => (s.type === "N" && !s.done ? sugg[i] : null)).find(Boolean);
  const moved = nextAdj && nextAdj.adjusted ? nextAdj : null;
  const nudge = plain() ? null : showRir ? L.rirNudge(ex.target, ex.sets, last, bw, moved) : moved ? L.adjustNote(moved, bw) : null;
  const grid = `grid${bw ? " no-kg" : ""}${showRir ? "" : " no-rir"}`;
  // Last time they marked this one as painful, so today's load doesn't go up (L.progressTarget).
  const held = !nudge && !plain() && ex.target.held === "pain" && !doneN
    ? "You noted pain on this last time, so the weight doesn't go up today."
    : "";

  const strip = a.exercises
    .map((e, i) => {
      const w = e.sets.filter((s) => s.type === "N");
      const complete = w.length > 0 && w.every((s) => s.done);
      const ss = L.supersetOf(a.exercises, i);
      const tile = `<button class="tile${i === a.idx ? " on" : ""}${complete ? " complete" : ""}" data-a="go" data-i="${i}" aria-label="${esc(e.name)}${complete ? ", done" : ""}${ss ? ", superset" : ""}">
        <span class="tthumb">${thumb(libFor(d, e.name), e.name, complete ? `<span class="tdone">${icon("check", 18)}</span>` : "", true)}</span>
        <span class="tbar"></span></button>`;
      return `${ss && ss.from === i ? '<span class="ssband">' : ""}${tile}${ss && ss.to === i ? "</span>" : ""}`;
    })
    .join("") +
    `<button class="tile" data-a="addEx" aria-label="Add an exercise"><span class="tthumb addthumb">${icon("plus", 26)}</span><span class="tbar hidden"></span></button>`;

  const sup = L.supersetOf(a.exercises, a.idx);
  const partner = sup && (a.idx < sup.to ? a.idx + 1 : sup.from);
  const pname = sup ? esc(a.exercises[partner].name) : "";
  const superset = sup
    ? `<div class="ssbox">
        <p class="sshead">${icon("swap", 16)}<span>Superset · ${a.idx - sup.from + 1} of ${sup.to - sup.from + 1}</span></p>
        <p class="sstext">${a.idx < sup.to
          ? `Do a set here, then go straight to <b>${pname}</b>. No rest in between.`
          : `Do a set here straight after ${esc(a.exercises[a.idx - 1].name)}, then rest ${L.fmtClock(ex.target.rest)} and go back to <b>${pname}</b>.`}</p>
        <button class="ssgo" data-a="go" data-i="${partner}">${a.idx < sup.to ? "Go to" : "Back to"} ${pname} ${icon("next", 16)}</button>
      </div>`
    : "";
  // After a set here, the bottom button points at the partner while the pair is mid-round.
  const ticked = (e) => e.sets.filter((s) => s.type === "N" && s.done).length;
  const hasLeft = (e) => e.sets.some((s) => s.type === "N" && !s.done);
  const ssTurn = sup && hasLeft(a.exercises[partner]) &&
    (a.idx < sup.to ? ticked(ex) > ticked(a.exercises[partner]) : ticked(ex) >= ticked(a.exercises[partner]) && ticked(ex) > 0);

  const rows = ex.sets
    .map((s, i) => {
      const sg = sugg[i];
      let col;
      let muted = false;
      if (s.type === "W") {
        col = sg.kg !== "" ? `${sg.kg} kg × ${sg.reps}` : "Warm-up";
      } else if (ex.showLast) {
        const p = last && last.sets[nums[i] - 1];
        col = p ? L.setText(p, bw) : "—";
        muted = !p;
      } else if (sg.adjusted && !s.done) {
        // Moved after the set before: show what this set is now aiming for.
        col = `${sg.adjusted < 0 ? "↓" : "↑"} ${L.setText({ kg: sg.kg, reps: sg.reps }, bw)}`;
      } else {
        col = L.targetText(ex.target, bw);
        muted = col === "No target";
      }
      const n = s.type === "W" ? "W" : nums[i];
      // Coloured by effort: what's logged, else what ticking would log.
      const tone = L.rirTone(s.rir !== "" ? s.rir : s.type === "W" ? "" : L.rirPrefill(ex.target, nums[i]));
      const rirCell = showRir
        ? `<button class="cell rir${tone ? ` t-${tone}` : ""}${s.rir === "" ? " pre" : ""}" data-a="rir" data-si="${i}" aria-label="Set ${n} reps in reserve">${
            s.rir !== "" ? esc(s.rir === "5" ? "5+" : s.rir) : `<span class="ph">${esc(s.type === "W" ? "–" : L.rirFor(ex.target, nums[i]) || "–")}</span>`
          }</button>`
        : "";
      return `<div class="swipe" data-si="${i}">
        <button class="swdel" data-a="swipeDel" data-si="${i}" tabindex="-1" aria-hidden="true">Delete</button>
        <div class="srow ${grid}${s.done ? " done" : ""}">
        <button class="badge${s.type === "W" ? " w" : ""}" data-a="setmenu" data-si="${i}" aria-label="Set ${n} options">${n}</button>
        <div class="tgt${muted ? " muted" : ""}">${col.split(" × ").map((p, j) => `<span>${j ? "× " : ""}${esc(p)}</span>`).join(" ")}</div>
        ${bw ? "" : `<input class="cell" data-f="kg" data-si="${i}" inputmode="decimal" enterkeyhint="next" autocomplete="off" placeholder="${esc(sg.kg)}" ${boxValue(s, sg, "kg")} aria-label="Set ${n} kilograms${lib.per_hand ? " per hand" : ""}">`}
        <input class="cell" data-f="reps" data-si="${i}" inputmode="numeric" enterkeyhint="done" autocomplete="off" placeholder="${esc(sg.reps)}" ${boxValue(s, sg, "reps")} aria-label="Set ${n} reps${lib.per_side ? " each side" : ""}">
        ${rirCell}
        <button class="chk${s.done ? " on" : ""}" data-a="tick" data-si="${i}" aria-pressed="${s.done}" aria-label="Set ${n} done">${s.done ? icon("check", 20) : ""}</button>
      </div></div>`;
    })
    .join("");

  const isLast = a.idx === a.exercises.length - 1;
  const everything = a.exercises.every((e) => e.sets.every((s) => s.done));
  const ctaPrimary = isLast ? everything : allDone;

  return `<header class="wbar">
    <button class="ib" data-a="menu" aria-label="Workout menu">${icon("menu")}</button>
    <span class="elapsed" data-elapsed>${L.fmtElapsed(Date.now() - Date.parse(a.started_at))}</span>
    <span class="grow"></span>
    <button class="restbtn${rest.running ? " on" : ""}${rest.phase === "over" ? " over" : ""}" data-a="rest" aria-label="${restLabel(rest)}">
      ${icon("stopwatch", 22)}<span class="restclock" data-rest>${restText(rest)}</span>
      <span class="restbar"><i data-restbar style="width:${rest.running ? (rest.remaining / rest.total) * 100 : 0}%"></i></span>
    </button>
  </header>
  <nav class="strip" data-keep="strip" aria-label="Exercises">${strip}</nav>
  <main class="page with-cta">
    <h1 class="extitle">${esc(ex.name)}</h1>
    <p class="setlabel">${label}</p>
    ${nudge ? `<p class="nudge ${nudge.tone}" role="status">${esc(nudge.text)}</p>` : ""}
    ${held ? `<p class="nudge hold" role="status">${esc(held)}</p>` : ""}
    ${ex.swappedFrom ? `<button class="swapnote" data-a="swap">${icon("swap", 16)}<span>Instead of ${esc(ex.swappedFrom)}</span></button>` : ""}
    ${superset}
    ${ex.target.note && !plain() ? `<div class="callout small">${esc(ex.target.note)}</div>` : ""}
    <div class="pills" data-keep="pills">
      <a class="pill" href="${esc(L.videoHref(lib.video_url, ex.name))}" target="_blank" rel="noopener">${icon("play", 18)}<span>Video</span></a>
      <button class="pill" data-a="info">${icon("info", 18)}<span>Info</span></button>
      <button class="pill" data-a="warmup">${wCount ? `<span class="count">${wCount}</span>` : icon("warm", 18)}<span>Warm Up</span></button>
      <button class="pill${ex.swappedFrom ? " has" : ""}" data-a="swap">${icon("swap", 18)}<span>Swap</span></button>
      <button class="pill${ex.note || ex.pain ? " has" : ""}" data-a="note">${icon("note", 18)}<span>Note</span></button>
    </div>
    <div class="table">
      <div class="shead ${grid}">
        <span>Set</span>
        <button class="tgl" data-a="toggleLast" aria-label="Switch between target and last time">${ex.showLast ? "Last" : "Target"} ${icon("swap", 18)}</button>
        ${bw ? "" : `<span>${lib.per_hand ? "kg/hand" : "kg"}</span>`}
        <span>${lib.per_side ? "Reps/side" : "Reps"}</span>
        ${showRir ? "<span>RIR</span>" : ""}
        <button class="chk${allDone ? " on" : ""}" data-a="tickAll" aria-label="${allDone ? "Untick every set" : "Tick every set"}">${allDone ? icon("check", 20) : ""}</button>
      </div>
      ${rows}
    </div>
    <button class="addset" data-a="addset" aria-label="Add a set">${icon("plus")}</button>
  </main>
  <footer class="cta">
    ${ssTurn
      ? `<button class="btn btn-primary" data-a="go" data-i="${partner}"><span class="ell">Superset: ${a.idx < sup.to ? "" : "back to "}${pname}</span>${icon("next", 20)}</button>`
      : `<button class="btn ${ctaPrimary ? "btn-primary" : "btn-secondary"}" data-a="${isLast ? "finish" : "next"}">
      <span class="ell">${isLast ? "Finish Workout" : `Next: ${esc(a.exercises[a.idx + 1].name)}`}</span>${icon("next", 20)}
    </button>`}
  </footer>`;
}

// A forgotten workout ends at its last ticked set, not days later when it's finally closed.
const endOf = (a) => (L.isStale(a, Date.now()) ? Date.parse(L.lastActivity(a)) : Date.now());

function summarize(a) {
  let sets = 0;
  let volume = 0;
  let unticked = 0;
  const lines = [];
  for (const e of a.exercises) {
    const done = e.sets.filter((s) => s.done && s.type === "N");
    unticked += e.sets.filter((s) => !s.done && s.type === "N").length;
    sets += done.length;
    for (const s of done) volume += (L.numOrNull(s.kg) || 0) * (L.numOrNull(s.reps) || 0);
    if (done.length) lines.push({ name: e.name, sets: done });
  }
  const minutes = Math.max(1, Math.round((endOf(a) - Date.parse(a.started_at)) / 60000));
  return { sets, volume: Math.round(volume), unticked, lines, minutes, bests: bestsOf(a, lines) };
}

// New personal bests today, against this client's earlier workouts (L.personalBests).
function bestsOf(a, lines) {
  const d = data();
  if (!d) return [];
  const ex = (n) => a.exercises.find((e) => e.name === n);
  return L.personalBests(lines, d.log, {
    instance: a.instance_id,
    bodyweight: (n) => !!libFor(d, n).bodyweight,
    unit: (n) => L.repsUnit(n, libFor(d, n), (ex(n) || {}).target),
  });
}

function bestsBlock(bests) {
  if (!bests || !bests.length) return "";
  return `<section class="bests" aria-label="New personal bests">
    <h2 class="bhead">${icon("trophy", 22)}<span>${bests.length === 1 ? "New personal best" : `${bests.length} new personal bests`}</span></h2>
    <ul>${bests.map((b) => `<li><span class="sname">${esc(b.name)}</span><span class="ssets">${esc(L.bestText(b))}</span></li>`).join("")}</ul>
  </section>`;
}

function stats(sum) {
  return `<div class="stats">
    <div><b>${sum.minutes}</b><span>minutes</span></div>
    <div><b>${sum.sets}</b><span>sets</span></div>
    <div><b>${sum.volume.toLocaleString("en-IN")}</b><span>kg lifted</span></div>
  </div>`;
}

function viewFinish(d) {
  const a = S.active;
  const sum = summarize(a);
  const name = d.client.name ? `, ${esc(d.client.name)}` : "";
  const bwFor = (n) => !!libFor(d, n).bodyweight;
  return `<header class="bar">
    <button class="ib" data-a="backToWorkout" aria-label="Back to workout">${icon("back")}</button>
    <span class="bar-title">Finish</span><span class="ib"></span>
  </header>
  <main class="page with-cta">
    <h1 class="title">${sum.sets ? `Nice work${name}` : "Nothing ticked yet"}</h1>
    <p class="sub">${esc(a.session_name)}</p>
    ${stats(sum)}
    ${bestsBlock(sum.bests)}
    ${sum.unticked
      ? `<div class="callout warn">${plural(sum.unticked, "planned set")} not ticked. Unticked sets aren't saved.
          <button class="linkbtn" data-a="logAll">Log ${sum.unticked === 1 ? "it" : "them"} with the numbers shown</button></div>`
      : ""}
    <ul class="sumlist">${sum.lines
      .map((l) => `<li><span class="sname">${esc(l.name)}</span><span class="ssets">${l.sets.map((s) => esc(L.setText(s, bwFor(l.name)))).join(" · ")}</span></li>`)
      .join("")}</ul>
    ${sum.sets
      ? `<label class="lbl" for="fnote">How did it go?</label>
         <textarea id="fnote" class="ta" data-f="finishNote" rows="3" maxlength="1000" placeholder="Energy, any pain, anything your coach should know">${esc(S.finishNote)}</textarea>`
      : `<p class="sub">Tick each set as you finish it. If you're stopping, you can discard this workout.</p>`}
  </main>
  <footer class="cta">
    ${sum.sets
      ? `<button class="btn btn-primary" data-a="finishSave">Finish &amp; Save</button>`
      : `<button class="btn btn-secondary" data-a="discardYes">Discard workout</button>`}
  </footer>`;
}

function syncLine() {
  const st = api.syncStatus();
  if (S.token === "demo") return "Demo mode: saved on this device only.";
  if (!st.pending) return "Your coach can see this session.";
  if (st.syncing) return "Sending to your coach…";
  return "Saved on this phone. It'll send by itself when you're back online.";
}

function viewDone() {
  const s = S.done;
  return `<main class="page centered">
    <div class="donecheck">${icon("check", 40)}</div>
    <h1 class="title">Workout saved</h1>
    <p class="sub">${esc(s.session_name)}</p>
    ${stats(s)}
    ${bestsBlock(s.bests)}
    <p class="sub syncline">${esc(syncLine())}</p>
    <button class="btn btn-primary" data-a="home">Done</button>
  </main>`;
}

function viewHistory(d) {
  const list = L.history(d);
  const body = list.length
    ? list
        .map((h) => {
          const open = S.open.has(h.instance_id);
          const working = h.exercises.reduce((n, e) => n + e.sets.filter((s) => s.set_type !== "W").length, 0);
          const detail = open
            ? `<div class="hbody">${h.exercises
                .map((e) => {
                  const bw = !!libFor(d, e.name).bodyweight;
                  const from = (e.sets.find((x) => x.swapped_from) || {}).swapped_from;
                  return `<div class="hex"><div class="hexname">${esc(e.name)}${from ? ` <span class="hswap">instead of ${esc(from)}</span>` : ""}</div>${e.sets
                    .map((s) => `<div class="hset"><span class="hb${s.set_type === "W" ? " w" : ""}">${s.set_type === "W" ? "W" : esc(s.set_no)}</span>${esc(L.setText(s, bw))}</div>`)
                    .join("")}</div>`;
                })
                .join("")}${h.note ? `<div class="callout small">${esc(h.note)}</div>` : ""}</div>`
            : "";
          return `<article class="hcard">
            <button class="hhead" data-a="toggleHist" data-id="${esc(h.instance_id)}" aria-expanded="${open}">
              <span><span class="hname">${esc(h.session_name)}</span>
              <span class="hsub">${esc(L.fmtDay(h.date))} · ${esc(h.duration_min)} min · ${plural(working, "set")}</span></span>
              <span class="chev${open ? " up" : ""}">${icon("back", 20)}</span>
            </button>${detail}</article>`;
        })
        .join("")
    : `<p class="sub">No finished workouts yet.</p>`;
  return `<header class="bar">
    <button class="ib" data-a="home" aria-label="Back">${icon("back")}</button>
    <span class="bar-title">History</span>${syncPill() || '<span class="ib"></span>'}
  </header>
  <main class="page">${body}</main>`;
}

/* ---------- progress ---------- */

// A small line of estimated 1RMs (or top-set reps when there's no load), oldest to newest.
function spark(values) {
  const v = values.filter((x) => x != null);
  if (v.length < 2) return "";
  const w = 96, h = 28, lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 2 - ((x - lo) / span) * (h - 4)).toFixed(1)}`);
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts.join(" ")}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${pts[pts.length - 1].split(",")[0]}" cy="${pts[pts.length - 1].split(",")[1]}" r="2.5" fill="currentColor"/></svg>`;
}

function topText(top, bw) {
  if (!top) return "";
  return top.kg && !bw ? `${L.fmtNum(top.kg)} kg × ${L.fmtNum(top.reps)}` : `${L.fmtNum(top.reps)} reps`;
}

function viewProgress(d) {
  const weeks = L.weeklyVolume(d, { warm: S.warm, weeks: 8 });
  const now = weeks[weeks.length - 1];
  const maxSets = Math.max(1, ...weeks.map((w) => w.sets));
  const bars = `<div class="vbars" role="img" aria-label="Working sets per week, last 8 weeks">${weeks
    .map((w) => `<div class="vbar${w === now ? " now" : ""}"><span style="height:${Math.round((w.sets / maxSets) * 100)}%"></span><small>${w.sets || ""}</small></div>`)
    .join("")}</div>`;
  const block = L.blockWeeks(d.groups, d.sessions);
  const blockHtml = block.length
    ? `<h2 class="sh-h">Block weeks</h2><div class="bweeks">${block
        .map((b) => `<div class="bweek${b.done >= b.planned ? " full" : b.done ? " part" : ""}"><b>${b.week}</b><small>${b.done}/${b.planned}</small></div>`)
        .join("")}</div>`
    : "";
  const list = L.progress(d, { warm: S.warm });
  const cards = list.length
    ? list
        .map((p) => {
          const bw = !!libFor(d, p.name).bodyweight;
          const useE = !bw && p.best;
          const series = p.points.map((x) => (useE ? x.e1rm : x.top.reps));
          return `<div class="pcard">
            <div class="pmain"><div class="pname">${esc(p.name)}</div>
            <div class="psub">Last ${esc(topText(p.last.top, bw))} · ${esc(L.fmtDay(p.last.date))}</div>
            <div class="psub">Best ${esc(topText(p.bestTop, bw))}${useE ? ` · e1RM ${L.fmtNum(p.best)} kg` : ""} · ${plural(p.times, "time")}</div></div>
            ${spark(series)}</div>`;
        })
        .join("")
    : `<p class="sub">Finish a workout and your numbers show up here.</p>`;
  return `<header class="bar">
    <button class="ib" data-a="home" aria-label="Back">${icon("back")}</button>
    <span class="bar-title">Progress</span>${syncPill() || '<span class="ib"></span>'}
  </header>
  <main class="page">
    <div class="stats">
      <div><b>${now.sessions}</b><span>workouts this week</span></div>
      <div><b>${now.sets}</b><span>${S.warm ? "sets" : "working sets"}</span></div>
      <div><b>${now.kg.toLocaleString("en-IN")}</b><span>kg lifted</span></div>
    </div>
    <h2 class="sh-h">Sets per week</h2>
    ${bars}
    ${blockHtml}
    <div class="prow"><h2 class="sh-h">Exercises</h2>
      <button class="chip${S.warm ? "" : " ghost"}" data-a="toggleWarm" aria-pressed="${S.warm}">${S.warm ? "Warm-ups counted" : "Warm-ups left out"}</button></div>
    ${cards}
    <button class="setting" data-a="togglePlain" aria-pressed="${plain()}">
      <span><b>Plain mode</b><small>Names and numbers only: hides coach notes, how-to cues and effort tips on this device.</small></span>
      <span class="switch${plain() ? " on" : ""}"></span>
    </button>
  </main>`;
}

/* ---------- bottom sheets ---------- */

const RIR_LABELS = ["No more", "1 more", "2 more", "3 more", "4 more", "Easy"];

const SHEETS = {
  stale() {
    const a = S.active;
    const n = a.exercises.reduce((k, e) => k + e.sets.filter((s) => s.done && s.type === "N").length, 0);
    return `<h2 class="sh-title">Finish your last workout?</h2>
      <p class="sh-sub">${esc(a.session_name)} from ${esc(L.fmtDay(a.date))} is still open.</p>
      ${n
        ? `<p class="sh-p">You ticked ${plural(n, "set")}. Saving finishes it at your last ticked set.</p>
           <button class="btn btn-primary" data-a="staleSave">Save it</button>
           <button class="btn btn-secondary" data-a="staleKeep">Keep going</button>
           <button class="btn btn-ghost danger" data-a="discardYes">Discard it</button>`
        : `<p class="sh-p">Nothing was ticked, so there's nothing to save.</p>
           <button class="btn btn-primary" data-a="discardYes">Discard it</button>
           <button class="btn btn-secondary" data-a="staleKeep">Keep going</button>`}`;
  },
  pick() {
    const d = data();
    const next = L.nextSession(d.groups, d.sessions);
    const done = L.finishedNumbers(d.sessions);
    return `<h2 class="sh-title">Choose a session</h2><div class="sh-list">${d.groups
      .map(
        (g) => `<button class="sh-item" data-a="pickSession" data-n="${g.session}">
          <span><b>${esc(g.name)}</b><small>${plural(g.items.length, "exercise")}</small></span>
          <span class="muted">${g === next ? "Up next" : done.has(g.session) ? "Done" : ""}</span></button>`,
      )
      .join("")}</div>`;
  },
  rir() {
    const ex = cur();
    const s = ex.sets[S.sheet.si];
    const n = numbering(ex)[S.sheet.si];
    const goal = s.type === "W" ? "" : L.rirFor(ex.target, n);
    return `<h2 class="sh-title">Reps in reserve</h2>
      <p class="sh-sub">Set ${s.type === "W" ? "W" : n}: how many more reps could you have done with good form?</p>
      ${goal ? `<p class="sh-sub">Your coach's target: <b>${esc(goal)}</b></p>` : ""}
      <div class="rirgrid">${RIR_LABELS.map(
        (lab, v) => `<button class="rirbtn${s.rir === String(v) ? " on" : ""}" data-a="setRir" data-v="${v}"><b>${v === 5 ? "5+" : v}</b><span>${lab}</span></button>`,
      ).join("")}</div>
      <button class="btn btn-secondary" data-a="setRir" data-v="">${s.rir !== "" ? "Clear" : "Skip"}</button>`;
  },
  setmenu() {
    const ex = cur();
    const s = ex.sets[S.sheet.si];
    const n = numbering(ex)[S.sheet.si];
    return `<h2 class="sh-title">${s.type === "W" ? `Warm-up set ${n}` : `Set ${n}`}</h2>
      <div class="sh-list">
        <button class="sh-item" data-a="toggleType">${s.type === "W" ? "Make it a working set" : "Make it a warm-up set"}</button>
        <button class="sh-item danger" data-a="deleteSet">Delete this set</button>
      </div>
      <button class="btn btn-secondary" data-a="closeSheet">Cancel</button>`;
  },
  bigReps() {
    const { x, si, reps } = S.sheet;
    const ex = S.active.exercises[x];
    const n = numbering(ex)[si];
    const r = esc(reps);
    return `<h2 class="sh-title">${r} reps?</h2>
      <p class="sh-sub">${esc(ex.name)} · ${ex.sets[si].type === "W" ? "warm-up" : `set ${n}`}</p>
      <p class="sh-p">That's a lot for one set. Check the number before it's saved.</p>
      <button class="btn btn-primary" data-a="repsFix">Fix the number</button>
      <button class="btn btn-secondary" data-a="repsOk" data-si="${si}">Yes, ${r} is right</button>`;
  },
  info() {
    const d = data();
    const ex = cur();
    const lib = libFor(d, ex.name);
    const bw = !!lib.bodyweight;
    const perfs = L.performances(d.log, ex.name, S.active.instance_id).slice(0, 4);
    return `<h2 class="sh-title">${esc(ex.name)}</h2>
      <p class="sh-sub">${esc(L.planLine(ex.target, lib))} · rest ${L.fmtClock(ex.target.rest)}</p>
      ${ex.target.note && !plain() ? `<div class="callout"><b>From your coach</b><br>${esc(ex.target.note)}</div>` : ""}
      ${lib.cues && !plain() ? `<h3 class="sh-h">How to</h3><p class="sh-p">${esc(lib.cues)}</p>` : ""}
      ${chips(lib)}
      <h3 class="sh-h">Recent</h3>
      ${perfs.length
        ? perfs.map((p) => `<div class="perf"><span class="pd">${esc(L.fmtDay(p.date))}</span><span>${p.sets.map((s) => esc(L.setText(s, bw))).join(" · ")}</span></div>`).join("")
        : `<p class="sh-p muted">Nothing logged yet.</p>`}
      <a class="btn btn-secondary" href="${esc(L.videoHref(lib.video_url, ex.name))}" target="_blank" rel="noopener">${icon("play", 18)} Watch video</a>`;
  },
  note() {
    const ex = cur();
    return `<h2 class="sh-title">Note for your coach</h2>
      <p class="sh-sub">${esc(ex.name)}</p>
      <button class="setting" data-a="togglePain" aria-pressed="${!!ex.pain}">
        <span><b>It hurt</b><small>Your coach sees it, and the weight won't go up next time.</small></span>
        <span class="switch${ex.pain ? " on" : ""}"></span>
      </button>
      <textarea class="ta" data-f="exnote" rows="4" maxlength="1000" placeholder="How did it feel? Anything to change?">${esc(ex.note)}</textarea>
      <button class="btn btn-primary" data-a="closeSheet">Done</button>`;
  },
  rest() {
    const r = restInfo();
    if (r.running) {
      return `<h2 class="sh-title">Rest</h2>
        <div class="bigclock" data-rest>${L.fmtClock(r.remaining)}</div>
        <div class="sh-row"><button class="btn btn-secondary" data-a="restAdj" data-v="-15">−15s</button>
        <button class="btn btn-secondary" data-a="restAdj" data-v="15">+15s</button></div>
        <button class="btn btn-primary" data-a="restSkip">Skip rest</button>
        ${alertBlock()}`;
    }
    return `<h2 class="sh-title">Start a rest timer</h2>
      <div class="sh-row">${[60, 90, 120, 180]
        .map((v) => `<button class="btn btn-secondary" data-a="restStart" data-v="${v}">${L.fmtClock(v)}</button>`)
        .join("")}</div>
      ${alertBlock()}`;
  },
  swap() {
    const ex = cur();
    const planned = ex.swappedFrom || ex.name;
    if (ex.sets.some((s) => s.done)) {
      return `<h2 class="sh-title">Swap exercise</h2>
        <p class="sh-sub">You've ticked sets on ${esc(ex.name)}. Untick them first if you want to swap it.</p>
        <button class="btn btn-secondary" data-a="closeSheet">OK</button>`;
    }
    return `<h2 class="sh-title">Swap ${esc(planned)}</h2>
      <input class="search" data-f="swapq" type="search" placeholder="Search every exercise" value="${esc(S.sheet.q || "")}" autocomplete="off" aria-label="Search every exercise">
      <div class="swapbody">${swapBody()}</div>`;
  },
  add() {
    return `<h2 class="sh-title">Add an exercise</h2>
      <input class="search" data-f="addq" type="search" placeholder="Search name, muscle or equipment" value="${esc(S.sheet.q || "")}" autocomplete="off" aria-label="Search exercises">
      <div class="swaplist addlist">${addList()}</div>`;
  },
  menu() {
    const a = S.active;
    return `<h2 class="sh-title">${esc(a.session_name)}</h2>
      <div class="sh-list">${a.exercises
        .map((e, i) => {
          const w = e.sets.filter((s) => s.type === "N");
          return `<button class="sh-item${i === a.idx ? " on" : ""}" data-a="go" data-i="${i}"><span>${esc(e.name)}</span>
            <span class="muted">${w.filter((s) => s.done).length}/${w.length}</span></button>`;
        })
        .join("")}</div>
      <button class="btn btn-primary" data-a="finish">Finish Workout</button>
      ${S.sheet.confirm
        ? `<p class="sh-sub">Discard this workout? Sets you've ticked will be deleted.</p>
           <div class="sh-row"><button class="btn btn-secondary" data-a="closeSheet">Keep going</button>
           <button class="btn btn-danger" data-a="discardYes">Discard</button></div>`
        : `<button class="btn btn-ghost danger" data-a="discard">Discard workout</button>`}`;
  },
};

function libItem(e, action, on = false) {
  const sub = [L.splitList(e.equipment).join(", "), L.splitList(e.primary_muscles).join(", ")].filter(Boolean).join(" · ");
  return `<button class="swapitem${on ? " on" : ""}" data-a="${action}" data-name="${esc(e.exercise)}">
    <span class="sthumb">${thumb(e, e.exercise)}</span>
    <span class="swaptext"><b>${esc(e.exercise)}</b><small>${esc(sub)}</small></span>${on ? icon("check", 20) : ""}</button>`;
}

// Anything typed that isn't a library name can still be used, logged under that name.
function customItem(q, action, found) {
  const name = L.customName(q);
  if (!name || found.some((e) => L.norm(e.exercise) === L.norm(name))) return "";
  return `<button class="swapitem custom" data-a="${action}" data-name="${esc(name)}">
    <span class="sthumb">${icon("plus", 22)}</span>
    <span class="swaptext"><b>Use “${esc(name)}”</b><small>Not in the library: logged under this name</small></span></button>`;
}

// Search results for a sheet's search box: library matches, then the typed name itself.
function searchItems(action, isOn = () => false) {
  const d = data();
  const q = S.sheet.q || "";
  const found = L.searchLibrary(d.exercises, q);
  const custom = customItem(q, action, found);
  if (!found.length && !custom) return `<p class="sh-p muted">Type a name to search. Your coach can add exercises in the Exercises tab.</p>`;
  return found.map((e) => libItem(e, action, isOn(e))).join("") + custom;
}

// The swap sheet under its search box: search results while typing, otherwise the coach's
// picks and same-movement exercises with the equipment filter.
function swapBody() {
  const d = data();
  const ex = cur();
  const planned = ex.swappedFrom || ex.name;
  const isOn = (e) => L.norm(e.exercise) === L.norm(ex.name);
  if (L.customName(S.sheet.q)) return `<div class="swaplist">${searchItems("swapTo", isOn)}</div>`;
  const missing = new Set(S.sheet.missing || []);
  const { picks, same } = L.swapCandidates(planned, d.exercises, missing);
  const gear = L.swapEquipment(planned, d.exercises);
  const item = (e) => libItem(e, "swapTo", isOn(e));
  const chips = gear.length
    ? `<p class="sh-sub">Not available today?</p><div class="eqchips">${gear
        .map((g) => `<button class="eqchip${missing.has(g) ? " on" : ""}" data-a="swapMissing" data-v="${esc(g)}" aria-pressed="${missing.has(g)}">${esc(g[0].toUpperCase() + g.slice(1))}</button>`)
        .join("")}</div>`
    : "";
  const back = ex.swappedFrom
    ? `<button class="swapitem back" data-a="swapTo" data-name="${esc(planned)}"><span class="sthumb">${thumb(libFor(d, planned), planned)}</span>
        <span class="swaptext"><b>Back to ${esc(planned)}</b><small>The planned exercise</small></span></button>`
    : "";
  const none = !picks.length && !same.length
    ? `<p class="sh-p muted">${missing.size ? "Nothing left without that equipment. Untick one, or search above." : "No suggestions for this one. Search above for any exercise."}</p>`
    : "";
  return `${chips}${back}
    ${picks.length ? `<h3 class="sh-h">Coach's picks</h3><div class="swaplist">${picks.map(item).join("")}</div>` : ""}
    ${same.length ? `<h3 class="sh-h">${picks.length ? "Also works" : "Same movement"}</h3><div class="swaplist">${same.map(item).join("")}</div>` : ""}${none}`;
}

function addList() {
  return searchItems("addTo");
}

function renderSheet() {
  if (!S.sheet) {
    $sheet.hidden = true;
    $sheet.innerHTML = "";
    document.body.classList.remove("sheet-open");
    return;
  }
  $sheet.innerHTML = `<div class="backdrop" data-a="closeSheet"></div>
    <div class="panel" role="dialog" aria-modal="true"><div class="grab"></div>${SHEETS[S.sheet.type]()}</div>`;
  $sheet.hidden = false;
  document.body.classList.add("sheet-open");
}

function openSheet(sheet) {
  S.sheet = sheet;
  renderSheet();
  const f = $sheet.querySelector("textarea");
  if (f) f.focus();
}

function closeSheet() {
  keepStale();
  S.sheet = null;
  renderSheet();
}

// Closing the forgotten-workout question without picking means carry on with it.
function keepStale() {
  if (S.sheet && S.sheet.type === "stale" && S.active) S.staleOk = S.active.instance_id;
}

// A workout left open for hours with nothing ticked: ask to save it at its last set (or discard).
function checkStale() {
  if (!S.active || S.sheet || S.staleOk === S.active.instance_id || !L.isStale(S.active, Date.now())) return false;
  S.view = "home";
  S.sheet = { type: "stale" };
  return true;
}

/* ---------- render ---------- */

function render() {
  const keep = {};
  $app.querySelectorAll("[data-keep]").forEach((el) => (keep[el.dataset.keep] = el.scrollLeft));
  if ((S.view === "workout" || S.view === "finish") && !S.active) S.view = "home";
  const d = S.boot ? data() : null;
  const html = {
    landing: viewLanding,
    loading: viewLoading,
    error: viewError,
    home: () => viewHome(d),
    workout: () => viewWorkout(d),
    finish: () => viewFinish(d),
    done: viewDone,
    history: () => viewHistory(d),
    progress: () => viewProgress(d),
    watch: () => viewWatch(d),
  }[S.view]();
  $app.innerHTML = html;
  $app.querySelectorAll("[data-keep]").forEach((el) => {
    if (keep[el.dataset.keep] != null) el.scrollLeft = keep[el.dataset.keep];
  });
  document.body.dataset.view = S.view;
  renderSheet();
  // Back on a quiet screen (say, home after a workout) with a new version waiting: take it now.
  if (updateReady && quietMoment()) setTimeout(applyUpdate, 0);
}

function scrollTop() {
  window.scrollTo(0, 0);
}

function centerTile() {
  const strip = $app.querySelector(".strip");
  const tile = strip && strip.querySelector(".tile.on");
  if (tile) strip.scrollLeft = tile.offsetLeft - (strip.clientWidth - tile.clientWidth) / 2;
}

let toastTimer;
function toast(msg, ms = 2400, action = null) {
  $toast.textContent = msg;
  $toast.classList.toggle("act", !!action);
  if (action) $toast.insertAdjacentHTML("beforeend", `<button data-a="${action.a}">${esc(action.label)}</button>`);
  $toast.classList.toggle("long", msg.length > 32);
  $toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove("show"), ms);
}

/* ---------- workout actions ---------- */

// kg and reps hold only what the client typed until the set is ticked; `prefilled` then lists
// the boxes that were filled from their pre-fill instead.
function newSet(type) {
  return { id: S.active.nextSetId++, type, kg: "", reps: "", rir: "", done: false, at: "", prefilled: [] };
}

function startWorkout(n) {
  const d = data();
  const g = d.groups.find((x) => x.session === n);
  if (!g) return;
  const now = new Date();
  S.active = {
    instance_id: L.newId(),
    session: g.session,
    session_name: g.name,
    date: L.localDate(now),
    started_at: now.toISOString(),
    idx: 0,
    rest: null,
    nextSetId: 1,
    exercises: [],
  };
  S.active.exercises = g.items.map((r) => {
    const target = targetFor(d, r.exercise, L.toTarget(r), g.name);
    const sets = [];
    for (let i = 0; i < target.warmup; i++) sets.push(newSet("W"));
    for (let i = 0; i < target.sets; i++) sets.push(newSet("N"));
    return { name: r.exercise, target, sets, note: "", showLast: false };
  });
  S.finishNote = "";
  saveActive();
  unlockAudio();
  S.view = "workout";
  render();
  scrollTop();
  wake();
}

const entryId = (exIdx, s) => `${S.active.instance_id}.${exIdx}.${s.id}`;

function setOps(exIdx) {
  const a = S.active;
  const ex = a.exercises[exIdx];
  const nums = numbering(ex);
  return ex.sets
    .map((s, i) => ({ s, no: nums[i] }))
    .filter(({ s }) => s.done)
    .map(({ s, no }) => ({
      type: "set",
      entry_id: entryId(exIdx, s),
      instance_id: a.instance_id,
      date: a.date,
      logged_at: s.at,
      session: a.session,
      session_name: a.session_name,
      exercise: ex.name,
      set_type: s.type,
      set_no: no,
      kg: s.kg,
      reps: s.reps,
      rir: s.rir,
      swapped_from: ex.swappedFrom || "",
    }));
}

let flushTimer;
function flushSoon() {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => api.flush(S.token), 1500);
}

function queueExercise(exIdx) {
  const ops = setOps(exIdx);
  if (ops.length) api.enqueue(S.token, ops);
  flushSoon();
}

let queueTimer;
function queueExerciseSoon(exIdx) {
  clearTimeout(queueTimer);
  queueTimer = setTimeout(() => queueExercise(exIdx), 800);
}

function removeSet(exIdx, si) {
  const ex = S.active.exercises[exIdx];
  const s = ex.sets[si];
  if (s.done) api.enqueue(S.token, { type: "delete_set", entry_id: entryId(exIdx, s) });
  ex.sets.splice(si, 1);
  queueExercise(exIdx); // renumbers the sets still ticked
  return s;
}

// Unticking takes a set off the Log, and boxes filled from their pre-fill follow the set above again.
function untickSet(exIdx, s) {
  s.done = false;
  for (const f of s.prefilled || []) s[f] = "";
  s.prefilled = [];
  api.enqueue(S.token, { type: "delete_set", entry_id: entryId(exIdx, s) });
}

// Keeps a copy of an exercise's sets so Undo can put them back (see A.undo).
function keepForUndo(exIdx) {
  S.undo = {
    instance_id: S.active.instance_id, x: exIdx,
    sets: JSON.parse(JSON.stringify(S.active.exercises[exIdx].sets)),
  };
  return S.undo;
}
const offerUndo = (msg) => toast(msg, 5000, { a: "undo", label: "Undo" });

// Deletes a set and offers Undo for a few seconds. A ticked set leaves the Sheet too,
// and Undo logs it again with the same entry_id.
function deleteWithUndo(exIdx, si) {
  keepForUndo(exIdx);
  removeSet(exIdx, si);
  saveActive();
  render();
  offerUndo("Set removed");
}

function startRest(sec) {
  if (!sec || sec <= 0) return;
  S.active.rest = { endsAt: Date.now() + sec * 1000, total: sec, fired: false };
}

// What a set would be logged with: what's typed, else what's pre-filled.
function valuesFor(ex, si, d) {
  const lib = libFor(d, ex.name);
  const bw = !!lib.bodyweight;
  const sg = suggestions(ex, L.lastPerformance(d.log, ex.name, S.active.instance_id), lib, d)[si];
  const s = ex.sets[si];
  return { kg: bw ? "" : s.kg !== "" ? s.kg : sg.kg, reps: s.reps !== "" ? s.reps : sg.reps, bw };
}

// Fill empty boxes from their pre-fill, noting which, so unticking lets them follow the set
// above again. Returns the box still missing, if any, and then changes nothing.
function commitSuggestion(ex, si, d) {
  const v = valuesFor(ex, si, d);
  if (!v.bw && v.kg === "") return "kg";
  if (v.reps === "") return "reps";
  const s = ex.sets[si];
  s.prefilled = ["kg", "reps"].filter((f) => s[f] === "" && v[f] !== "");
  for (const f of s.prefilled) s[f] = v[f];
  // The greyed RIR counts too, so ticking doesn't ask for it again.
  if (L.truthy(d.client.show_rir) && s.type === "N" && s.rir === "") {
    const r = L.rirPrefill(ex.target, numbering(ex)[si]);
    if (r !== "") {
      s.rir = r;
      s.prefilled.push("rir");
    }
  }
  return null;
}

// Before logging set si of exercise x: over 50 reps on something counted in reps asks first.
// `then` is the action to run again once they say the number is right.
function askReps(x, si, then) {
  const d = data();
  const ex = S.active.exercises[x];
  const { reps } = valuesFor(ex, si, d);
  if (!L.tooManyReps(reps, L.repsUnit(ex.name, libFor(d, ex.name), ex.target), ex.repsOk)) return false;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  $toast.classList.remove("show"); // an effort nudge would sit on the sheet's buttons
  openSheet({ type: "bigReps", x, si, reps, then });
  return true;
}

function focusCell(si, f) {
  const el = $app.querySelector(`input[data-si="${si}"][data-f="${f}"]`);
  if (el) {
    el.focus();
    el.classList.add("shake");
    setTimeout(() => el.classList.remove("shake"), 400);
  }
}

const A = {
  demo() {
    location.href = `${location.pathname}?u=demo`;
  },
  retry() {
    S.view = "loading";
    render();
    refresh();
  },
  resetDemo() {
    api.resetDemo();
    location.reload();
  },
  sync() {
    api.flush(S.token).then((ok) => toast(ok ? "All synced" : "Still offline. It'll retry by itself."));
  },
  history() {
    S.view = "history";
    render();
    scrollTop();
  },
  watch(el) {
    S.watch = el.dataset.id;
    S.view = "watch";
    render();
    scrollTop();
    refresh();
  },
  addEx() {
    openSheet({ type: "add", q: "" });
  },
  addTo(el) {
    const a = S.active;
    // Not in the plan: no target, so suggestions come from this exercise's own history.
    const target = L.toTarget({ sets: 3 });
    const sets = [newSet("N"), newSet("N"), newSet("N")];
    a.exercises.push({ name: el.dataset.name, target, sets, note: "", showLast: false, added: true });
    a.idx = a.exercises.length - 1;
    saveActive();
    S.sheet = null;
    render();
    scrollTop();
    centerTile();
    toast(`Added ${el.dataset.name}`);
  },
  home() {
    S.view = "home";
    S.done = null;
    render();
    scrollTop();
    if (Date.now() - S.fetchedAt > 60000) refresh();
  },
  progress() {
    S.view = "progress";
    render();
    scrollTop();
  },
  toggleWarm() {
    S.warm = !S.warm;
    render();
  },
  togglePlain() {
    api.LS.set(plainKey(), !plain());
    render();
    toast(plain() ? "Plain mode on: names and numbers only" : "Coach notes and tips back on");
  },
  toggleHist(el) {
    const id = el.dataset.id;
    if (S.open.has(id)) S.open.delete(id);
    else S.open.add(id);
    render();
  },
  pick() {
    openSheet({ type: "pick" });
  },
  pickSession(el) {
    S.pick = Number(el.dataset.n);
    closeSheet();
    render();
    scrollTop();
  },
  start(el) {
    startWorkout(Number(el.dataset.n));
  },
  resume() {
    S.view = "workout";
    render();
    scrollTop();
    centerTile();
    wake();
  },
  go(el) {
    S.active.idx = Number(el.dataset.i);
    saveActive();
    S.sheet = null;
    S.view = "workout";
    render();
    scrollTop();
    centerTile();
  },
  next() {
    if (S.active.idx < S.active.exercises.length - 1) S.active.idx += 1;
    saveActive();
    render();
    scrollTop();
    centerTile();
  },
  menu() {
    openSheet({ type: "menu" });
  },
  rest() {
    unlockAudio();
    const r = S.active.rest;
    if (r && restInfo().phase === "over") {
      r.seen = true;
      saveActive();
      tickTimers();
    }
    openSheet({ type: "rest" });
  },
  async notifyToggle() {
    unlockAudio();
    if (notifyOn()) {
      api.LS.set(NOTIFY_KEY, false);
    } else {
      let perm = Notification.permission;
      if (perm === "default") perm = await Notification.requestPermission().catch(() => "denied");
      api.LS.set(NOTIFY_KEY, perm === "granted");
      if (perm !== "granted") toast("Notifications are off for this site");
    }
    if (S.sheet && S.sheet.type === "rest") openSheet({ type: "rest" });
  },
  // From the rest sheet: plays the rest's-up chime now, so the volume can be set by it.
  testSound() {
    unlockAudio();
    beep();
  },
  restAdj(el) {
    const r = S.active.rest;
    if (!r) return;
    const delta = Number(el.dataset.v) * 1000;
    r.endsAt += delta;
    r.total = Math.max(1, r.total + delta / 1000);
    saveActive();
    tickTimers();
  },
  restSkip() {
    S.active.rest = null;
    saveActive();
    closeSheet();
    render();
  },
  restStart(el) {
    startRest(Number(el.dataset.v));
    saveActive();
    render();
    openSheet({ type: "rest" });
  },
  info() {
    openSheet({ type: "info" });
  },
  note() {
    openSheet({ type: "note" });
  },
  togglePain() {
    const ex = cur();
    ex.pain = !ex.pain;
    saveActive();
    renderSheet();
  },
  staleSave() {
    S.sheet = null;
    S.finishNote = "";
    A.finishSave();
  },
  staleKeep() {
    keepStale();
    S.sheet = null;
    S.view = "workout";
    render();
    centerTile();
    wake();
  },
  swap() {
    openSheet({ type: "swap", missing: [] });
  },
  swapMissing(el) {
    const v = el.dataset.v;
    const m = S.sheet.missing;
    const i = m.indexOf(v);
    if (i >= 0) m.splice(i, 1);
    else m.push(v);
    renderSheet();
  },
  // Swaps are for this workout only: the plan in the Sheet is untouched.
  swapTo(el) {
    const ex = cur();
    const name = el.dataset.name;
    if (ex.sets.some((s) => s.done)) return;
    const planned = ex.swappedFrom || ex.name;
    if (L.norm(name) !== L.norm(ex.name)) {
      if (L.norm(name) === L.norm(planned)) {
        ex.name = planned;
        ex.target = { ...ex.target, kg: ex.plannedKg ?? null };
        delete ex.swappedFrom;
        delete ex.plannedKg;
      } else {
        if (!ex.swappedFrom) {
          ex.swappedFrom = ex.name;
          ex.plannedKg = ex.target.kg;
        }
        ex.name = name;
        // The planned load was for the planned exercise; this one's comes from its own log.
        ex.target = targetFor(data(), name, { ...ex.target, kg: null }, S.active.session_name);
      }
      ex.sets.forEach((s) => Object.assign(s, { kg: "", reps: "", rir: "", prefilled: [] }));
      ex.showLast = false;
      saveActive();
      toast(ex.swappedFrom ? `Swapped to ${ex.name}` : `Back to ${ex.name}`);
    }
    S.sheet = null;
    render();
  },
  warmup() {
    const ex = cur();
    const at = ex.sets.filter((s) => s.type === "W").length;
    ex.sets.splice(at, 0, newSet("W"));
    queueExercise(S.active.idx);
    saveActive();
    render();
  },
  addset() {
    cur().sets.push(newSet("N"));
    saveActive();
    render();
  },
  toggleLast() {
    const ex = cur();
    ex.showLast = !ex.showLast;
    saveActive();
    render();
  },
  tick(el) {
    unlockAudio();
    const d = data();
    const si = Number(el.dataset.si);
    const ex = cur();
    const s = ex.sets[si];
    if (s.done) {
      untickSet(S.active.idx, s);
      queueExercise(S.active.idx);
      saveActive();
      render();
      return;
    }
    if (askReps(S.active.idx, si, "tick")) return;
    const missing = commitSuggestion(ex, si, d);
    if (missing) {
      saveActive();
      render();
      focusCell(si, missing);
      toast(missing === "kg" ? "Enter the weight first" : "Enter your reps first");
      return;
    }
    s.done = true;
    s.at = new Date().toISOString();
    queueExercise(S.active.idx);
    startRest(L.restFor(S.active.exercises, S.active.idx));
    saveActive();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    render();
    if (d.client.show_rir && s.type === "N" && s.rir === "") openSheet({ type: "rir", si });
  },
  // Ticks every set; when they're all ticked already, unticks them. Either way Undo follows.
  tickAll() {
    const d = data();
    const ex = cur();
    const x = S.active.idx;
    if (ex.sets.length && ex.sets.every((s) => s.done)) {
      keepForUndo(x);
      ex.sets.forEach((s) => untickSet(x, s));
      queueExercise(x);
      saveActive();
      render();
      offerUndo(`${plural(ex.sets.length, "set")} unticked`);
      return;
    }
    if (ex.sets.some((s, si) => !s.done && askReps(x, si, "tickAll"))) return;
    const before = JSON.parse(JSON.stringify(ex.sets));
    const restBefore = S.active.rest;
    for (let si = 0; si < ex.sets.length; si++) {
      const s = ex.sets[si];
      if (s.done) continue;
      const missing = commitSuggestion(ex, si, d);
      if (missing) {
        saveActive();
        render();
        focusCell(si, missing);
        toast("Fill in the empty boxes first");
        return;
      }
      s.done = true;
      s.at = new Date().toISOString();
    }
    queueExercise(x);
    startRest(L.restFor(S.active.exercises, x));
    saveActive();
    render();
    S.undo = { instance_id: S.active.instance_id, x, sets: before, restBefore, rest: S.active.rest };
    offerUndo("All sets ticked");
  },
  rir(el) {
    openSheet({ type: "rir", si: Number(el.dataset.si) });
  },
  setRir(el) {
    const ex = cur();
    const s = ex.sets[S.sheet.si];
    s.rir = el.dataset.v;
    s.prefilled = (s.prefilled || []).filter((f) => f !== "rir"); // chosen now, not pre-filled
    if (s.done) queueExercise(S.active.idx);
    saveActive();
    S.sheet = null;
    render();
    // The same line sits under the set count, but that can be scrolled out of view by now.
    if (s.done && s.type === "N" && s.rir !== "" && !plain()) {
      const d = data();
      const lib = libFor(d, ex.name);
      const last = L.lastPerformance(d.log, ex.name, S.active.instance_id);
      const sugg = suggestions(ex, last, lib, d);
      const next = ex.sets.map((x, i) => (x.type === "N" && !x.done ? sugg[i] : null)).find(Boolean);
      const n = L.rirNudge(ex.target, ex.sets, last, !!lib.bodyweight, next && next.adjusted ? next : null);
      if (n) toast(n.text, 4000);
    }
  },
  setmenu(el) {
    openSheet({ type: "setmenu", si: Number(el.dataset.si) });
  },
  // From the "151 reps?" sheet: keep the number (and don't ask about it again on this exercise),
  // then carry on with the tick it interrupted. el carries data-si for tick.
  repsOk(el) {
    const { x, reps, then } = S.sheet;
    const ex = S.active.exercises[x];
    ex.repsOk = [...(ex.repsOk || []), reps];
    S.sheet = null;
    saveActive();
    A[then](el);
  },
  repsFix() {
    const { x, si } = S.sheet;
    S.sheet = null;
    S.active.idx = x;
    S.view = "workout";
    saveActive();
    render();
    centerTile();
    focusCell(si, "reps");
  },
  toggleType() {
    const ex = cur();
    const si = S.sheet.si;
    const [s] = ex.sets.splice(si, 1);
    s.type = s.type === "W" ? "N" : "W";
    // Warm-ups sit at the top, working sets after them.
    const at = s.type === "W" ? ex.sets.filter((x) => x.type === "W").length : ex.sets.length;
    ex.sets.splice(at, 0, s);
    queueExercise(S.active.idx);
    saveActive();
    S.sheet = null;
    render();
  },
  deleteSet() {
    const si = S.sheet.si;
    S.sheet = null;
    deleteWithUndo(S.active.idx, si);
  },
  swipeDel(el) {
    deleteWithUndo(S.active.idx, Number(el.dataset.si));
  },
  // Puts an exercise's sets back as they were before the last delete or tick-all. Sets ticked
  // since come off the Log; sets ticked before go back on it with the same entry_id.
  undo() {
    const u = S.undo;
    S.undo = null;
    $toast.classList.remove("show", "act");
    if (!u || !S.active || S.active.instance_id !== u.instance_id) return;
    const ex = S.active.exercises[u.x];
    if (!ex) return;
    const wasDone = new Set(u.sets.filter((s) => s.done).map((s) => s.id));
    for (const s of ex.sets) {
      if (s.done && !wasDone.has(s.id)) api.enqueue(S.token, { type: "delete_set", entry_id: entryId(u.x, s) });
    }
    ex.sets = u.sets;
    if (u.rest && S.active.rest === u.rest) S.active.rest = u.restBefore || null;
    queueExercise(u.x);
    saveActive();
    render();
  },
  finish() {
    S.sheet = null;
    S.view = "finish";
    render();
    scrollTop();
  },
  // Ticks every working set left, using what's typed or suggested; sets with nothing to go on stay.
  logAll() {
    const d = data();
    const at = new Date().toISOString();
    let logged = 0;
    let blank = 0;
    if (S.active.exercises.some((ex, x) => ex.sets.some((s, si) => !s.done && s.type === "N" && askReps(x, si, "logAll")))) return;
    S.active.exercises.forEach((ex, i) => {
      let changed = false;
      ex.sets.forEach((s, si) => {
        if (s.done || s.type !== "N") return;
        if (commitSuggestion(ex, si, d)) {
          blank += 1;
          return;
        }
        Object.assign(s, { done: true, at });
        logged += 1;
        changed = true;
      });
      if (changed) queueExercise(i);
    });
    saveActive();
    render();
    toast(blank ? `Logged ${plural(logged, "set")}. ${plural(blank, "set")} had no numbers to use.` : `Logged ${plural(logged, "set")}`, 3500);
  },
  backToWorkout() {
    S.view = "workout";
    render();
    centerTile();
  },
  finishSave() {
    const a = S.active;
    a.exercises.forEach((_, i) => {
      const ops = setOps(i);
      if (ops.length) api.enqueue(S.token, ops);
    });
    const sum = summarize(a);
    const exNotes = a.exercises.map((e) => L.exerciseNoteLine(e.name, e.note, e.pain)).filter(Boolean);
    const finished = new Date(endOf(a));
    api.enqueue(S.token, {
      type: "finish",
      instance_id: a.instance_id,
      session: a.session,
      session_name: a.session_name,
      date: a.date,
      started_at: a.started_at,
      finished_at: finished.toISOString(),
      duration_min: sum.minutes,
      sets_done: sum.sets,
      note: [S.finishNote.trim(), ...exNotes].filter(Boolean).join("\n"),
    });
    S.done = { ...sum, session_name: a.session_name };
    S.active = null;
    api.LS.del(activeKey());
    S.finishNote = "";
    S.pick = null;
    sleep();
    S.view = "done";
    render();
    scrollTop();
    api.flush(S.token);
  },
  discard() {
    S.sheet.confirm = true;
    renderSheet();
  },
  discardYes() {
    const a = S.active;
    const dels = [];
    a.exercises.forEach((e, i) => e.sets.forEach((s) => s.done && dels.push({ type: "delete_set", entry_id: entryId(i, s) })));
    if (dels.length) api.enqueue(S.token, dels);
    S.active = null;
    api.LS.del(activeKey());
    S.sheet = null;
    sleep();
    S.view = "home";
    render();
    scrollTop();
    toast("Workout discarded");
    api.flush(S.token);
  },
  closeSheet() {
    keepStale();
    S.sheet = null;
    // Sheets can change the workout (a note, say), so redraw what's underneath.
    render();
  },
};

/* ---------- events ---------- */

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-a]");
  if (!el || !A[el.dataset.a]) return;
  e.preventDefault();
  A[el.dataset.a](el);
});

// Swipe a set row left to show its Delete button (tapping the set number does the same from a
// menu). Pointer events cover touch and mouse; `touch-action: pan-y` on the row leaves
// up-and-down to the page, so sideways drags come here.
const REVEAL = 88;
let sw = null; // the drag in progress
let swOpen = null; // the row whose Delete button is showing
let noClickUntil = 0; // a swipe, or a tap that only shuts a row, shouldn't also press what's under it

function shutSwipe() {
  if (swOpen) {
    swOpen.classList.remove("open");
    const row = swOpen.querySelector(".srow");
    if (row) row.style.transform = "";
    swOpen.querySelector(".swdel")?.setAttribute("aria-hidden", "true");
  }
  swOpen = null;
}

document.addEventListener("click", (e) => {
  if (Date.now() < noClickUntil) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);

document.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (sw && sw.state === "drag") {
    // A drag whose release never came: put that row back.
    sw.wrap.classList.remove("moving");
    sw.row.style.transform = sw.wrap.classList.contains("open") ? `translateX(${-REVEAL}px)` : "";
  }
  sw = null;
  if (swOpen && !swOpen.isConnected) swOpen = null;
  const wrap = e.target.closest && e.target.closest(".swipe");
  if (e.target.closest && e.target.closest(".swdel")) return; // pressing Delete
  const wasOpen = swOpen;
  if (wasOpen && wasOpen !== wrap) shutSwipe();
  if (!wrap) {
    if (wasOpen) noClickUntil = Date.now() + 400;
    return;
  }
  sw = {
    id: e.pointerId, wrap, row: wrap.querySelector(".srow"), x0: e.clientX, y0: e.clientY,
    base: wrap.classList.contains("open") ? -REVEAL : 0, x: 0, state: "wait", shut: !!wasOpen,
    t: e.timeStamp, lx: e.clientX, vx: 0,
  };
  sw.x = sw.base;
});

document.addEventListener("pointermove", (e) => {
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.x0;
  const dy = e.clientY - sw.y0;
  if (sw.state === "wait") {
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
    if (Math.abs(dy) >= Math.abs(dx)) {
      sw = null; // scrolling the page
      return;
    }
    sw.state = "drag";
    sw.wrap.classList.add("moving");
    if (document.activeElement && sw.wrap.contains(document.activeElement)) document.activeElement.blur();
  }
  const dt = e.timeStamp - sw.t;
  if (dt > 0) sw.vx = (e.clientX - sw.lx) / dt;
  sw.t = e.timeStamp;
  sw.lx = e.clientX;
  sw.x = L.swipeX(sw.base, dx, REVEAL);
  sw.row.style.transform = `translateX(${sw.x}px)`;
});

function endSwipe(e) {
  if (!sw || e.pointerId !== sw.id) return;
  const d = sw;
  sw = null;
  if (d.state !== "drag") {
    if (d.shut) {
      // A tap on an open row just shuts it.
      shutSwipe();
      noClickUntil = Date.now() + 400;
    }
    return;
  }
  noClickUntil = Date.now() + 400;
  d.wrap.classList.remove("moving");
  if (!d.wrap.isConnected) return;
  if (e.type !== "pointercancel" && L.swipeOpens(d.x, d.vx, REVEAL)) {
    d.wrap.classList.add("open");
    d.row.style.transform = `translateX(${-REVEAL}px)`;
    d.wrap.querySelector(".swdel").removeAttribute("aria-hidden");
    swOpen = d.wrap;
  } else {
    swOpen = d.wrap;
    shutSwipe();
  }
}
document.addEventListener("pointerup", endSwipe);
document.addEventListener("pointercancel", endSwipe);

function cleanKg(v) {
  let s = v.replace(",", ".").replace(/[^\d.]/g, "");
  const dot = s.indexOf(".");
  if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, "");
  return s.slice(0, 6);
}

document.addEventListener("input", (e) => {
  const el = e.target;
  const f = el.dataset && el.dataset.f;
  if (!f) return;
  if (f === "finishNote") {
    S.finishNote = el.value;
    return;
  }
  // Typing in a sheet's search box redraws only its results, so the keyboard stays up.
  if (f === "addq" || f === "swapq") {
    S.sheet.q = el.value;
    const list = $sheet.querySelector(f === "addq" ? ".addlist" : ".swapbody");
    if (list) list.innerHTML = f === "addq" ? addList() : swapBody();
    return;
  }
  if (!S.active) return;
  const ex = cur();
  if (f === "exnote") {
    ex.note = el.value;
    saveActiveSoon();
    return;
  }
  const s = ex.sets[Number(el.dataset.si)];
  if (!s) return;
  const clean = f === "kg" ? cleanKg(el.value) : el.value.replace(/\D/g, "").slice(0, 3);
  if (clean !== el.value) el.value = clean;
  s[f] = clean;
  // Typed now, not pre-filled. An emptied box goes back to its pre-fill when it's left.
  s.prefilled = (s.prefilled || []).filter((x) => x !== f);
  el.removeAttribute("data-pre");
  refreshPrefills();
  saveActiveSoon();
  if (s.done) queueExerciseSoon(S.active.idx);
});

// Sets below the one being typed in follow it straight away. Only their boxes change, so the
// keyboard stays up; a box with something typed in it is never touched.
function refreshPrefills() {
  if (S.view !== "workout" || !S.active) return;
  const d = data();
  const ex = cur();
  const sugg = suggestions(ex, L.lastPerformance(d.log, ex.name, S.active.instance_id), libFor(d, ex.name), d);
  $app.querySelectorAll("input.cell[data-si]").forEach((el) => {
    const si = Number(el.dataset.si);
    const s = ex.sets[si];
    const f = el.dataset.f;
    if (!s || s[f] !== "" || el === document.activeElement) return;
    el.placeholder = sugg[si][f];
    el.value = s.done ? "" : sugg[si][f];
    el.toggleAttribute("data-pre", isPre(s, sugg[si], f));
  });
}

// Tapping a box with a number in it selects the number, so typing replaces it. Phones can put
// the cursor back as the tap ends, so it's selected again then, unless typing has started.
let tapped = null;
function reselect() {
  const t = tapped;
  if (t && document.activeElement === t.el && t.el.value === t.v && Date.now() - t.at < 1000) t.el.setSelectionRange(0, t.v.length);
}
document.addEventListener("focusin", (e) => {
  const el = e.target;
  if (!el.matches || !el.matches("input.cell") || !el.value) return;
  tapped = { el, v: el.value, at: Date.now() };
  reselect();
  setTimeout(reselect, 0);
});
document.addEventListener("click", (e) => {
  if (tapped && e.target === tapped.el) reselect();
});
// And in case a phone drops the selection anyway: the first key in a pre-filled box replaces it.
document.addEventListener("beforeinput", (e) => {
  const el = e.target;
  if (!el.matches || !el.matches("input.cell[data-pre]") || e.inputType !== "insertText" || !e.data) return;
  e.preventDefault();
  el.value = e.data;
  el.dispatchEvent(new Event("input", { bubbles: true }));
});

document.addEventListener("focusout", (e) => {
  if (e.target.matches && e.target.matches("input.cell[data-si]")) setTimeout(refreshPrefills, 0);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.sheet) closeSheet();
});

// Thumbnails that fail to load fall back to the muscle figure under them.
document.addEventListener("error", (e) => {
  if (e.target && e.target.tagName === "IMG") e.target.remove();
}, true);

/* ---------- new versions ---------- */

// The service worker serves the app from its cache and fetches the newest files behind it,
// then says when they differ (sw.js). The page then reloads into them: straight away when
// nothing is in progress on screen, else the next time the app comes back to the front.
// Workouts, the rest timer and unsent sets are all saved on the phone, so a reload loses nothing.
let updateReady = false;
let checkedAt = 0;

function quietMoment() {
  const typing = document.activeElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
  return !S.sheet && !typing && !["workout", "finish", "done"].includes(S.view);
}

function applyUpdate() {
  if (!updateReady || document.visibilityState !== "visible") return false;
  // Never more than once a minute, in case a file keeps coming back different.
  if (Date.now() - Number(sessionStorage.getItem("wt.reloadedAt") || 0) < 60000) return false;
  sessionStorage.setItem("wt.reloadedAt", String(Date.now()));
  saveActive();
  location.reload();
  return true;
}

// A page left open for days asks for nothing, so it asks the service worker to look.
function checkForUpdate() {
  if (Date.now() - checkedAt < 10 * 60000 || !("serviceWorker" in navigator)) return;
  checkedAt = Date.now();
  const sw = navigator.serviceWorker.controller;
  if (sw) sw.postMessage({ type: "wt-check" });
  navigator.serviceWorker.getRegistration().then((r) => r && r.update()).catch(() => {});
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    saveActive();
    return;
  }
  if (applyUpdate()) return;
  checkForUpdate();
  if ((S.view === "workout" || S.view === "home") && checkStale()) {
    render();
    return;
  }
  wake();
  if (S.view === "home" && Date.now() - S.fetchedAt > 5 * 60000) refresh();
});

/* ---------- timers, sound, screen ---------- */

// Browsers only let a page make sound after a tap, and iPhones pause the sound engine whenever
// the app goes to the background. So every tap wakes it up again, ready for the next alert.
let actx = null;
function unlockAudio() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state !== "running") actx.resume().catch(() => {});
  } catch {
    actx = null;
  }
}
document.addEventListener("pointerdown", () => S.view === "workout" && unlockAudio(), true);

// The chime (sound.js) plays alongside music; an iPhone on silent mutes it.
function beep() {
  if (!actx) return;
  const play = () => chime(actx);
  if (actx.state !== "running") {
    actx.resume().then(play, () => {});
    return;
  }
  play();
}

function tickTimers() {
  const a = S.active;
  if (!a) return;
  const el = document.querySelector("[data-elapsed]");
  if (el) el.textContent = L.fmtElapsed(Date.now() - Date.parse(a.started_at));
  const now = Date.now();
  const r = L.restState(a.rest, now);
  document.querySelectorAll(".restbtn [data-rest]").forEach((x) => (x.textContent = restText(r)));
  document.querySelectorAll(".bigclock[data-rest]").forEach((x) => (x.textContent = L.fmtClock(r.remaining)));
  document.querySelectorAll("[data-restbar]").forEach((x) => (x.style.width = `${r.running ? (r.remaining / r.total) * 100 : 0}%`));
  const btn = document.querySelector(".restbtn");
  if (btn) {
    btn.classList.toggle("on", r.running);
    btn.classList.toggle("over", r.phase === "over");
    btn.setAttribute("aria-label", restLabel(r));
  }
  if (a.rest && !a.rest.fired && now >= a.rest.endsAt) {
    const hidden = document.visibilityState === "hidden";
    const due = L.restAlertDue(a.rest, now, hidden);
    a.rest.fired = true;
    saveActive();
    if (due) restAlert(hidden);
    else if (!hidden && r.phase === "over") toast(`Rest ended ${L.fmtClock(r.over)} ago`);
  }
}

function restAlert(hidden) {
  if (!hidden) {
    beep();
    flash();
    toast("Rest's up. Next set!");
  }
  if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 300]);
  if (hidden) notifyRest();
}

function flash() {
  const el = document.getElementById("flash");
  if (!el) return;
  el.classList.remove("go");
  void el.offsetWidth; // restart the animation
  el.classList.add("go");
}

/* ---------- notifications ---------- */

// A notification only helps where the page keeps running in the background (Android,
// computers). iPhones and iPads pause a web app as soon as it's out of sight, so the
// timer can't reach the notification in time there: don't offer it.
const NOTIFY_KEY = "wt.notify";
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const canNotify = () => "Notification" in window && "serviceWorker" in navigator && window.isSecureContext && !isIOS();
const notifyOn = () => canNotify() && Notification.permission === "granted" && !!api.LS.get(NOTIFY_KEY, false);

function notifyRest() {
  if (!notifyOn()) return;
  navigator.serviceWorker.ready
    .then((reg) => reg.showNotification("Rest's up", { body: "Time for your next set.", tag: "rest", renotify: true, icon: "icons/icon-192.png", data: { url: location.href } }))
    .catch(() => {});
}

// Under the rest timer: how the alert works, a button to hear the chime and set the volume by
// it, and (where it can work) the notification switch.
function alertBlock() {
  const test = `<button class="btn btn-ghost" data-a="testSound">${icon("play", 18)}<span>Play the sound</span></button>`;
  if (!canNotify()) return `<p class="sh-p small">You'll hear a chime when rest is up. Keep this screen open with your sound on.</p>${test}`;
  if (Notification.permission === "denied") {
    return `<p class="sh-p small">You'll hear a chime when rest is up. Notifications are blocked for this site in your browser settings.</p>${test}`;
  }
  const on = notifyOn();
  return `<button class="btn btn-secondary" data-a="notifyToggle" aria-pressed="${on}">${on ? "Notifications on: tap to turn off" : "Notify me when rest is up"}</button>
    <p class="sh-p small">You'll hear a chime when rest is up${on ? ", and get a notification if you switch apps" : ""}.</p>${test}`;
}
setInterval(tickTimers, 500);

let wakeLock = null;
async function wake() {
  try {
    if (S.view === "workout" && "wakeLock" in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => (wakeLock = null));
    }
  } catch {
    wakeLock = null;
  }
}
function sleep() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (!e.data || e.data.type !== "wt-updated") return;
    updateReady = true;
    if (quietMoment()) applyUpdate();
  });
}

init();
