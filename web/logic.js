// Pure helpers shared by the UI and the tests. Nothing in here touches the DOM.

export const DEFAULT_REST_SEC = 90;

export const LOG_FIELDS = [
  "entry_id", "instance_id", "date", "logged_at", "session", "session_name",
  "exercise", "set_type", "set_no", "kg", "reps", "rir", "swapped_from",
];
export const SESSION_FIELDS = [
  "instance_id", "session", "session_name", "date", "started_at",
  "finished_at", "duration_min", "sets_done", "note",
];

export const norm = (s) => String(s ?? "").trim().toLowerCase();

export function numOrNull(v) {
  if (v === "" || v == null) return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function clampInt(v, lo, hi, dflt) {
  const n = numOrNull(v);
  if (n == null) return dflt;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

export function truthy(v) {
  if (typeof v === "boolean") return v;
  return ["true", "yes", "y", "1", "x", "✓"].includes(norm(v));
}

export function newId() {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${Date.now().toString(36)}${rand}`;
}

/* ---------- program ---------- */

// "8-10", "8–10", "8 to 10", "12" → {lo, hi}. Anything else ("30s", "AMRAP") keeps its text.
export function parseReps(text) {
  const t = String(text ?? "").trim();
  const m = t.match(/^(\d+)\s*(?:(?:-|–|—|to)\s*(\d+))?\s*$/i);
  if (!m) return { lo: null, hi: null, text: t };
  const lo = Number(m[1]);
  const hi = m[2] ? Number(m[2]) : lo;
  return { lo: Math.min(lo, hi), hi: Math.max(lo, hi), text: t };
}

export function repsLabel(r) {
  if (r.lo == null) return r.text;
  return r.lo === r.hi ? String(r.lo) : `${r.lo}–${r.hi}`;
}

export function toTarget(row) {
  return {
    sets: clampInt(row.sets, 1, 20, 3),
    reps: parseReps(row.reps),
    kg: numOrNull(row.target_kg),
    rir: String(row.target_rir ?? "").trim(),
    rest: clampInt(row.rest_sec, 0, 900, DEFAULT_REST_SEC),
    warmup: clampInt(row.warmup_sets, 0, 5, 0),
    note: String(row.note ?? "").trim(),
    // The coach's kg wins over the log when lock_kg is ticked (needs a target_kg).
    lock: truthy(row.lock_kg) && numOrNull(row.target_kg) != null,
  };
}

// Program rows → sessions in order, each with its exercises in order.
export function groupProgram(rows) {
  const by = new Map();
  (rows || []).forEach((r, i) => {
    const n = numOrNull(r.session);
    if (n == null || !String(r.exercise ?? "").trim()) return;
    if (!by.has(n)) by.set(n, { session: n, name: "", items: [] });
    const g = by.get(n);
    if (!g.name && String(r.session_name ?? "").trim()) g.name = String(r.session_name).trim();
    g.items.push({ ...r, exercise: String(r.exercise).trim(), _i: i });
  });
  const out = [...by.values()].sort((a, b) => a.session - b.session);
  for (const g of out) {
    const ord = (x) => numOrNull(x.order) ?? 1000 + x._i;
    g.items.sort((a, b) => ord(a) - ord(b) || a._i - b._i);
    if (!g.name) g.name = `Session ${g.session}`;
  }
  return out;
}

export function finishedNumbers(sessions) {
  const done = new Set();
  for (const s of sessions || []) if (s.finished_at) done.add(Number(s.session));
  return done;
}

// Sessions run in order, not by weekday: a missed day doesn't skip anything.
export function nextSession(groups, sessions) {
  const done = finishedNumbers(sessions);
  return groups.find((g) => !done.has(g.session)) || null;
}

/* ---------- supersets ---------- */

// rest_sec 0 means "go straight to the next exercise": the two (or more) form a superset and
// the rest comes after the last one. Exercises added during the workout never join one.
export function supersetOf(exercises, i) {
  const joins = (j) => j >= 0 && j < exercises.length - 1 && exercises[j].target.rest === 0 && !exercises[j].added && !exercises[j + 1].added;
  if (!exercises[i] || exercises[i].added) return null;
  let from = i;
  while (joins(from - 1)) from -= 1;
  let to = i;
  while (joins(to)) to += 1;
  return to > from ? { from, to } : null;
}

// The rest timer after a set. A superset's first exercise uses the group's rest, so the timer
// still runs when the pair is done as straight sets.
export function restFor(exercises, i) {
  const g = supersetOf(exercises, i);
  const own = exercises[i] ? exercises[i].target.rest : 0;
  if (own > 0) return own;
  const last = g ? exercises[g.to].target.rest : 0;
  return last > 0 ? last : DEFAULT_REST_SEC;
}

/* ---------- live view ---------- */

// Workouts with sets logged but not finished, newest first: what a coach opening the same link
// on another phone can watch. Only ones with a set in the last `maxAgeMs`.
export function liveWorkouts(db, now = Date.now(), maxAgeMs = 4 * 3600 * 1000, exclude = null) {
  const finished = new Set((db.sessions || []).filter((x) => x.finished_at).map((x) => x.instance_id));
  const by = new Map();
  for (const r of db.log || []) {
    if (!r.instance_id || finished.has(r.instance_id) || r.instance_id === exclude) continue;
    const at = String(r.logged_at || "");
    let g = by.get(r.instance_id);
    if (!g) {
      g = { instance_id: r.instance_id, session: numOrNull(r.session), session_name: r.session_name || "", first: at, last: at, sets: 0 };
      by.set(r.instance_id, g);
    }
    if (at > g.last) g.last = at;
    if (at && (!g.first || at < g.first)) g.first = at;
    if (r.set_type !== "W") g.sets += 1;
  }
  return [...by.values()].filter((g) => now - Date.parse(g.last) <= maxAgeMs).sort((a, b) => b.last.localeCompare(a.last));
}

// The workout this phone still has open, already finished in the Sheet: the coach closed it
// there, or another phone finished it. Either way this phone should let it go.
export function closedElsewhere(active, sessions) {
  if (!active || !active.instance_id) return false;
  return (sessions || []).some((x) => x.instance_id === active.instance_id && String(x.finished_at ?? "").trim() !== "");
}

// One workout's logged sets laid over its planned exercises (group may be null), in the order
// the client sees them. entry_id is instance.slot.set and slot is the exercise's place in the
// workout, so swapped and added exercises land where they are on the client's phone.
export function liveWorkout(group, rows) {
  const items = (group ? group.items : []).map((r) => ({ name: r.exercise, target: toTarget(r), swappedFrom: "", added: false, sets: [] }));
  let latest = null;
  for (const r of rows) {
    const slot = Number(String(r.entry_id || "").split(".")[1]);
    let it = Number.isInteger(slot) && slot >= 0 ? items[slot] : items.find((x) => norm(x.name) === norm(r.exercise));
    if (!it) {
      it = { name: r.exercise, target: null, swappedFrom: "", added: true, sets: [] };
      if (Number.isInteger(slot) && slot >= 0) items[slot] = it;
      else items.push(it);
    }
    it.name = r.exercise;
    it.swappedFrom = r.swapped_from || "";
    it.sets.push(r);
    if (!latest || String(r.logged_at || "") >= String(latest.r.logged_at || "")) latest = { r, it };
  }
  const exercises = items.filter(Boolean);
  for (const e of exercises) {
    e.sets.sort((a, b) => (a.set_type === b.set_type ? Number(a.set_no) - Number(b.set_no) : a.set_type === "W" ? -1 : 1));
  }
  return { exercises, current: latest ? exercises.indexOf(latest.it) : -1 };
}

export function agoText(ms) {
  const min = Math.floor(Math.max(0, ms) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  return `${Math.floor(min / 60)} h ${min % 60} min ago`;
}

/* ---------- history ---------- */

// Every past performance of one exercise, newest first, warm-ups left out.
export function performances(log, exercise, excludeInstance) {
  const key = norm(exercise);
  const groups = new Map();
  for (const r of log || []) {
    if (norm(r.exercise) !== key || r.set_type === "W") continue;
    if (excludeInstance && r.instance_id === excludeInstance) continue;
    let g = groups.get(r.instance_id);
    if (!g) groups.set(r.instance_id, (g = { instance_id: r.instance_id, date: r.date || "", at: "", sets: [] }));
    g.sets.push(r);
    if (String(r.logged_at || "") > g.at) g.at = String(r.logged_at || "");
  }
  const list = [...groups.values()];
  list.forEach((g) => g.sets.sort((a, b) => Number(a.set_no) - Number(b.set_no)));
  list.sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : b.at > a.at ? 1 : b.at < a.at ? -1 : 0));
  return list;
}

export const lastPerformance = (log, exercise, excludeInstance) =>
  performances(log, exercise, excludeInstance)[0] || null;

// What goes in a set's empty boxes: the coach's load when given, else last time's.
export function suggest(target, last, idx, bodyweight) {
  const prev = last && last.sets.length ? last.sets[Math.min(idx, last.sets.length - 1)] : null;
  const prevKg = prev ? numOrNull(prev.kg) : null;
  let kg = null;
  if (!bodyweight) kg = target.kg ?? prevKg;
  let reps = null;
  if (prev && (bodyweight || target.kg == null || target.kg === prevKg)) reps = numOrNull(prev.reps);
  if (reps == null) reps = target.reps.lo;
  // A new phase can move the range (10-12 → 8-10): never suggest reps outside it.
  else if (target.reps.lo != null) reps = Math.min(target.reps.hi, Math.max(target.reps.lo, reps));
  return { kg: kg == null ? "" : fmtNum(kg), reps: reps == null ? "" : String(reps) };
}

// The numbers already in each set's boxes before anything is typed. sets: [{ type, kg, reps,
// done, rir }], kg and reps as typed ("" when not). The first working set comes from suggest();
// each one after it copies the working set before it: what was typed there, else what was
// pre-filled there. Once a working set is ticked, the next one comes from adjustNext() when
// that set was a struggle or clearly easy (marked adjusted: -1 lighter or fewer reps, 1 heavier).
// Warm-ups ramp towards the first working set's suggestion and don't feed the rest.
// opts: { step, name, useRir } for adjustNext.
export function prefills(target, sets, last, bodyweight, minKg = 0, opts = null) {
  const first = suggest(target, last, 0, bodyweight);
  const warmups = sets.filter((s) => s.type === "W").length;
  let w = 0;
  let n = 0;
  let prev = null;
  let prevSet = null;
  return sets.map((s) => {
    if (s.type === "W") return suggestWarmup(first, bodyweight, w++, warmups, minKg);
    n += 1;
    let pre = prev || first;
    if (opts && prevSet && prevSet.done) {
      const adj = adjustNext(target, prevSet, n, { ...opts, bodyweight });
      if (adj) pre = adj;
    }
    prev = { kg: fmtNum(s.kg !== "" ? s.kg : pre.kg), reps: fmtNum(s.reps !== "" ? s.reps : pre.reps) };
    prevSet = s;
    return pre;
  });
}

// The next working set after a ticked one (done: { kg, reps, rir } as logged), when it should
// change: n is the next set's number. Reps under the range, or 2 or more reps fewer in reserve
// than that set's RIR target, is a struggle; reps in the range with any more to spare than planned is easy.
//   With RIR: reps the same weight is worth at the next set's RIR are reps + RIR - target RIR.
//   If that's still in the range, keep the weight and aim for those reps. Under it, drop the
//   weight to what gives the bottom of the range (Epley, as for next time), at least one step
//   and at most a fifth. Over the top of the range, one step up, with the reps it's worth.
//   Without RIR: under the range is one step down at the bottom of the range; 2 or more over
//   the top is one step up.
// Bodyweight work moves reps only, assisted work (where less kg is harder) and timed or
// distance sets aren't touched, and added load (weighted pull-ups) moves in steps.
// Returns { kg, reps, adjusted } as box text, or null to copy the set before as usual.
export function adjustNext(target, done, n, opts = {}) {
  const { step = 2.5, name = "", useRir = true, bodyweight = false, unit = "reps" } = opts;
  const lo = target.reps.lo;
  const hi = target.reps.hi;
  const reps = numOrNull(done.reps);
  if (unit !== "reps" || lo == null || reps == null || reps <= 0) return null;
  const kg = numOrNull(done.kg);
  const noLoad = bodyweight || kg == null || kg <= 0;
  const goal = rirRange(rirFor(target, n));
  const was = rirRange(rirFor(target, n - 1)) || goal;
  const rir = useRir && goal ? numOrNull(done.rir) : null;
  const out = (k, r, dir) => ({ kg: noLoad ? "" : fmtNum(Math.max(0, Math.round(k * 100) / 100)), reps: String(Math.max(1, r)), adjusted: dir });

  if (rir == null) {
    if (reps < lo) return noLoad ? out(0, reps, -1) : assisted(name) ? null : out(kg - step, lo, -1);
    if (reps >= hi + 2 && !noLoad && !assisted(name)) return out(kg + step, lo, 1);
    return null;
  }

  const g = (goal.lo + goal.hi) / 2;
  const r5 = Math.min(rir, 5);
  const able = Math.floor(reps + r5 - g);
  const struggle = reps < lo || rir <= was.lo - 2;
  const easy = reps >= lo && rir >= was.hi + 1;
  if (!struggle && !easy) return null;
  if (noLoad || assisted(name)) {
    const r = Math.min(hi + 2, Math.max(1, able));
    return r === reps ? null : out(noLoad ? 0 : kg, r, r < reps ? -1 : 1);
  }
  if (easy) {
    // More reps at the same weight while they fit the range, else the next weight up.
    if (able <= hi) return able > reps ? out(kg, able, 1) : null;
    if (addedLoad(name)) return out(kg + step, lo, 1);
    const worth = kg * effort(reps, r5);
    const r = Math.floor(30 * (worth / (kg + step) - 1) - g);
    return out(kg + step, Math.min(hi, Math.max(lo, r)), 1);
  }
  // A struggle: fewer reps at the same weight while that still reaches the range.
  if (able >= lo) return out(kg, Math.min(hi, able), -1);
  if (addedLoad(name)) return out(Math.max(0, kg - step), lo, -1);
  const worth = kg * effort(reps, r5);
  let k = Math.floor((worth / effort(lo, g) - kg) / step);
  k = Math.min(k, -1);
  k = Math.max(k, -Math.max(1, Math.floor((kg * 0.2) / step)));
  return out(kg + k * step, lo, -1);
}

// What a set's reps count. The Sheet writes all three as plain numbers ("30", "30-40"), so it's
// read from the exercise: a unit in the reps text, then carries, then holds and stretches by name.
export function repsUnit(name, lib = {}, target = null) {
  const text = norm(target && target.reps ? target.reps.text : "");
  if (/\d\s*(s|secs?|seconds?|mins?|minutes?)$/.test(text)) return "sec";
  if (/\d\s*(m|metres?|meters?)$/.test(text)) return "m";
  const n = norm(name);
  if (norm(lib.pattern) === "carry" || /\b(carry|walk)\b/.test(n)) return "m";
  if (/\b(plank|hold|hang|stretch|wall sit)\b/.test(n)) return "sec";
  return "reps";
}

// Over 50 reps in one set is usually a slip of the thumb (151 for 15). Seconds and metres
// aren't checked, nor a number the client has already said is right (`confirmed`).
export const MAX_REPS = 50;
export function tooManyReps(reps, unit, confirmed = []) {
  const n = numOrNull(reps);
  return unit === "reps" && n != null && n > MAX_REPS && !confirmed.some((c) => numOrNull(c) === n);
}

// Warm-ups climb towards the first working set: light and longer first, heavier and
// shorter last. [share of the working load, reps] for 1, 2, 3 and 4+ warm-up sets.
const RAMPS = [
  [[0.5, 10]],
  [[0.5, 10], [0.75, 4]],
  [[0.4, 10], [0.6, 5], [0.8, 3]],
  [[0.4, 10], [0.55, 6], [0.7, 4], [0.85, 2]],
];

// Warm-up `idx` of `count`, rounded to 2.5 kg and never under `minKg` (the empty bar).
export function suggestWarmup(working, bodyweight, idx = 0, count = 1, minKg = 0) {
  if (bodyweight) return { kg: "", reps: "5" };
  const ramp = RAMPS[Math.min(Math.max(count, 1), RAMPS.length) - 1];
  const [share, reps] = ramp[Math.min(Math.max(idx, 0), ramp.length - 1)];
  const kg = numOrNull(working.kg);
  return { kg: kg == null ? "" : fmtNum(Math.max(minKg, Math.round((kg * share) / 2.5) * 2.5)), reps: String(reps) };
}

/* ---------- effort nudges ---------- */

// The coach's RIR: "2" → {lo: 2, hi: 2}, "1-2" → {lo: 1, hi: 2}, anything else → null.
export function rirRange(v) {
  const m = String(v ?? "").match(/^\s*(\d+)\s*(?:(?:-|–|to)\s*(\d+))?\s*$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] == null ? a : Number(m[2]);
  return { lo: Math.min(a, b), hi: Math.max(a, b) };
}

// The coach's RIR for working set n (from 1). "1, 2, 3, 3" gives each set its own: a top
// set, then back-offs. The last one carries on for any extra sets.
export function rirFor(target, n) {
  const list = String(target.rir ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return list.length ? list[Math.min(Math.max(n, 1), list.length) - 1] : "";
}

const perSetRir = (target) => String(target.rir ?? "").includes(",");

// The RIR a working set is logged with when it's ticked without one: the coach's target for
// set n, the low end of a range ("1-2" logs 1), so a guess never makes the load climb. "" when
// there's no single number to log, and then the app asks.
export function rirPrefill(target, n) {
  const r = rirRange(rirFor(target, n));
  return r ? String(Math.min(r.lo, 5)) : "";
}

// Colour for an RIR in the set table: 0-1 red, 2-3 yellow, 4 and 5+ green.
export function rirTone(v) {
  const r = numOrNull(v);
  if (r == null || r < 0) return "";
  return r <= 1 ? "hard" : r <= 3 ? "mid" : "easy";
}

const rirText = (r) => (r >= 5 ? "5+" : String(r));

// One line under the set count that steers effort towards the coach's RIR: from the
// set ticked most recently today, or before any, from last time. The coach's own
// load is never second-guessed, so with a target kg the nudge is about reps.
// next: the next set's pre-fill when adjustNext moved it; the line then says what it is now.
export function rirNudge(target, sets, last, bodyweight, next = null) {
  const goalOf = (n) => rirRange(rirFor(target, n));
  const label = (t) => (t.lo === t.hi ? String(t.hi) : `${t.lo}-${t.hi}`);
  // With a target per set, the next set has its own plan (a back-off, say): talk about next time.
  const perSet = perSetRir(target);
  const more = bodyweight || target.kg != null ? "add 1–2 reps" : "add a little weight or 1–2 reps";
  let n = 0;
  const rated = [];
  for (const s of sets) {
    if (s.type !== "N") continue;
    n += 1;
    if (s.done && numOrNull(s.rir) != null) rated.push({ s, n });
  }
  if (rated.length) {
    const { s, n: k } = rated.reduce((a, b) => (String(b.s.at || "") >= String(a.s.at || "") ? b : a));
    const t = goalOf(k);
    if (!t) return null;
    const r = numOrNull(s.rir);
    if (next && next.adjusted && sets.some((x) => x.type === "N" && !x.done)) return adjustNote(next, bodyweight);
    const soon = sets.some((x) => x.type === "N" && !x.done) && !perSet;
    const was = `Last set: RIR ${rirText(r)}`;
    if (r >= t.hi + 2) {
      return { tone: "up", text: `${was}, target ${label(t)}. ${soon ? `Next set, ${more}.` : `Next time, ${more}.`}` };
    }
    if (r === t.hi + 1) {
      return { tone: "up", text: `${was}. ${soon ? "One more rep next set" : "One more rep next time"} gets you to ${label(t)}.` };
    }
    if (r < t.lo) return { tone: "hold", text: `${was}, harder than planned. Keep this weight.` };
    return { tone: "good", text: `${was}. Right on target.` };
  }
  if (target.kg != null) return null;
  const before = (last?.sets || [])
    .map((s, i) => ({ r: numOrNull(s.rir), t: goalOf(numOrNull(s.set_no) ?? i + 1) }))
    .filter((x) => x.r != null && x.t);
  if (before.length && before.every((x) => x.r >= x.t.hi + 2)) {
    const today = bodyweight ? "add reps today" : "go heavier today";
    if (perSet) return { tone: "up", text: `Last time every set had 2 or more reps to spare. Go ${bodyweight ? "for more reps" : "heavier"} today.` };
    const easiest = Math.min(...before.map((x) => x.r));
    return {
      tone: "up",
      text: `Last time every set was RIR ${rirText(easiest)}${easiest >= 5 ? "" : " or more"}. Target ${label(before[0].t)}: ${today}.`,
    };
  }
  return null;
}

// The line under the set count when the next set moved after the last one (adjustNext).
export function adjustNote(next, bodyweight) {
  const what = setText({ kg: next.kg, reps: next.reps }, bodyweight);
  return next.adjusted < 0
    ? { tone: "hold", text: `That set was hard. Next set: ${what}.` }
    : { tone: "up", text: `That set was easy. Next set: ${what}.` };
}

/* ---------- progression ---------- */

// The next working weight comes from what was logged last time, not only the plan. With RIR
// rated on every set, each set says how many reps the weight was really worth (reps + RIR,
// Epley); the next load gives today's target reps at today's target RIR. Without RIR it's
// double progression: every set at the top of the range adds a step, most sets under the
// bottom takes one off. Either way, a set under the bottom of the range never adds weight,
// a deload is 90% of the last normal week, and sessions that were deloads don't count as
// "last time". With no logged load yet, the coach's target_kg stands.

export const isDeload = (sessionName) => /\bdeload\b/i.test(String(sessionName || ""));

// Added load (weighted pull-ups) and assistance (assisted dips) don't scale like a lift.
const addedLoad = (name) => /\bweighted\b/i.test(String(name || ""));
const assisted = (name) => /\bassist(ed)?\b/i.test(String(name || ""));

// Repetitions a load is worth at failure, as the Epley factor: 1 + reps / 30.
const effort = (reps, rir) => 1 + (reps + rir) / 30;

const mid = (r) => (r && r.lo != null ? (r.lo + r.hi) / 2 : null);

// The smallest gap between the distinct loads in a list (half a kg or more), or null.
function smallestGap(loads) {
  const ks = [...new Set((loads || []).map(numOrNull).filter((k) => k != null && k > 0))].sort((a, b) => a - b);
  let gap = null;
  for (let i = 1; i < ks.length; i++) {
    const g = Math.round((ks[i] - ks[i - 1]) * 100) / 100;
    if (g >= 0.5 && (gap == null || g < gap)) gap = g;
  }
  return gap;
}

// "machine" or "cable" for weight-stack exercises (a gym's stacks of one kind jump alike), else null.
function stackKind(lib = {}) {
  const eq = splitList(lib.equipment).map(norm);
  if (eq.some((q) => /\b(barbell|smith|ez)/.test(q))) return null;
  return ["machine", "cable"].find((k) => eq.includes(k)) || null;
}

// The smallest jump on this exercise.
//   1. The coach's step_kg for it in the Exercises tab.
//   2. Barbells move in 2.5.
//   3. The smallest gap between loads this client has logged on it (racks and stacks differ by gym).
//   4. A machine or cable logged at one weight so far: the smallest jump this client has logged on
//      another of the same kind (others: those exercises' loads, from stackLoads).
//   5. A default for the equipment.
export function loadStep(lib = {}, loads = [], others = []) {
  const set = numOrNull(lib.step_kg);
  if (set != null && set > 0) return set;
  const eq = splitList(lib.equipment).map(norm).join(" ");
  if (/\b(barbell|smith|ez)/.test(eq)) return 2.5;
  const gap = smallestGap(loads);
  if (gap != null) return gap;
  if (stackKind(lib)) {
    const gaps = (others || []).map(smallestGap).filter((g) => g != null);
    if (gaps.length) return Math.min(...gaps);
  }
  if (/kettlebell/.test(eq)) return 4;
  const top = Math.max(0, ...(loads || []).map(numOrNull).filter((k) => k != null));
  if (/dumbbell/.test(eq)) return top < 10 ? 1 : 2;
  return 2.5;
}

// The working loads this client has logged on each of their other exercises on the same kind of
// stack as this one (see loadStep), one list per exercise. library: norm(name) → entry.
export function stackLoads(log, name, lib, library = {}) {
  const kind = stackKind(lib);
  if (!kind) return [];
  const by = new Map();
  for (const r of log || []) {
    const k = norm(r.exercise);
    if (r.set_type === "W" || k === norm(name)) continue;
    const other = library[k];
    if (!other || stackKind(other) !== kind) continue;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r.kg);
  }
  return [...by.values()];
}

// An exercise's step for this client, from its library entry and their log. d: { log, exercises }.
export function stepFor(name, lib, d) {
  const loads = (d.log || []).filter((r) => norm(r.exercise) === norm(name) && r.set_type !== "W").map((r) => r.kg);
  return loadStep(lib, loads, stackLoads(d.log, name, lib, d.exercises));
}

// The next working kg, or null to leave the plan alone.
//   target:     today's target (toTarget)
//   last:       last time's working sets [{ kg, reps, rir }], set order
//   lastTarget: the target those sets were done against (falls back to today's)
//   opts:       { name, step, deload, useRir, hold } (hold: no increase, after a pain note)
export function progressKg(target, last, lastTarget, opts = {}) {
  const { name = "", step = 2.5, deload = false, useRir = true, hold = false } = opts;
  if (assisted(name)) return null;
  const sets = (last || []).map((s) => ({ kg: numOrNull(s.kg), reps: numOrNull(s.reps), rir: numOrNull(s.rir) }))
    .filter((s) => s.kg != null && s.reps != null && s.reps > 0);
  if (!sets.length) return null;
  const W = Math.max(...sets.map((s) => s.kg));
  // Lighter sets (a ramp, a drop) were done short of the limit: judge the work at the top weight.
  const top = sets.filter((s) => s.kg === W);
  const at = (raw) => Math.max(0, Math.round((W + raw * step) * 100) / 100);
  const steps = (kg) => (kg - W) / step;

  if (deload) return at(Math.round(steps(W * 0.9)));

  const was = lastTarget && lastTarget.reps && lastTarget.reps.lo != null ? lastTarget : target;
  const lo = was.reps.lo;
  const hi = was.reps.hi;
  if (lo == null) return W; // timed or AMRAP sets: keep the load
  const short = top.some((s) => s.reps < lo);
  const allTop = top.every((s) => s.reps >= hi);
  const nowMid = mid(target.reps) ?? mid(was.reps);
  const goal = rirRange(rirFor(target, 1));
  const rated = useRir && !addedLoad(name) && goal && top.every((s) => s.rir != null);

  let k;
  if (rated) {
    // What each set at the top weight was worth; the middle one, so one odd set doesn't swing it.
    const worth = top.map((s) => W * effort(s.reps, Math.min(s.rir, 5))).sort((a, b) => a - b);
    const m = worth.length % 2 ? worth[(worth.length - 1) / 2] : (worth[worth.length / 2 - 1] + worth[worth.length / 2]) / 2;
    k = Math.round(steps(m / effort(nowMid, (goal.lo + goal.hi) / 2)));
    k = Math.min(k, 2);
  } else {
    // A new rep range (8-10 → 6-8) moves the load the way Epley says; then the usual double progression.
    const shift = addedLoad(name) ? 0 : Math.round(steps((W * effort(mid(was.reps), 2)) / effort(nowMid, 2)));
    const most = top.filter((s) => s.reps < lo).length * 2 > top.length;
    k = shift + (allTop ? 1 : most ? -1 : 0);
  }
  if (short || hold) k = Math.min(k, 0);
  return at(k);
}

// Today's target with its kg set from the log (see progressKg). d: { log, groups }; lib: the
// exercise's library entry; sessionName: today's session; useRir: the client rates RIR.
export function progressTarget(target, name, lib, d, sessionName, useRir = true, excludeInstance = null) {
  if (target.lock) return { ...target, held: "coach" };
  if (lib && truthy(lib.bodyweight)) return target;
  const perfs = performances(d.log, name, excludeInstance)
    .filter((p) => !isDeload(p.sets[0] && p.sets[0].session_name));
  const last = perfs[0];
  if (!last) return target;
  const session = (d.sessions || []).find((x) => x.instance_id === last.instance_id);
  const pain = !!session && painNoted(session.note, name);
  const sessionNo = numOrNull(last.sets[0].session);
  const g = (d.groups || []).find((x) => x.session === sessionNo);
  const row = g && g.items.find((r) => norm(r.exercise) === norm(name) || norm(r.exercise) === norm(last.sets[0].swapped_from));
  const lastTarget = row ? toTarget(row) : null;
  const kg = progressKg(target, last.sets, lastTarget, {
    name,
    step: stepFor(name, lib || {}, d),
    deload: isDeload(sessionName),
    useRir,
    hold: pain,
  });
  if (kg == null) return target;
  return pain ? { ...target, kg, held: "pain" } : { ...target, kg };
}

/* ---------- pain notes ---------- */

// A client can mark an exercise as painful in its Note. It reaches the Sessions note as a line
// "Exercise (pain)" or "Exercise (pain): what they wrote", and holds that exercise's load
// (no increase) the next time, until a session logs it without the mark.
export const PAIN_MARK = " (pain)";

export function exerciseNoteLine(name, note, pain) {
  const text = String(note ?? "").trim();
  if (!pain) return text ? `${name}: ${text}` : "";
  return `${name}${PAIN_MARK}${text ? `: ${text}` : ""}`;
}

export function painNoted(sessionNote, name) {
  const key = norm(name) + PAIN_MARK;
  return String(sessionNote ?? "")
    .split(/\r?\n/)
    .some((line) => {
      const l = norm(line);
      return l === key || l.startsWith(key + ":");
    });
}

/* ---------- forgotten workouts ---------- */

// When the workout last moved: its last ticked set, else when it started.
export function lastActivity(active) {
  let last = String((active && active.started_at) || "");
  for (const e of (active && active.exercises) || []) {
    for (const s of e.sets || []) if (s.done && String(s.at || "") > last) last = String(s.at);
  }
  return last;
}

// A workout left open with nothing ticked for this long was forgotten, not paused.
export const STALE_MS = 3 * 3600 * 1000;

export function isStale(active, now = Date.now(), maxIdleMs = STALE_MS) {
  if (!active) return false;
  const t = Date.parse(lastActivity(active));
  return !Number.isNaN(t) && now - t > maxIdleMs;
}

/* ---------- local data merge ---------- */

const pick = (o, fields) => Object.fromEntries(fields.map((f) => [f, o[f] ?? ""]));

// Applies queued writes to {log, sessions}. Used for the demo store, the offline
// view (server data + what hasn't synced yet) and the cache after a sync.
export function applyOps(db, ops) {
  const log = new Map((db.log || []).map((r) => [r.entry_id, r]));
  const sessions = new Map((db.sessions || []).map((s) => [s.instance_id, s]));
  for (const op of ops || []) {
    if (op.type === "set") log.set(op.entry_id, pick(op, LOG_FIELDS));
    else if (op.type === "delete_set") log.delete(op.entry_id);
    else if (op.type === "finish") {
      sessions.set(op.instance_id, { ...(sessions.get(op.instance_id) || {}), ...pick(op, SESSION_FIELDS) });
    }
  }
  return { log: [...log.values()], sessions: [...sessions.values()] };
}

export function history(db) {
  const byInstance = new Map();
  for (const r of db.log || []) {
    if (!byInstance.has(r.instance_id)) byInstance.set(r.instance_id, []);
    byInstance.get(r.instance_id).push(r);
  }
  return (db.sessions || [])
    .filter((s) => s.finished_at)
    .sort((a, b) => String(b.finished_at).localeCompare(String(a.finished_at)))
    .map((s) => {
      const exercises = [];
      const idx = new Map();
      for (const r of byInstance.get(s.instance_id) || []) {
        if (!idx.has(r.exercise)) {
          idx.set(r.exercise, exercises.length);
          exercises.push({ name: r.exercise, sets: [] });
        }
        exercises[idx.get(r.exercise)].sets.push(r);
      }
      exercises.forEach((e) =>
        e.sets.sort((a, b) => (a.set_type === b.set_type ? Number(a.set_no) - Number(b.set_no) : a.set_type === "W" ? -1 : 1)),
      );
      return { ...s, exercises };
    });
}

/* ---------- summaries ---------- */

// The time model, fitted to how long sets really take in the Log: getting to and setting up
// each exercise, each warm-up, each working set's work (twice over for one side at a time),
// and the planned rest between working sets. No rest after the last set: getting to the next
// exercise takes its place. A superset's first exercise has rest 0, so a pair is timed as done
// back to back.
const SETUP_SEC = 105;
const WARMUP_SEC = 120;
const WORK_SEC = 35;

function exerciseSeconds(t, sides = 1) {
  const sets = Math.max(0, t.sets);
  return SETUP_SEC + t.warmup * WARMUP_SEC + sets * sides * WORK_SEC + Math.max(0, sets - 1) * t.rest;
}

// items: [{ target, sides }] or bare targets. ratio: this client's own pace (paceRatio).
export function estimateMinutes(items, ratio = 1) {
  let sec = 0;
  for (const it of items) sec += it.target ? exerciseSeconds(it.target, it.sides || 1) : exerciseSeconds(it);
  return Math.max(5, Math.round((sec * ratio) / 60));
}

// How long one logged workout was really worked: from Start to each tick in turn, with a gap
// much longer than the model expects (a break, a chat, the phone left open) counted only up to
// a cap, then at most a couple of minutes to Finish. Start-to-Finish alone counts all of that.
// Returns { actual, model } in seconds.
function workedSeconds(session, exercises, sidesOf) {
  const ticks = [];
  for (const e of exercises) {
    const rest = e.target ? e.target.rest : DEFAULT_REST_SEC;
    for (const r of e.sets) {
      const at = Date.parse(r.logged_at);
      if (Number.isFinite(at)) ticks.push({ at, e, w: r.set_type === "W", rest, sides: sidesOf(e.name) });
    }
  }
  ticks.sort((a, b) => a.at - b.at);
  const start = Date.parse(session.started_at);
  const end = Date.parse(session.finished_at);
  let t = Number.isFinite(start) && (!ticks.length || start <= ticks[0].at) ? start : ticks.length ? ticks[0].at : NaN;
  if (!Number.isFinite(t)) return { actual: 0, model: 0 };
  let actual = 0;
  let prev = null;
  for (const k of ticks) {
    const work = k.w ? 0 : k.sides * WORK_SEC;
    const expected = prev && prev.e === k.e ? (prev.w ? WARMUP_SEC : k.rest) + work : SETUP_SEC + work;
    actual += Math.min((k.at - t) / 1000, Math.max(3 * expected, 300));
    t = k.at;
    prev = k;
  }
  if (Number.isFinite(end) && end > t) actual += Math.min((end - t) / 1000, 120);
  let model = 0;
  for (const e of exercises) {
    if (!e.sets.length) continue;
    const logged = e.sets.filter((r) => r.set_type === "W").length;
    // Warm-ups as planned, so a habit of adding them (or skipping them) shows in the pace.
    const warmup = e.target ? e.target.warmup : logged;
    model += exerciseSeconds({ warmup, sets: e.sets.length - logged, rest: e.target ? e.target.rest : DEFAULT_REST_SEC }, sidesOf(e.name));
  }
  return { actual, model };
}

// How long this client's workouts really take next to the model: the time they worked over
// the model's time for what they logged, the median of their last few workouts timed in the
// app. One workout counts half, so a single odd day can't swing the estimate far.
// sidesOf(name) says 2 for one-side-at-a-time exercises.
export function paceRatio(db, groups, sidesOf = () => 1, recent = 5) {
  const byInstance = new Map();
  for (const r of db.log || []) {
    if (!byInstance.has(r.instance_id)) byInstance.set(r.instance_id, []);
    byInstance.get(r.instance_id).push(r);
  }
  // duration_min is only filled by a Finish in the app: rows the coach typed in have no real times.
  const finished = (db.sessions || [])
    .filter((x) => x.finished_at && numOrNull(x.duration_min) > 0 && byInstance.has(x.instance_id))
    .sort((a, b) => String(b.finished_at).localeCompare(String(a.finished_at)))
    .slice(0, recent);
  const ratios = [];
  for (const x of finished) {
    const g = groups.find((y) => y.session === numOrNull(x.session));
    const { actual, model } = workedSeconds(x, liveWorkout(g, byInstance.get(x.instance_id)).exercises, sidesOf);
    // Too short to say anything (a test, or a workout abandoned early).
    if (model >= 600 && actual >= 600) ratios.push(actual / model);
  }
  if (!ratios.length) return { ratio: 1, sessions: 0 };
  ratios.sort((a, b) => a - b);
  const m = ratios.length >> 1;
  let median = ratios.length % 2 ? ratios[m] : (ratios[m - 1] + ratios[m]) / 2;
  if (ratios.length === 1) median = (1 + median) / 2;
  return { ratio: Math.min(1.6, Math.max(0.6, median)), sessions: ratios.length };
}

export function splitList(s) {
  return String(s ?? "").split(/[,;/]/).map((x) => x.trim()).filter(Boolean);
}

// Exercise names in a list, split on commas or semicolons outside brackets, so
// "Glute Bridge, Single-Leg Hip Thrust (bench, bodyweight)" is two names.
export function splitNames(s) {
  const out = [];
  let cur = "";
  let depth = 0;
  for (const ch of String(s ?? "")) {
    if (ch === "(" || ch === "[") depth += 1;
    else if ((ch === ")" || ch === "]") && depth) depth -= 1;
    if ((ch === "," || ch === ";") && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function muscleSummary(items) {
  const by = new Map();
  for (const { lib, target } of items) {
    for (const m of splitList(lib.primary_muscles)) {
      const k = norm(m);
      if (!by.has(k)) by.set(k, { muscle: m, exercises: 0, sets: 0 });
      const e = by.get(k);
      e.exercises += 1;
      e.sets += target.sets;
    }
  }
  return [...by.values()].sort((a, b) => b.sets - a.sets || b.exercises - a.exercises);
}

/* ---------- swaps ---------- */

// Alternatives for one exercise from the library (a map of norm(name) → entry):
// the coach's own picks first, in their order, then anything else with the same
// movement pattern, closest muscles first. Anything needing equipment in `missing`
// is left out.
export function swapCandidates(name, library, missing = new Set()) {
  const key = norm(name);
  const cur = library[key] || {};
  const needs = (e) => splitList(e.equipment).map(norm);
  // offer: false marks something in this person's plan that their injury flags rule out as a swap.
  const usable = (e) => norm(e.exercise) !== key && e.offer !== false && !needs(e).some((q) => missing.has(q));
  const picks = [];
  for (const n of splitNames(cur.swaps)) {
    const e = library[norm(n)];
    if (e && usable(e) && !picks.includes(e)) picks.push(e);
  }
  const pattern = norm(cur.pattern);
  const mine = new Set(splitList(cur.primary_muscles).map(norm));
  const overlap = (e) => splitList(e.primary_muscles).filter((m) => mine.has(norm(m))).length;
  const same = pattern
    ? Object.values(library)
        .filter((e) => norm(e.pattern) === pattern && usable(e) && !picks.includes(e))
        .sort((a, b) => overlap(b) - overlap(a) || a.exercise.localeCompare(b.exercise))
    : [];
  return { picks, same };
}

// The library for "add an exercise": every word typed must match the name, muscles or equipment.
export function searchLibrary(library, q) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  return Object.values(library)
    .filter((e) => e.offer !== false && e.exercise)
    .filter((e) => {
      const hay = norm([e.exercise, e.primary_muscles, e.secondary_muscles, e.equipment, e.pattern].join(" "));
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => a.exercise.localeCompare(b.exercise));
}

// A name typed for an exercise that isn't in the library, tidied; "" when there's nothing to use.
export function customName(q) {
  return String(q ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
}

// Equipment worth offering as "not available today" for this exercise's swaps.
export function swapEquipment(name, library) {
  const cur = library[norm(name)] || {};
  const pattern = norm(cur.pattern);
  const names = new Set(splitNames(cur.swaps).map(norm));
  const seen = new Set();
  for (const e of Object.values(library)) {
    if (norm(e.exercise) === norm(name) || (pattern && norm(e.pattern) === pattern) || names.has(norm(e.exercise))) {
      for (const q of splitList(e.equipment)) if (norm(q) !== "bodyweight") seen.add(norm(q));
    }
  }
  return [...seen].sort();
}

/* ---------- formatting ---------- */

export function fmtNum(n) {
  const x = numOrNull(n);
  if (x == null) return "";
  return String(Math.round(x * 100) / 100);
}

export function targetText(t, bodyweight) {
  const r = repsLabel(t.reps);
  const numeric = t.reps.lo != null;
  if (bodyweight || t.kg == null) return r ? (numeric ? `${r} reps` : r) : "No target";
  return r ? `${fmtNum(t.kg)} kg × ${r}` : `${fmtNum(t.kg)} kg`;
}

// lib: the exercise's library entry, for "per hand" and "each side".
export function planLine(t, lib = {}) {
  const parts = [];
  const r = repsLabel(t.reps);
  const side = lib.per_side ? " each side" : "";
  parts.push(r ? `${t.sets} × ${r}${side}` : `${t.sets} sets${side}`);
  if (t.kg != null) parts.push(`${fmtNum(t.kg)} kg${lib.per_hand ? " per hand" : ""}`);
  if (t.rir) parts.push(`RIR ${String(t.rir).split(",").map((x) => x.trim()).filter(Boolean).join(", ")}`);
  return parts.join(" · ");
}

export function setText(s, bodyweight) {
  const kg = numOrNull(s.kg);
  const reps = numOrNull(s.reps);
  const load = bodyweight || kg == null ? "" : `${fmtNum(kg)} kg`;
  // Sets logged without reps (older records) still show their load, or just that they were done.
  const base = reps == null ? load || "done" : load ? `${load} × ${reps}` : `${reps} reps`;
  return s.rir !== "" && s.rir != null ? `${base} @${s.rir}` : base;
}

export function fmtElapsed(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function fmtClock(sec) {
  const t = Math.max(0, Math.ceil(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

// Counts up from zero, for time since a rest ended.
export function fmtOver(sec) {
  const t = Math.max(0, Math.floor(sec));
  return `+${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

// Where a rest timer stands at `now` (ms). "over" means it ran out and the client hasn't
// started the next set or tapped the timer yet; it counts up so a client who looks back at
// the phone sees how long ago rest ended. After REST_OVER_MAX_SEC it goes quiet again.
export const REST_OVER_MAX_SEC = 30 * 60;
export function restState(rest, now) {
  const idle = { phase: "idle", running: false, remaining: 0, over: 0, total: 1 };
  if (!rest) return idle;
  const total = rest.total > 0 ? rest.total : 1;
  const left = (rest.endsAt - now) / 1000;
  if (left > 0) return { phase: "running", running: true, remaining: left, over: 0, total };
  if (rest.seen || -left > REST_OVER_MAX_SEC) return idle;
  return { phase: "over", running: false, remaining: 0, over: -left, total };
}

// Whether the end-of-rest alert should go off now: once per rest, and only if it ran out a
// moment ago. A phone that was locked through the end shows the count-up instead of beeping
// late. A page that keeps running in the background (Android, desktop) gets a longer grace,
// because browsers slow its timers down.
export function restAlertDue(rest, now, hidden = false) {
  if (!rest || rest.fired || now < rest.endsAt) return false;
  return now - rest.endsAt < (hidden ? 60000 : 3000);
}

export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDay(ymd) {
  const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(ymd || "");
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/* ---------- video ---------- */

export function youtubeId(url) {
  const m = String(url ?? "").match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})/,
  );
  return m ? m[1] : null;
}

export function thumbUrl(url) {
  const id = youtubeId(url);
  return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : null;
}

// Only ever hand out http(s) links; with no link, search YouTube for the exercise.
export function videoHref(url, name) {
  const u = String(url ?? "").trim();
  if (/^https?:\/\//i.test(u)) return u;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${name} exercise form`)}`;
}

// A short label for an exercise tile, where there's no room for the whole name: no
// "(neutral grip)", no free-weight word (DB, barbell) and no leading machine word.
const KIT = /^(machine|cable|smith machine|smith|band|banded)\s+/i;
const WEIGHTS = /\b(db|dumbbells?|barbell|bb|kettlebell|kb)\b\s*/gi;
export function shortName(name) {
  const full = String(name ?? "").replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  let s = full.replace(WEIGHTS, "").trim();
  while (KIT.test(s)) s = s.replace(KIT, "");
  return s || full || String(name ?? "");
}

/* ---------- progress ---------- */

// Estimated one-rep max (Epley). Only from sets of 1-15 reps with a load: past that it means little.
export function e1rm(kg, reps) {
  const k = numOrNull(kg);
  const r = numOrNull(reps);
  if (!k || !r || r < 1 || r > 15) return null;
  return r === 1 ? k : Math.round(k * (1 + r / 30) * 10) / 10;
}

// New personal bests in today's workout: at most one per exercise, against every earlier
// working set of it (warm-ups and today's own rows left out). An exercise done for the first
// time has none, so a first workout isn't a page of "bests".
//   kg:   a set heavier than any before.
//   reps: more reps at a weight done before than ever at that weight or heavier.
//   With no load (bodyweight work, holds, carries): more reps, seconds or metres in one set.
// Assisted work, where less kg is harder, is left out.
//   exercises: [{ name, sets: [{ kg, reps }] }], today's ticked working sets
//   opts:      { instance: today's instance_id, bodyweight(name), unit(name) }
// Returns [{ name, kind: "kg" | "reps", kg, reps, was, unit }]; was is the old best.
export function personalBests(exercises, log, opts = {}) {
  const { instance = null, bodyweight = () => false, unit = () => "reps" } = opts;
  const r2 = (n) => Math.round(n * 100) / 100;
  const out = [];
  for (const ex of exercises || []) {
    if (assisted(ex.name)) continue;
    const before = performances(log, ex.name, instance)
      .flatMap((p) => p.sets)
      .map((s) => ({ kg: numOrNull(s.kg), reps: numOrNull(s.reps) }));
    if (!before.length) continue;
    const today = (ex.sets || [])
      .map((s) => ({ kg: numOrNull(s.kg), reps: numOrNull(s.reps) }))
      .filter((s) => s.reps != null && s.reps > 0);
    if (!today.length) continue;
    const u = unit(ex.name);
    const kgNow = today.some((s) => s.kg > 0);
    const kgBefore = before.some((s) => s.kg > 0);
    if (bodyweight(ex.name) || (!kgNow && !kgBefore)) {
      const best = Math.max(...today.map((s) => s.reps));
      const was = Math.max(0, ...before.map((s) => s.reps || 0));
      if (was > 0 && best > was) out.push({ name: ex.name, kind: "reps", kg: null, reps: best, was, unit: u });
      continue;
    }
    if (!kgNow || !kgBefore) continue; // load on one side only: nothing fair to compare
    const heaviest = Math.max(...before.map((s) => s.kg || 0));
    const top = today.reduce((b, s) => ((s.kg || 0) > (b.kg || 0) || (s.kg === b.kg && s.reps > b.reps) ? s : b));
    if (r2(top.kg) > r2(heaviest)) {
      out.push({ name: ex.name, kind: "kg", kg: top.kg, reps: top.reps, was: heaviest, unit: u });
      continue;
    }
    if (u !== "reps") continue; // a carry or a hold only counts when it's heavier
    // Rep bests, heaviest weight first: beaten at no weight as heavy or heavier before.
    const rep = today
      .filter((s) => s.kg > 0 && before.some((b) => r2(b.kg) === r2(s.kg)))
      .filter((s) => !before.some((b) => r2(b.kg) >= r2(s.kg) && (b.reps || 0) >= s.reps))
      .sort((a, b) => b.kg - a.kg || b.reps - a.reps)[0];
    if (rep) {
      const was = Math.max(...before.filter((b) => r2(b.kg) === r2(rep.kg)).map((b) => b.reps || 0));
      out.push({ name: ex.name, kind: "reps", kg: rep.kg, reps: rep.reps, was, unit: u });
    }
  }
  return out;
}

// A personal best as a line: "25 kg × 10, up from 23 kg", "12 reps at 25 kg, up from 10",
// "60 s, up from 45 s".
export function bestText(pb) {
  const u = { reps: " reps", sec: " s", m: " m" }[pb.unit] || " reps";
  if (pb.kind === "kg") {
    const what = pb.unit === "reps" || !pb.unit ? ` × ${pb.reps}` : ` for ${pb.reps}${u}`;
    return `${fmtNum(pb.kg)} kg${what}, up from ${fmtNum(pb.was)} kg`;
  }
  if (pb.kg != null) return `${pb.reps} reps at ${fmtNum(pb.kg)} kg, up from ${pb.was}`;
  return `${pb.reps}${u}, up from ${pb.was}${u}`;
}

// Monday of the week a local YYYY-MM-DD date falls in, as YYYY-MM-DD.
export function weekStart(ymd) {
  const [y, m, d] = String(ymd).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
  return dt.toISOString().slice(0, 10);
}

// The block week a session belongs to, read from its name ("Week 3 · Push" → 3), or null.
export function blockWeek(name) {
  const m = String(name || "").match(/\bweek\s*(\d{1,2})\b/i);
  return m ? Number(m[1]) : null;
}

// Sets from finished workouts only, warm-ups left out unless asked for.
function countedSets(db, warm) {
  const done = new Set((db.sessions || []).filter((s) => s.finished_at).map((s) => s.instance_id));
  return (db.log || []).filter((r) => done.has(r.instance_id) && (warm || r.set_type !== "W"));
}

// The best set of a workout: heaviest load (more reps breaks a tie); most reps when there's no load.
function topSet(sets) {
  let best = null;
  for (const s of sets) {
    const kg = numOrNull(s.kg) || 0;
    const reps = numOrNull(s.reps) || 0;
    if (!best || kg > best.kg || (kg === best.kg && reps > best.reps)) best = { kg, reps };
  }
  return best;
}

// One card per exercise: its top set and estimated 1RM each time it was done, newest last.
export function progress(db, { warm = false } = {}) {
  const byEx = new Map();
  const dates = new Map((db.sessions || []).map((s) => [s.instance_id, s.date]));
  for (const r of countedSets(db, warm)) {
    if (!byEx.has(r.exercise)) byEx.set(r.exercise, new Map());
    const per = byEx.get(r.exercise);
    if (!per.has(r.instance_id)) per.set(r.instance_id, []);
    per.get(r.instance_id).push(r);
  }
  const out = [];
  for (const [name, per] of byEx) {
    const points = [...per.entries()]
      .map(([id, sets]) => {
        const top = topSet(sets);
        const best = Math.max(0, ...sets.map((s) => e1rm(s.kg, s.reps) || 0));
        return { date: dates.get(id) || sets[0].date, top, e1rm: best || null, sets: sets.length };
      })
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const last = points[points.length - 1];
    const bestE = Math.max(0, ...points.map((p) => p.e1rm || 0)) || null;
    const bestTop = points.reduce((b, p) => (!b || p.top.kg > b.kg || (p.top.kg === b.kg && p.top.reps > b.reps) ? p.top : b), null);
    out.push({ name, points, last, best: bestE, bestTop, times: points.length });
  }
  return out.sort((a, b) => String(b.last.date).localeCompare(String(a.last.date)) || a.name.localeCompare(b.name));
}

// Working sets and kg lifted per week (Monday to Sunday), oldest first, the last `weeks` weeks
// up to the week of `today`, empty weeks included.
export function weeklyVolume(db, { warm = false, weeks = 8, today = localDate() } = {}) {
  const tally = new Map();
  const sessions = new Map();
  for (const s of db.sessions || []) {
    if (!s.finished_at) continue;
    const w = weekStart(s.date);
    sessions.set(w, (sessions.get(w) || 0) + 1);
  }
  for (const r of countedSets(db, warm)) {
    const w = weekStart(r.date);
    const t = tally.get(w) || { sets: 0, kg: 0 };
    t.sets += 1;
    t.kg += (numOrNull(r.kg) || 0) * (numOrNull(r.reps) || 0);
    tally.set(w, t);
  }
  const end = weekStart(today);
  const out = [];
  const [y, m, d] = end.split("-").map(Number);
  for (let i = weeks - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1, d - 7 * i));
    const w = dt.toISOString().slice(0, 10);
    const t = tally.get(w) || { sets: 0, kg: 0 };
    out.push({ week: w, sets: t.sets, kg: Math.round(t.kg), sessions: sessions.get(w) || 0 });
  }
  return out;
}

// How many sessions are done in each block week, against how many the plan has.
export function blockWeeks(groups, sessions) {
  const done = finishedNumbers(sessions);
  const weeks = new Map();
  for (const g of groups) {
    const w = blockWeek(g.name);
    if (w == null) continue;
    const t = weeks.get(w) || { week: w, planned: 0, done: 0 };
    t.planned += 1;
    if (done.has(g.session)) t.done += 1;
    weeks.set(w, t);
  }
  return [...weeks.values()].sort((a, b) => a.week - b.week);
}

/* ---------- training blocks ---------- */

// Turns a block template into Program rows, one session per day per week.
// template: { client_id, first_session, name, days: [{ name, exercises: [{ exercise, sets, reps, rest_sec, warmup_sets, type }] }] }
// rules:    { weeks, deload: [5, 10], peak: [11, 12], rir_from: 3, rir_to: 1, add_sets_every: 2, max_extra_sets: 2 }
// Build weeks add a set to each exercise every `add_sets_every` weeks (up to `max_extra_sets`)
// and walk RIR down from rir_from to rir_to. Deload weeks halve the sets (rounding up, min 1)
// at rir_from. Peak weeks keep the most sets and hold rir_to, with compounds at rir_to - 1 (min 0).
export function blockRows(template, rules = {}) {
  const r = { weeks: 12, deload: [5, 10], peak: [11, 12], rir_from: 3, rir_to: 1, add_sets_every: 2, max_extra_sets: 2, ...rules };
  const deload = new Set(r.deload);
  const peak = new Set(r.peak);
  const build = [];
  for (let w = 1; w <= r.weeks; w++) if (!deload.has(w) && !peak.has(w)) build.push(w);
  const rows = [];
  let session = Number(template.first_session) || 1;
  for (let w = 1; w <= r.weeks; w++) {
    const kind = deload.has(w) ? "Deload" : peak.has(w) ? "Peak" : "";
    const bi = build.indexOf(w);
    for (const day of template.days) {
      const name = `${template.name ? template.name + " · " : ""}Week ${w}${kind ? " " + kind : ""} · ${day.name}`;
      day.exercises.forEach((ex, i) => {
        const base = Number(ex.sets) || 3;
        let sets;
        let rir;
        if (kind === "Deload") {
          sets = Math.max(1, Math.ceil(base / 2));
          rir = r.rir_from;
        } else if (kind === "Peak") {
          sets = base + r.max_extra_sets;
          rir = ex.type === "compound" ? Math.max(0, r.rir_to - 1) : r.rir_to;
        } else {
          sets = base + Math.min(r.max_extra_sets, Math.floor(bi / r.add_sets_every));
          const span = Math.max(1, build.length - 1);
          rir = Math.round(r.rir_from - ((r.rir_from - r.rir_to) * bi) / span);
        }
        rows.push({
          client_id: template.client_id,
          session,
          session_name: name,
          order: i + 1,
          exercise: ex.exercise,
          sets,
          reps: String(ex.reps ?? ""),
          target_kg: "",
          target_rir: ex.no_rir ? "" : String(rir),
          rest_sec: ex.rest_sec ?? DEFAULT_REST_SEC,
          warmup_sets: ex.warmup_sets ?? 0,
          note: ex.note || "",
        });
      });
      session += 1;
    }
  }
  return rows;
}

// Swiping a set row left reveals its Delete button. `reveal` is that button's width in px.
// Where the row sits while a finger drags it: it starts at `base` (0 shut, -reveal open),
// can't go right of 0, and past the button it moves at a third of the finger's speed.
export function swipeX(base, dx, reveal) {
  const x = Math.min(0, base + dx);
  return x < -reveal ? -reveal + (x + reveal) / 3 : x;
}

// On letting go: stay open if dragged past half the button, or flicked left; a flick right shuts.
// `vx` is the finger's speed in px per ms (negative is leftward).
export function swipeOpens(x, vx, reveal) {
  if (vx < -0.5) return true;
  if (vx > 0.5) return false;
  return x < -reveal / 2;
}
