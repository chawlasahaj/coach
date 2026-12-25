import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../web/logic.js";

test("parseReps reads ranges and keeps odd text", () => {
  assert.deepEqual(L.parseReps("8-10"), { lo: 8, hi: 10, text: "8-10" });
  assert.deepEqual(L.parseReps("8–10"), { lo: 8, hi: 10, text: "8–10" });
  assert.deepEqual(L.parseReps("8 to 10"), { lo: 8, hi: 10, text: "8 to 10" });
  assert.deepEqual(L.parseReps(12), { lo: 12, hi: 12, text: "12" });
  assert.equal(L.parseReps("30s").lo, null);
  assert.equal(L.parseReps("").lo, null);
});

test("youtubeId handles the usual link shapes", () => {
  assert.equal(L.youtubeId("https://www.youtube.com/watch?v=fURsHPHgssI"), "fURsHPHgssI");
  assert.equal(L.youtubeId("https://youtu.be/fURsHPHgssI?t=30"), "fURsHPHgssI");
  assert.equal(L.youtubeId("https://www.youtube.com/watch?feature=share&v=fURsHPHgssI"), "fURsHPHgssI");
  assert.equal(L.youtubeId("https://youtube.com/shorts/fURsHPHgssI"), "fURsHPHgssI");
  assert.equal(L.youtubeId("not a link"), null);
});

test("videoHref never passes through non-http links", () => {
  assert.equal(L.videoHref("javascript:alert(1)", "Squat").startsWith("https://www.youtube.com/results?"), true);
  assert.equal(L.videoHref("https://youtu.be/abc", "Squat"), "https://youtu.be/abc");
  assert.match(L.videoHref("", "Goblet Squat"), /search_query=Goblet%20Squat/);
});

const rows = [
  { session: 2, session_name: "Day B", order: 2, exercise: "Row" },
  { session: 1, session_name: "Day A", order: 2, exercise: "Press" },
  { session: 1, session_name: "", order: 1, exercise: "Squat" },
  { session: 2, order: 1, exercise: "Hinge" },
  { session: "", exercise: "Orphan" },
  { session: 3, exercise: "  " },
];

test("groupProgram orders sessions and exercises, skips blanks", () => {
  const g = L.groupProgram(rows);
  assert.deepEqual(g.map((x) => x.session), [1, 2]);
  assert.deepEqual(g[0].items.map((x) => x.exercise), ["Squat", "Press"]);
  assert.equal(g[0].name, "Day A");
  assert.deepEqual(g[1].items.map((x) => x.exercise), ["Hinge", "Row"]);
});

test("nextSession is the first one not finished, in order", () => {
  const g = L.groupProgram(rows);
  assert.equal(L.nextSession(g, []).session, 1);
  assert.equal(L.nextSession(g, [{ session: 1, finished_at: "x" }]).session, 2);
  assert.equal(L.nextSession(g, [{ session: 1, finished_at: "" }]).session, 1);
  assert.equal(L.nextSession(g, [{ session: 1, finished_at: "x" }, { session: "2", finished_at: "y" }]), null);
});

const log = [
  { instance_id: "a", date: "2026-10-01", logged_at: "2026-10-01T07:00:00Z", exercise: "Squat", set_type: "W", set_no: 1, kg: 4, reps: 8, rir: "" },
  { instance_id: "a", date: "2026-10-01", logged_at: "2026-10-01T07:01:00Z", exercise: "Squat", set_type: "N", set_no: 2, kg: 10, reps: 10, rir: "2" },
  { instance_id: "a", date: "2026-10-01", logged_at: "2026-10-01T07:00:30Z", exercise: "squat ", set_type: "N", set_no: 1, kg: 10, reps: 12, rir: "3" },
  { instance_id: "b", date: "2026-10-05", logged_at: "2026-10-05T07:00:00Z", exercise: "Squat", set_type: "N", set_no: 1, kg: 12, reps: 9, rir: "2" },
  { instance_id: "c", date: "2026-10-08", logged_at: "2026-10-08T07:00:00Z", exercise: "Squat", set_type: "N", set_no: 1, kg: 14, reps: 8, rir: "1" },
];

test("lastPerformance takes the newest session, skips warm-ups and the current one", () => {
  const last = L.lastPerformance(log, "Squat", "c");
  assert.equal(last.instance_id, "b");
  const older = L.performances(log, "SQUAT", "c")[1];
  assert.deepEqual(older.sets.map((s) => s.set_no), [1, 2]);
  assert.equal(L.lastPerformance(log, "Bench", null), null);
});

test("suggest prefers the coach's load, then last time, then the bottom of the range", () => {
  const t = L.toTarget({ sets: 3, reps: "8-10", target_kg: "" });
  const last = L.lastPerformance(log, "Squat", "c");
  assert.deepEqual(L.suggest(t, null, 0, false), { kg: "", reps: "8" });
  assert.deepEqual(L.suggest(t, last, 0, false), { kg: "12", reps: "9" });
  assert.deepEqual(L.suggest(t, last, 2, false), { kg: "12", reps: "9" }); // fewer sets last time
  const heavier = L.toTarget({ sets: 3, reps: "8-10", target_kg: 14 });
  assert.deepEqual(L.suggest(heavier, last, 0, false), { kg: "14", reps: "8" });
  const same = L.toTarget({ sets: 3, reps: "8-10", target_kg: 12 });
  assert.deepEqual(L.suggest(same, last, 0, false), { kg: "12", reps: "9" });
  assert.deepEqual(L.suggest(t, last, 0, true), { kg: "", reps: "9" });
});

test("suggested reps stay inside the coach's range when a new phase moves it", () => {
  const last = { sets: [{ kg: 20, reps: 12 }] };
  assert.deepEqual(L.suggest(L.toTarget({ reps: "8-10" }), last, 0, false), { kg: "20", reps: "10" });
  assert.deepEqual(L.suggest(L.toTarget({ reps: "12-15" }), last, 0, false), { kg: "20", reps: "12" });
  assert.deepEqual(L.suggest(L.toTarget({ reps: "6-8" }), { sets: [{ kg: 20, reps: 4 }] }, 0, false), { kg: "20", reps: "6" });
  assert.deepEqual(L.suggest(L.toTarget({ reps: "max" }), last, 0, false), { kg: "20", reps: "12" });
});

const blank = (type = "N") => ({ type, kg: "", reps: "" });
const typed = (kg, reps, type = "N") => ({ type, kg, reps });
const show = (list) => list.map((p) => `${p.kg}x${p.reps}`);

test("prefills: the first working set keeps suggest(), the rest copy the set before", () => {
  const t = L.toTarget({ sets: 3, reps: "8-10", target_kg: "" });
  const last = { sets: [{ kg: 20, reps: 9 }, { kg: 22.5, reps: 8 }, { kg: 25, reps: 6 }] };
  // Nothing typed: every working set follows set 1, not last time's set 2 and 3.
  assert.deepEqual(show(L.prefills(t, [blank(), blank(), blank()], last, false)), ["20x9", "20x9", "20x9"]);
  // The coach's load still leads set 1.
  const coach = L.toTarget({ sets: 3, reps: "8-10", target_kg: 30 });
  assert.deepEqual(show(L.prefills(coach, [blank(), blank(), blank()], last, false)), ["30x8", "30x8", "30x8"]);
  // No target and no history: blank all the way down until set 1 gets numbers.
  assert.deepEqual(show(L.prefills(L.toTarget({ sets: 3 }), [blank(), blank(), blank()], null, false)), ["x", "x", "x"]);
  assert.deepEqual(show(L.prefills(L.toTarget({ sets: 3 }), [typed("10", "12"), blank(), blank()], null, false)), ["x", "10x12", "10x12"]);
});

test("prefills carry what was typed down the list, box by box", () => {
  const t = L.toTarget({ sets: 4, reps: "8-10", target_kg: 30 });
  // Set 1 typed: set 2 follows it, set 3 follows set 2's pre-fill, and so on.
  assert.deepEqual(show(L.prefills(t, [typed("32.5", "10"), blank(), blank(), blank()], null, false)), ["30x8", "32.5x10", "32.5x10", "32.5x10"]);
  // Only kg typed on set 2: its reps come from its own pre-fill, and set 3 gets both.
  assert.deepEqual(show(L.prefills(t, [blank(), typed("35", ""), blank(), blank()], null, false)), ["30x8", "30x8", "35x8", "35x8"]);
  // Set 3 typed: set 4 follows set 3, not set 1. (Set 3's own box keeps what was typed; the app shows that.)
  assert.deepEqual(show(L.prefills(t, [typed("32.5", "10"), blank(), typed("27.5", "12"), blank()], null, false)), ["30x8", "32.5x10", "32.5x10", "27.5x12"]);
  // Half-typed numbers pass on tidied.
  assert.deepEqual(show(L.prefills(t, [typed("12.", "09"), blank()], null, false)), ["30x8", "12x9"]);
});

test("prefills: warm-ups ramp to the first working set's suggestion and don't feed the rest", () => {
  const t = L.toTarget({ sets: 2, reps: "8-10", target_kg: 60, warmup_sets: 2 });
  const sets = [typed("40", "5", "W"), blank("W"), blank(), blank()];
  assert.deepEqual(show(L.prefills(t, sets, null, false)), ["30x10", "45x4", "60x8", "60x8"]);
  // Barbell warm-ups start at the bar.
  assert.deepEqual(show(L.prefills(L.toTarget({ target_kg: 30, warmup_sets: 2 }), [blank("W"), blank("W"), blank()], null, false, 20)), ["20x10", "22.5x4", "30x"]);
});

test("prefills pass reps down on bodyweight work, holds and carries", () => {
  const bw = L.toTarget({ sets: 3, reps: "12-15" });
  assert.deepEqual(show(L.prefills(bw, [typed("", "14"), blank(), blank()], null, true)), ["x12", "x14", "x14"]);
  // A 30 second hold done for 45: no clamping to the range on later sets.
  const hold = L.toTarget({ sets: 3, reps: "30" });
  assert.deepEqual(show(L.prefills(hold, [typed("", "45"), blank(), blank()], null, true)), ["x30", "x45", "x45"]);
  // A carry: kg and metres both follow.
  const carry = L.toTarget({ sets: 2, reps: "30-40", target_kg: 16 });
  assert.deepEqual(show(L.prefills(carry, [typed("", "40"), blank()], null, false)), ["16x30", "16x40"]);
});

const ticked = (kg, reps, rir = "") => ({ type: "N", kg: String(kg), reps: String(reps), rir: String(rir), done: true });

test("adjustNext: a hard set makes the next one lighter or shorter, an easy one heavier", () => {
  const t = L.toTarget({ sets: 3, reps: "8-10", target_kg: 26, target_rir: "3" });
  const opts = { step: 2, name: "Seated Dumbbell Press" };
  const next = (done) => L.adjustNext(t, done, 2, opts);
  // 26 × 6 at RIR 2 (8-10 at RIR 3 planned): 26 is worth about 5 reps at RIR 3, so one step down to reach 8.
  assert.deepEqual(next({ kg: 26, reps: 6, rir: 2 }), { kg: "24", reps: "8", adjusted: -1 });
  // 26 × 6 at RIR 0: two steps down.
  assert.deepEqual(next({ kg: 26, reps: 6, rir: 0 }), { kg: "22", reps: "8", adjusted: -1 });
  // In the range but RIR 1 against 3: the weight still makes 8 at RIR 3, so fewer reps, same weight.
  assert.deepEqual(next({ kg: 26, reps: 10, rir: 1 }), { kg: "26", reps: "8", adjusted: -1 });
  // A little off target is left alone: the next set copies as usual.
  assert.equal(next({ kg: 26, reps: 8, rir: 2 }), null);
  // Easier than planned, even by one rep in reserve, moves it: at the top of the range, the weight goes up.
  assert.deepEqual(next({ kg: 26, reps: 10, rir: 4 }), { kg: "28", reps: "8", adjusted: 1 });
  assert.deepEqual(next({ kg: 26, reps: 8, rir: 4 }), { kg: "26", reps: "9", adjusted: 1 });
  // 40 × 10 at RIR 3 against 8-10 at RIR 2: one step up.
  const row = L.toTarget({ sets: 3, reps: "8-10", target_kg: 40, target_rir: "2" });
  assert.deepEqual(L.adjustNext(row, { kg: 40, reps: 10, rir: 3 }, 2, { step: 2.5 }), { kg: "42.5", reps: "8", adjusted: 1 });
  assert.equal(L.adjustNext(row, { kg: 40, reps: 10, rir: 2 }, 2, { step: 2.5 }), null);
  // Clearly easy: one step up, with the reps that weight should give.
  assert.deepEqual(next({ kg: 26, reps: 10, rir: 5 }), { kg: "28", reps: "8", adjusted: 1 });
  // Easy but only just past the range: same weight, top of the range.
  assert.deepEqual(next({ kg: 26, reps: 8, rir: 5 }), { kg: "26", reps: "10", adjusted: 1 });
  // Never more than a fifth off in one go, and always at least a step.
  assert.deepEqual(L.adjustNext(L.toTarget({ reps: "12-15", target_rir: "3" }), { kg: 5, reps: 6, rir: 3 }, 2, { step: 2 }), { kg: "3", reps: "12", adjusted: -1 });
  assert.deepEqual(L.adjustNext(L.toTarget({ reps: "6-8", target_rir: "2" }), { kg: 100, reps: 1, rir: 0 }, 2, { step: 2.5 }), { kg: "80", reps: "6", adjusted: -1 });
});

test("adjustNext without RIR, on bodyweight, assisted, added load and timed sets", () => {
  const t = L.toTarget({ reps: "10-12", target_rir: "2" });
  // No RIR (the client doesn't rate it, or skipped it): reps decide, one step either way.
  assert.deepEqual(L.adjustNext(t, { kg: 40, reps: 8, rir: "" }, 2, { step: 2.5 }), { kg: "37.5", reps: "10", adjusted: -1 });
  assert.deepEqual(L.adjustNext(t, { kg: 40, reps: 8, rir: 1 }, 2, { step: 2.5, useRir: false }), { kg: "37.5", reps: "10", adjusted: -1 });
  assert.deepEqual(L.adjustNext(t, { kg: 40, reps: 14, rir: "" }, 2, { step: 2.5 }), { kg: "42.5", reps: "10", adjusted: 1 });
  assert.equal(L.adjustNext(t, { kg: 40, reps: 13, rir: "" }, 2, { step: 2.5 }), null);
  // Bodyweight: reps only.
  assert.deepEqual(L.adjustNext(t, { kg: "", reps: 7, rir: 0 }, 2, { bodyweight: true }), { kg: "", reps: "5", adjusted: -1 });
  assert.deepEqual(L.adjustNext(t, { kg: "", reps: 7, rir: "" }, 2, { bodyweight: true }), { kg: "", reps: "7", adjusted: -1 });
  // Assisted: less help is harder, so the kg stays and the reps move.
  assert.deepEqual(L.adjustNext(t, { kg: 30, reps: 7, rir: 0 }, 2, { name: "Assisted Pull-Up" }), { kg: "30", reps: "5", adjusted: -1 });
  assert.equal(L.adjustNext(t, { kg: 30, reps: 7, rir: "" }, 2, { name: "Assisted Pull-Up" }), null);
  // Added load: a step at a time.
  assert.deepEqual(L.adjustNext(L.toTarget({ reps: "6-8", target_rir: "2" }), { kg: 5, reps: 4, rir: 0 }, 2, { step: 2.5, name: "Weighted Pull-Up" }), { kg: "2.5", reps: "6", adjusted: -1 });
  // Seconds and metres, and sets with no rep range, are left alone.
  assert.equal(L.adjustNext(L.toTarget({ reps: "60" }), { kg: "", reps: 40 }, 2, { unit: "sec", bodyweight: true }), null);
  assert.equal(L.adjustNext(L.toTarget({ reps: "" }), { kg: 20, reps: 3 }, 2, {}), null);
  // A list of RIRs: the next set's own target counts.
  assert.equal(L.adjustNext(L.toTarget({ reps: "6-8", target_rir: "0, 2" }), { kg: 60, reps: 6, rir: 0 }, 2, {}), null);
  assert.deepEqual(L.adjustNext(L.toTarget({ reps: "6-8", target_rir: "2, 2" }), { kg: 60, reps: 5, rir: 0 }, 2, {}), { kg: "55", reps: "6", adjusted: -1 });
});

test("prefills move the sets after a hard one, and what's typed still wins", () => {
  const t = L.toTarget({ sets: 3, reps: "8-10", target_kg: 26, target_rir: "3" });
  const opts = { step: 2, name: "Seated Dumbbell Press" };
  const sets = [ticked(26, 6, 2), blank(), blank()];
  const p = L.prefills(t, sets, null, false, 0, opts);
  assert.deepEqual(show(p), ["26x8", "24x8", "24x8"]);
  assert.equal(p[1].adjusted, -1);
  assert.equal(p[2].adjusted, undefined);
  // Typed over: the typed numbers carry on down.
  assert.deepEqual(show(L.prefills(t, [ticked(26, 6, 2), typed("26", "7"), blank()], null, false, 0, opts)), ["26x8", "24x8", "26x7"]);
  // Not ticked yet, or no opts: the usual copy.
  assert.deepEqual(show(L.prefills(t, [typed("26", "6"), blank(), blank()], null, false, 0, opts)), ["26x8", "26x6", "26x6"]);
  assert.deepEqual(show(L.prefills(t, sets, null, false)), ["26x8", "26x6", "26x6"]);
  // Today's Push B: 26 × 6 at RIR 2, 24 × 8 at RIR 2 (fine), then a 26 × 6 at RIR 0 typed over: set 4 drops to 22.
  const four = L.toTarget({ sets: 4, reps: "8-10", target_kg: 26, target_rir: "3" });
  assert.deepEqual(show(L.prefills(four, [ticked(26, 6, 2), ticked(24, 8, 2), ticked(26, 6, 0), blank()], null, false, 0, opts)).slice(3), ["22x8"]);
});

test("rirNudge says what the next set is when it moved", () => {
  const t = L.toTarget({ sets: 3, reps: "8-10", target_rir: "3" });
  const next = { kg: "24", reps: "8", adjusted: -1 };
  assert.deepEqual(L.rirNudge(t, [ticked(26, 6, 2), blank()], null, false, next), { tone: "hold", text: "That set was hard. Next set: 24 kg × 8." });
  assert.equal(L.rirNudge(t, [ticked(26, 10, 5), blank()], null, false, { kg: "28", reps: "10", adjusted: 1 }).text, "That set was easy. Next set: 28 kg × 10.");
  assert.deepEqual(L.adjustNote({ kg: "", reps: "5", adjusted: -1 }, true), { tone: "hold", text: "That set was hard. Next set: 5 reps." });
});

test("repsUnit tells reps from seconds and metres", () => {
  const t = (reps) => L.toTarget({ reps });
  assert.equal(L.repsUnit("Goblet Squat", { pattern: "squat" }, t("10-12")), "reps");
  assert.equal(L.repsUnit("Plank", { pattern: "core" }, t("30")), "sec");
  assert.equal(L.repsUnit("Side Plank", { pattern: "core" }, t("20-30")), "sec");
  assert.equal(L.repsUnit("Wall Sit", { pattern: "squat" }, t("30")), "sec");
  assert.equal(L.repsUnit("Hip Flexor Stretch", { pattern: "mobility" }, t("30")), "sec");
  assert.equal(L.repsUnit("Dead Hang", {}, t("20")), "sec");
  assert.equal(L.repsUnit("Hollow Body Hold", {}, t("")), "sec");
  assert.equal(L.repsUnit("Loaded Carry", { pattern: "carry" }, t("30-40")), "m");
  assert.equal(L.repsUnit("Farmer's Walk", {}, t("40")), "m");
  assert.equal(L.repsUnit("Anything", {}, t("30s")), "sec");
  assert.equal(L.repsUnit("Anything", {}, t("45 sec")), "sec");
  assert.equal(L.repsUnit("Anything", {}, t("1 min")), "sec");
  assert.equal(L.repsUnit("Anything", {}, t("40m")), "m");
  // Look-alikes that are still reps.
  assert.equal(L.repsUnit("Hanging Leg Raise", { pattern: "core" }, t("8-15")), "reps");
  assert.equal(L.repsUnit("Walking Lunge", { pattern: "lunge" }, t("10")), "reps");
  assert.equal(L.repsUnit("Cat-Cow", { pattern: "mobility" }, t("10")), "reps");
  assert.equal(L.repsUnit("Custom Thing"), "reps");
});

test("tooManyReps flags slips over 50, once each", () => {
  assert.equal(L.tooManyReps("151", "reps"), true);
  assert.equal(L.tooManyReps("51", "reps"), true);
  assert.equal(L.tooManyReps("50", "reps"), false);
  assert.equal(L.tooManyReps("", "reps"), false);
  assert.equal(L.tooManyReps("60", "sec"), false);
  assert.equal(L.tooManyReps("80", "m"), false);
  assert.equal(L.tooManyReps("151", "reps", ["151"]), false);
  assert.equal(L.tooManyReps(151, "reps", ["151"]), false);
  assert.equal(L.tooManyReps("115", "reps", ["151"]), true);
});

test("rirRange reads the coach's RIR column", () => {
  assert.deepEqual(L.rirRange("2"), { lo: 2, hi: 2 });
  assert.deepEqual(L.rirRange(2), { lo: 2, hi: 2 });
  assert.deepEqual(L.rirRange("1-2"), { lo: 1, hi: 2 });
  assert.deepEqual(L.rirRange("2–1"), { lo: 1, hi: 2 });
  assert.equal(L.rirRange(""), null);
  assert.equal(L.rirRange("hard"), null);
});

test("rirNudge pushes towards the target RIR from today's last rated set", () => {
  const t = L.toTarget({ reps: "6-8", target_rir: "2" });
  const set = (rir, done = true, at = "2026-10-13T10:00:00Z", type = "N") => ({ type, rir, done, at });
  assert.equal(L.rirNudge(L.toTarget({ reps: "8" }), [set("4")], null, false), null); // no target
  assert.deepEqual(L.rirNudge(t, [set("4"), set("", false)], null, false), {
    tone: "up",
    text: "Last set: RIR 4, target 2. Next set, add a little weight or 1–2 reps.",
  });
  assert.equal(L.rirNudge(t, [set("5")], null, false).text, "Last set: RIR 5+, target 2. Next time, add a little weight or 1–2 reps.");
  assert.equal(L.rirNudge(t, [set("5"), set("", false)], null, true).text, "Last set: RIR 5+, target 2. Next set, add 1–2 reps.");
  assert.equal(L.rirNudge(t, [set("3"), set("", false)], null, false).text, "Last set: RIR 3. One more rep next set gets you to 2.");
  assert.deepEqual(L.rirNudge(t, [set("2")], null, false), { tone: "good", text: "Last set: RIR 2. Right on target." });
  assert.equal(L.rirNudge(t, [set("1")], null, false).tone, "hold");
  // The most recently ticked set counts, not the last row; warm-ups and unrated sets don't.
  const sets = [set("4", true, "2026-10-13T10:05:00Z"), set("2", true, "2026-10-13T10:01:00Z"), set("", true), set("0", true, "z", "W")];
  assert.equal(L.rirNudge(t, sets, null, false).tone, "up");
  // A range target: 3 is one over the top of 1-2.
  assert.equal(L.rirNudge(L.toTarget({ target_rir: "1-2" }), [set("3")], null, false).text, "Last set: RIR 3. One more rep next time gets you to 1-2.");
  // The coach set the load: talk about reps, not weight.
  const heavy = L.toTarget({ target_kg: 40, target_rir: "2" });
  assert.equal(L.rirNudge(heavy, [set("4"), set("", false)], null, false).text, "Last set: RIR 4, target 2. Next set, add 1–2 reps.");
});

test("rirNudge says go heavier when every set last time was easy", () => {
  const t = L.toTarget({ reps: "6-8", target_rir: "2" });
  const easy = { sets: [{ kg: 40, reps: 8, rir: "4" }, { kg: 40, reps: 8, rir: "5" }] };
  const mixed = { sets: [{ kg: 40, reps: 8, rir: "4" }, { kg: 40, reps: 8, rir: "2" }] };
  assert.deepEqual(L.rirNudge(t, [], easy, false), { tone: "up", text: "Last time every set was RIR 4 or more. Target 2: go heavier today." });
  assert.equal(L.rirNudge(t, [], { sets: [{ rir: "5" }] }, true).text, "Last time every set was RIR 5+. Target 2: add reps today.");
  assert.equal(L.rirNudge(t, [], mixed, false), null);
  assert.equal(L.rirNudge(t, [], { sets: [{ kg: 40, reps: 8, rir: "" }] }, false), null);
  assert.equal(L.rirNudge(t, [], null, false), null);
  // Not when the coach has set today's load.
  assert.equal(L.rirNudge(L.toTarget({ target_kg: 40, target_rir: "2" }), [], easy, false), null);
});

test("one warm-up is half the working load, rounded to 2.5", () => {
  assert.deepEqual(L.suggestWarmup({ kg: "50" }, false), { kg: "25", reps: "10" });
  assert.deepEqual(L.suggestWarmup({ kg: "12" }, false), { kg: "5", reps: "10" });
  assert.deepEqual(L.suggestWarmup({ kg: "" }, false), { kg: "", reps: "10" });
  assert.deepEqual(L.suggestWarmup({ kg: "50" }, true), { kg: "", reps: "5" });
});

test("several warm-ups ramp up to the working load", () => {
  const ramp = (kg, count, bar = 0) =>
    Array.from({ length: count }, (_, i) => L.suggestWarmup({ kg: String(kg) }, false, i, count, bar)).map((w) => `${w.kg}x${w.reps}`);
  assert.deepEqual(ramp(60, 2), ["30x10", "45x4"]);
  assert.deepEqual(ramp(65, 3), ["25x10", "40x5", "52.5x3"]);
  assert.deepEqual(ramp(100, 4), ["40x10", "55x6", "70x4", "85x2"]);
  assert.deepEqual(ramp(100, 6).slice(4), ["85x2", "85x2"]); // more than 4: the last step repeats
  // Barbell lifts never go under the empty bar.
  assert.deepEqual(ramp(30, 2, 20), ["20x10", "22.5x4"]);
});

test("rirFor gives each working set its own target when there's a list", () => {
  assert.equal(L.rirFor(L.toTarget({ target_rir: "2" }), 3), "2");
  assert.equal(L.rirFor(L.toTarget({ target_rir: "1-2" }), 1), "1-2");
  const t = L.toTarget({ target_rir: "1, 2, 3,3" });
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => L.rirFor(t, n)), ["1", "2", "3", "3", "3"]);
  assert.equal(L.rirFor(L.toTarget({ target_rir: "" }), 1), "");
  assert.equal(L.planLine(L.toTarget({ sets: 4, reps: "8-10", target_rir: "1,2,3,3" })), "4 × 8–10 · RIR 1, 2, 3, 3");
});

test("rirNudge uses each set's own target from a list", () => {
  const t = L.toTarget({ reps: "8-10", target_rir: "1, 2, 3" });
  const set = (rir, done, at) => ({ type: "N", rir, done, at });
  // Top set at RIR 3 against a target of 1: about next time, since the next set is a planned back-off.
  assert.equal(L.rirNudge(t, [set("3", true, "a"), set("", false)], null, false).text, "Last set: RIR 3, target 1. Next time, add a little weight or 1–2 reps.");
  // Set 3's target is 3, so RIR 3 there is on target.
  assert.equal(L.rirNudge(t, [set("1", true, "a"), set("2", true, "b"), set("3", true, "c")], null, false).tone, "good");
  // Last time: easy against every set's own target.
  const easy = { sets: [{ set_no: 1, rir: "3" }, { set_no: 2, rir: "4" }, { set_no: 3, rir: "5" }] };
  assert.equal(L.rirNudge(t, [], easy, false).text, "Last time every set had 2 or more reps to spare. Go heavier today.");
  const fine = { sets: [{ set_no: 1, rir: "3" }, { set_no: 2, rir: "3" }, { set_no: 3, rir: "5" }] };
  assert.equal(L.rirNudge(t, [], fine, false), null);
});



test("applyOps upserts sets, deletes them, and records finished sessions", () => {
  let db = { log: [], sessions: [] };
  db = L.applyOps(db, [
    { type: "set", entry_id: "x.1", instance_id: "x", exercise: "Squat", kg: "10", reps: "8" },
    { type: "set", entry_id: "x.2", instance_id: "x", exercise: "Squat", kg: "10", reps: "8" },
  ]);
  db = L.applyOps(db, [
    { type: "set", entry_id: "x.1", instance_id: "x", exercise: "Squat", kg: "12", reps: "8" },
    { type: "delete_set", entry_id: "x.2" },
    { type: "finish", instance_id: "x", session: 1, finished_at: "t" },
  ]);
  assert.equal(db.log.length, 1);
  assert.equal(db.log[0].kg, "12");
  assert.equal(db.sessions[0].finished_at, "t");
  const h = L.history(db);
  assert.equal(h.length, 1);
  assert.equal(h[0].exercises[0].sets.length, 1);
});

test("text helpers", () => {
  const t = L.toTarget({ sets: 3, reps: "8-10", target_kg: 47.5, target_rir: "2" });
  assert.equal(L.targetText(t, false), "47.5 kg × 8–10");
  assert.equal(L.targetText(t, true), "8–10 reps");
  assert.equal(L.targetText(L.toTarget({}), false), "No target");
  assert.equal(L.planLine(t), "3 × 8–10 · 47.5 kg · RIR 2");
  assert.equal(L.setText({ kg: 50, reps: 8, rir: "2" }, false), "50 kg × 8 @2");
  assert.equal(L.setText({ kg: "", reps: 15, rir: "" }, false), "15 reps");
  assert.equal(L.setText({ kg: 20, reps: "", rir: "" }, false), "20 kg");
  assert.equal(L.setText({ kg: "", reps: "", rir: "" }, true), "done");
  assert.equal(L.fmtElapsed(28_000), "0:00:28");
  assert.equal(L.fmtElapsed(3_725_000), "1:02:05");
  assert.equal(L.fmtClock(180), "3:00");
  assert.equal(L.fmtClock(0.2), "0:01");
  assert.equal(L.fmtDay("2026-10-13"), "Tue 13 Oct");
});

test("shortName drops the grip note and equipment words", () => {
  assert.equal(L.shortName("Lat Pulldown (neutral grip)"), "Lat Pulldown");
  assert.equal(L.shortName("DB Hip Thrust"), "Hip Thrust");
  assert.equal(L.shortName("Smith Machine Squat"), "Squat");
  assert.equal(L.shortName("Seated DB Shoulder Press"), "Seated Shoulder Press");
  assert.equal(L.shortName("Incline Barbell Bench Press"), "Incline Bench Press");
  assert.equal(L.shortName("Kettlebell Deadlift"), "Deadlift");
  assert.equal(L.shortName("Straight-Bar Cable Pushdown"), "Straight-Bar Cable Pushdown");
  assert.equal(L.shortName("Cable"), "Cable");
  assert.equal(L.shortName("Barbell"), "Barbell");
  assert.equal(L.shortName("Single-Leg Hip Thrust (bench, bodyweight)"), "Single-Leg Hip Thrust");
});

test("muscleSummary counts primary muscles by sets", () => {
  const items = [
    { lib: { primary_muscles: "Chest, Front Delts" }, target: { sets: 3 } },
    { lib: { primary_muscles: "chest" }, target: { sets: 2 } },
    { lib: {}, target: { sets: 3 } },
  ];
  assert.deepEqual(L.muscleSummary(items).map((m) => [m.muscle, m.exercises, m.sets]), [
    ["Chest", 2, 5],
    ["Front Delts", 1, 3],
  ]);
});

test("estimateMinutes is sensible", () => {
  const t = L.toTarget({ sets: 3, rest_sec: 90 });
  // Per exercise: 105 s to get there and set up + 3 × 35 s work + 2 rests of 90 s = 390 s.
  assert.equal(L.estimateMinutes([t, t, t, t]), 26);
  assert.equal(L.estimateMinutes([{ target: t, sides: 1 }]), 7);
  // One side at a time: twice the work, the same rest.
  assert.equal(L.estimateMinutes([{ target: t, sides: 2 }]), 8);
  // A superset's first exercise has no rest of its own (and nothing is under 5 minutes).
  assert.equal(L.estimateMinutes([L.toTarget({ sets: 3, rest_sec: 0 })]), 5);
  // Warm-ups add 2 minutes each.
  assert.equal(L.estimateMinutes([L.toTarget({ sets: 3, rest_sec: 90, warmup_sets: 1 }), t, t, t]), 28);
  // At a client's own pace.
  assert.equal(L.estimateMinutes([t, t, t, t], 1.25), 33);
});

// One workout as the app logs it: Start, then a tick per set at the given seconds from Start.
function timedWorkout(id, session, ticks, finishAfter = 20) {
  const t0 = Date.parse("2026-12-16T05:00:00Z");
  const at = (sec) => new Date(t0 + sec * 1000).toISOString();
  const log = ticks.map(([slot, exercise, type, no, sec]) => ({
    instance_id: id, entry_id: `${id}.${slot}.${type}${no}`, exercise, set_type: type, set_no: no, logged_at: at(sec),
  }));
  const end = ticks[ticks.length - 1][4] + finishAfter;
  return { log, session: { instance_id: id, session, started_at: at(0), finished_at: at(end), duration_min: Math.round(end / 60) } };
}

test("paceRatio times what was worked, not breaks or the phone left open", () => {
  const program = [["Bench", 180], ["Row", 120], ["Curl", 60]]
    .map(([exercise, rest], i) => ({ session: 1, session_name: "S1", order: i + 1, exercise, sets: 3, reps: "8-10", rest_sec: rest }));
  const groups = L.groupProgram(program);
  // Each set 30 s over its rest, each new exercise 2.5 min after the last set.
  const ticks = [];
  let t = 0;
  [["Bench", 180], ["Row", 120], ["Curl", 60]].forEach(([ex, rest], slot) => {
    for (let k = 1; k <= 3; k++) {
      t += k === 1 ? 150 : rest + 30;
      ticks.push([slot, ex, "N", k, t]);
    }
  });
  const a = timedWorkout("a", 1, ticks);
  // Model: (105 + 105 + 360) + (105 + 105 + 240) + (105 + 105 + 120) = 1350 s. Worked: 1350 + 20 to Finish.
  const one = L.paceRatio({ log: a.log, sessions: [a.session] }, groups);
  assert.equal(one.sessions, 1);
  // One workout counts half.
  assert.ok(Math.abs(one.ratio - (1 + 1370 / 1350) / 2) < 1e-9, String(one.ratio));
  // The same workout with a 30-minute break before the curls: that gap counts only up to 3 times
  // what the model expects there (7 minutes).
  const late = timedWorkout("b", 1, ticks.map((x, i) => (i >= 6 ? [...x.slice(0, 4), x[4] + 1800] : x)));
  const both = L.paceRatio({ log: [...a.log, ...late.log], sessions: [a.session, late.session] }, groups);
  assert.equal(both.sessions, 2);
  assert.ok(Math.abs(both.ratio - (1370 / 1350 + (1370 - 150 + 420) / 1350) / 2) < 1e-9, String(both.ratio));
  // Rows the coach typed in (no duration) say nothing about pace.
  assert.deepEqual(L.paceRatio({ log: a.log, sessions: [{ ...a.session, duration_min: "" }] }, groups), { ratio: 1, sessions: 0 });
  assert.deepEqual(L.paceRatio({ log: a.log, sessions: [] }, groups), { ratio: 1, sessions: 0 });
  // Too short to judge.
  const short = timedWorkout("c", 1, ticks.slice(0, 2));
  assert.deepEqual(L.paceRatio({ log: short.log, sessions: [short.session] }, groups), { ratio: 1, sessions: 0 });
});

test("paceRatio counts warm-ups as planned, so an added warm-up habit shows in the pace", () => {
  const groups = L.groupProgram([{ session: 1, session_name: "S1", order: 1, exercise: "Bench", sets: 4, reps: "6-8", rest_sec: 180 }]);
  // A warm-up the plan doesn't have, then 4 sets 3.5 min apart.
  const ticks = [[0, "Bench", "W", 1, 90], [0, "Bench", "N", 1, 220], [0, "Bench", "N", 2, 430], [0, "Bench", "N", 3, 640], [0, "Bench", "N", 4, 850]];
  const w = timedWorkout("w", 1, ticks);
  // Model as planned: 105 + 4 × 35 + 3 × 180 = 785 s. Worked: 850 + 20 = 870 s.
  const pace = L.paceRatio({ log: w.log, sessions: [w.session] }, groups);
  assert.ok(Math.abs(pace.ratio - (1 + 870 / 785) / 2) < 1e-9, String(pace.ratio));
});

const LIB = Object.fromEntries(
  [
    { exercise: "Goblet Squat", pattern: "squat", equipment: "dumbbells", primary_muscles: "Quads, Glutes", swaps: "Leg Press, Box Squat, Nonexistent" },
    { exercise: "Leg Press", pattern: "squat", equipment: "machine", primary_muscles: "Quads, Glutes" },
    { exercise: "Box Squat", pattern: "squat", equipment: "bodyweight, bench", primary_muscles: "Quads" },
    { exercise: "Barbell Squat", pattern: "squat", equipment: "barbell, rack", primary_muscles: "Quads, Glutes, Adductors" },
    { exercise: "Wall Sit", pattern: "squat", equipment: "bodyweight", primary_muscles: "Abs" },
    { exercise: "Hip Thrust", pattern: "hinge", equipment: "dumbbells, bench", primary_muscles: "Glutes" },
  ].map((e) => [L.norm(e.exercise), e]),
);

test("swap candidates: coach's picks first, then the same pattern by shared muscles", () => {
  const { picks, same } = L.swapCandidates("goblet squat", LIB);
  assert.deepEqual(picks.map((e) => e.exercise), ["Leg Press", "Box Squat"]);
  assert.deepEqual(same.map((e) => e.exercise), ["Barbell Squat", "Wall Sit"]);
});

test("swap candidates skip anything needing equipment that isn't there", () => {
  const { picks, same } = L.swapCandidates("Goblet Squat", LIB, new Set(["machine", "bench"]));
  assert.deepEqual(picks.map((e) => e.exercise), []);
  assert.deepEqual(same.map((e) => e.exercise), ["Barbell Squat", "Wall Sit"]);
  assert.deepEqual(L.swapCandidates("Unknown", LIB), { picks: [], same: [] });
});

test("swap equipment lists what the alternatives need, not bodyweight", () => {
  assert.deepEqual(L.swapEquipment("Goblet Squat", LIB), ["barbell", "bench", "dumbbells", "machine", "rack"]);
});

test("swap lists keep names that have commas inside brackets", () => {
  assert.deepEqual(L.splitNames("Glute Bridge, Single-Leg Hip Thrust (bench, bodyweight); Leg Press"), [
    "Glute Bridge", "Single-Leg Hip Thrust (bench, bodyweight)", "Leg Press",
  ]);
  const lib = Object.fromEntries([
    { exercise: "Hip Thrust", pattern: "hinge", swaps: "Single-Leg Hip Thrust (bench, bodyweight)" },
    { exercise: "Single-Leg Hip Thrust (bench, bodyweight)", pattern: "hinge" },
  ].map((e) => [L.norm(e.exercise), e]));
  assert.deepEqual(L.swapCandidates("Hip Thrust", lib).picks.map((e) => e.exercise), ["Single-Leg Hip Thrust (bench, bodyweight)"]);
});

test("exercises marked offer: false are never suggested as swaps", () => {
  const lib = { ...LIB, [L.norm("Barbell Squat")]: { ...LIB[L.norm("Barbell Squat")], offer: false } };
  const { same } = L.swapCandidates("Goblet Squat", lib);
  assert.deepEqual(same.map((e) => e.exercise), ["Wall Sit"]);
});

const ex = (rest, extra = {}) => ({ target: L.toTarget({ rest_sec: rest }), ...extra });

test("supersetOf groups exercises chained by rest 0", () => {
  const w = [ex(90), ex(0), ex(90), ex(0), ex(0), ex(60), ex(0)];
  assert.equal(L.supersetOf(w, 0), null);
  assert.deepEqual(L.supersetOf(w, 1), { from: 1, to: 2 });
  assert.deepEqual(L.supersetOf(w, 2), { from: 1, to: 2 });
  assert.deepEqual(L.supersetOf(w, 4), { from: 3, to: 5 });
  assert.equal(L.supersetOf(w, 6), null); // rest 0 on the last exercise leads nowhere
  // An exercise added during the workout never joins one.
  assert.equal(L.supersetOf([ex(0), ex(90, { added: true })], 0), null);
});

test("restFor gives a superset's first exercise the group's rest", () => {
  const w = [ex(90), ex(0), ex(75), ex(0)];
  assert.equal(L.restFor(w, 0), 90);
  assert.equal(L.restFor(w, 1), 75); // done as straight sets, the timer still runs
  assert.equal(L.restFor(w, 2), 75);
  assert.equal(L.restFor(w, 3), L.DEFAULT_REST_SEC);
});

test("liveWorkouts finds recent unfinished workouts, newest first", () => {
  const now = Date.parse("2026-10-18T01:30:00Z");
  const row = (inst, at, type = "N") => ({ instance_id: inst, logged_at: at, session: "3", session_name: "Phase 1", set_type: type });
  const db = {
    log: [
      row("a", "2026-10-18T01:00:00Z", "W"), row("a", "2026-10-18T01:20:00Z"), row("a", "2026-10-18T01:10:00Z"),
      row("b", "2026-10-18T01:25:00Z"),
      row("old", "2026-10-17T18:00:00Z"),
      row("done", "2026-10-18T01:29:00Z"),
    ],
    sessions: [{ instance_id: "done", finished_at: "2026-10-18T01:29:30Z" }],
  };
  const live = L.liveWorkouts(db, now);
  assert.deepEqual(live.map((g) => g.instance_id), ["b", "a"]);
  assert.deepEqual(live[1], { instance_id: "a", session: 3, session_name: "Phase 1", first: "2026-10-18T01:00:00Z", last: "2026-10-18T01:20:00Z", sets: 2 });
  assert.deepEqual(L.liveWorkouts(db, now, undefined, "b").map((g) => g.instance_id), ["a"]);
});

test("liveWorkout lays logged sets over the plan, swaps and additions included", () => {
  const group = L.groupProgram([
    { session: 3, session_name: "S3", order: 1, exercise: "Goblet Squat", sets: 3, reps: "10-12" },
    { session: 3, session_name: "S3", order: 2, exercise: "DB Incline Press", sets: 3, reps: "10-12" },
    { session: 3, session_name: "S3", order: 3, exercise: "Row", sets: 3, reps: "10-12" },
  ])[0];
  const r = (slot, ex, type, no, at, swapped = "") => ({ entry_id: `i.${slot}.${no}`, exercise: ex, set_type: type, set_no: no, logged_at: at, swapped_from: swapped });
  const w = L.liveWorkout(group, [
    r(0, "Goblet Squat", "N", 2, "t2"), r(0, "Goblet Squat", "W", 1, "t0"), r(0, "Goblet Squat", "N", 1, "t1"),
    r(1, "Machine Chest Press", "N", 1, "t4", "DB Incline Press"),
    r(3, "Leg Extension", "N", 1, "t5"),
  ]);
  assert.deepEqual(w.exercises.map((e) => e.name), ["Goblet Squat", "Machine Chest Press", "Row", "Leg Extension"]);
  assert.deepEqual(w.exercises[0].sets.map((x) => `${x.set_type}${x.set_no}`), ["W1", "N1", "N2"]);
  assert.equal(w.exercises[1].swappedFrom, "DB Incline Press");
  assert.equal(w.exercises[2].sets.length, 0);
  assert.equal(w.exercises[3].added, true);
  assert.equal(w.current, 3);
  assert.deepEqual(L.liveWorkout(null, []), { exercises: [], current: -1 });
});

test("closedElsewhere spots an open workout the Sheet already lists as finished", () => {
  const active = { instance_id: "abc" };
  assert.equal(L.closedElsewhere(active, [{ instance_id: "abc", finished_at: "2026-11-29T01:30:00.000Z" }]), true);
  assert.equal(L.closedElsewhere(active, [{ instance_id: "abc", finished_at: "" }]), false);
  assert.equal(L.closedElsewhere(active, [{ instance_id: "xyz", finished_at: "2026-11-29T01:30:00.000Z" }]), false);
  assert.equal(L.closedElsewhere(null, [{ instance_id: "abc", finished_at: "t" }]), false);
  assert.equal(L.closedElsewhere(active, undefined), false);
});

test("searchLibrary matches every word against name, muscles and equipment", () => {
  const lib = {
    a: { exercise: "Leg Extension", primary_muscles: "Quads", equipment: "machine" },
    b: { exercise: "Leg Press", primary_muscles: "Quads, Glutes", equipment: "machine" },
    c: { exercise: "Goblet Squat", primary_muscles: "Quads", equipment: "dumbbells" },
    d: { exercise: "Barbell Deadlift", primary_muscles: "Glutes", equipment: "barbell", offer: false },
  };
  assert.deepEqual(L.searchLibrary(lib, "").map((e) => e.exercise), ["Goblet Squat", "Leg Extension", "Leg Press"]);
  assert.deepEqual(L.searchLibrary(lib, "leg").map((e) => e.exercise), ["Leg Extension", "Leg Press"]);
  assert.deepEqual(L.searchLibrary(lib, "quads dumbbell").map((e) => e.exercise), ["Goblet Squat"]);
  assert.deepEqual(L.searchLibrary(lib, "deadlift"), []); // ruled out by the client's flags
});

test("agoText", () => {
  assert.equal(L.agoText(20e3), "just now");
  assert.equal(L.agoText(5 * 60e3), "5 min ago");
  assert.equal(L.agoText(130 * 60e3), "2 h 10 min ago");
});

test("customName tidies a typed exercise name", () => {
  assert.equal(L.customName("  Leg   Extension "), "Leg Extension");
  assert.equal(L.customName("   "), "");
  assert.equal(L.customName(null), "");
  assert.equal(L.customName("x".repeat(80)).length, 60);
});

test("planLine says per hand for two-dumbbell exercises with a target load", () => {
  const t = L.toTarget({ sets: 3, reps: "10-12", target_kg: 10, target_rir: "3" });
  assert.equal(L.planLine(t, { per_hand: true }), "3 × 10–12 · 10 kg per hand · RIR 3");
  assert.equal(L.planLine(t), "3 × 10–12 · 10 kg · RIR 3");
  assert.equal(L.planLine(L.toTarget({ sets: 3, reps: "10-12" }), { per_hand: true }), "3 × 10–12");
  assert.equal(L.planLine(L.toTarget({ sets: 3, reps: "10-12" }), { per_side: true }), "3 × 10–12 each side");
});

test("restState counts down, then counts up until the client moves on", () => {
  const rest = { endsAt: 100000, total: 90 };
  assert.deepEqual(L.restState(null, 0), { phase: "idle", running: false, remaining: 0, over: 0, total: 1 });
  const run = L.restState(rest, 40000);
  assert.equal(run.phase, "running");
  assert.equal(run.remaining, 60);
  const over = L.restState(rest, 125000);
  assert.equal(over.phase, "over");
  assert.equal(over.over, 25);
  assert.equal(over.remaining, 0);
  assert.equal(L.restState({ ...rest, seen: true }, 125000).phase, "idle", "a tap on the timer clears it");
  assert.equal(L.restState(rest, 100000 + (L.REST_OVER_MAX_SEC + 1) * 1000).phase, "idle", "goes quiet after a while");
});

test("restAlertDue fires once, only just after the end", () => {
  const rest = { endsAt: 100000, total: 90 };
  assert.equal(L.restAlertDue(rest, 99000), false, "not before the end");
  assert.equal(L.restAlertDue(rest, 100400), true);
  assert.equal(L.restAlertDue({ ...rest, fired: true }, 100400), false, "only once");
  assert.equal(L.restAlertDue(rest, 130000), false, "a phone that was locked doesn't beep late");
  assert.equal(L.restAlertDue(rest, 130000, true), true, "a page running in the background gets longer");
  assert.equal(L.restAlertDue(rest, 170000, true), false);
  assert.equal(L.restAlertDue(null, 100400), false);
});

test("fmtOver counts up in whole seconds", () => {
  assert.equal(L.fmtOver(0), "+0:00");
  assert.equal(L.fmtOver(9.9), "+0:09");
  assert.equal(L.fmtOver(83.2), "+1:23");
  assert.equal(L.fmtOver(-3), "+0:00");
});

test("swipeX follows the finger left, stops at 0 and slows past the button", () => {
  assert.equal(L.swipeX(0, -40, 88), -40);
  assert.equal(L.swipeX(0, 30, 88), 0);
  assert.equal(L.swipeX(-88, 30, 88), -58);
  assert.equal(L.swipeX(-88, 100, 88), 0);
  assert.equal(L.swipeX(0, -118, 88), -98);
});

test("swipeOpens keeps the button out past halfway or on a left flick", () => {
  assert.equal(L.swipeOpens(-50, 0, 88), true);
  assert.equal(L.swipeOpens(-30, 0, 88), false);
  assert.equal(L.swipeOpens(-20, -0.8, 88), true);
  assert.equal(L.swipeOpens(-80, 0.8, 88), false);
});

/* ---------- progression ---------- */

const T = (o) => L.toTarget({ sets: 3, reps: "6-8", target_rir: "2", ...o });
const sets = (...xs) => xs.map(([kg, reps, rir = ""]) => ({ kg, reps, rir }));

test("progressKg holds the weight when a set fell under the range", () => {
  // 60 × 6, 6, 5 at RIR 3, 3, 1 against 6-8 @3: today 6-8 @2 stays at 60, the 55 opener is ignored.
  const last = sets([55, 6, 3], [60, 6, 3], [60, 6, 3], [60, 5, 1]);
  assert.equal(L.progressKg(T({ target_kg: 57.5 }), last, T({ target_rir: "3" }), { step: 2.5 }), 60);
  assert.equal(L.progressKg(T(), last, T({ target_rir: "3" }), { step: 2.5, useRir: false }), 60);
});

test("progressKg adds weight from reps and RIR to spare", () => {
  assert.equal(L.progressKg(T(), sets([60, 8, 3], [60, 8, 3], [60, 8, 2]), T({ target_rir: "3" }), { step: 2.5 }), 62.5);
  // Lots in the tank: up to two steps, never more.
  assert.equal(L.progressKg(T(), sets([60, 8, 5], [60, 8, 5], [60, 8, 5]), T(), { step: 2.5 }), 65);
  // Right on target: hold.
  assert.equal(L.progressKg(T(), sets([60, 7, 2], [60, 7, 2], [60, 7, 2]), T(), { step: 2.5 }), 60);
  // Ground out at RIR 0: back off.
  assert.ok(L.progressKg(T(), sets([60, 7, 0], [60, 6, 0], [60, 6, 0]), T(), { step: 2.5 }) < 60);
});

test("progressKg without RIR is double progression", () => {
  const o = { step: 2.5, useRir: false };
  assert.equal(L.progressKg(T(), sets([60, 8], [60, 8], [60, 8]), T(), o), 62.5);
  assert.equal(L.progressKg(T(), sets([60, 8], [60, 7], [60, 8]), T(), o), 60);
  assert.equal(L.progressKg(T(), sets([60, 5], [60, 5], [60, 6]), T(), o), 57.5);
  // Blank RIR on a set counts as not rated.
  assert.equal(L.progressKg(T(), sets([60, 8, 3], [60, 8], [60, 8, 3]), T(), { step: 2.5 }), 62.5);
});

test("progressKg follows a new rep range and deloads", () => {
  // 8-10 → 6-8 at the same effort: heavier.
  assert.equal(L.progressKg(T(), sets([50, 9], [50, 9], [50, 9]), T({ reps: "8-10" }), { step: 2.5, useRir: false }), 52.5);
  // Deload: 90% of the last normal week, on the step grid.
  assert.equal(L.progressKg(T(), sets([60, 6, 3]), T(), { step: 2.5, deload: true }), 55);
  // Assisted and empty logs leave the plan alone; added load ignores the rep-range maths.
  assert.equal(L.progressKg(T(), sets([20, 8]), T(), { name: "Assisted Dip" }), null);
  assert.equal(L.progressKg(T(), [], T()), null);
  assert.equal(L.progressKg(T(), sets([5, 8, 4], [5, 8, 4]), T(), { name: "Weighted Pull-Up", step: 2.5 }), 7.5);
});

test("loadStep reads the equipment and the loads logged", () => {
  assert.equal(L.loadStep({ equipment: "Barbell, bench" }, [55, 60]), 2.5);
  assert.equal(L.loadStep({ equipment: "dumbbells" }, [10, 12.5, 12.5]), 2.5);
  assert.equal(L.loadStep({ equipment: "dumbbells" }, [8]), 1);
  assert.equal(L.loadStep({ equipment: "dumbbells" }, [16]), 2);
  assert.equal(L.loadStep({ equipment: "cable" }, [16.75, 18.75]), 2);
  assert.equal(L.loadStep({ equipment: "kettlebell" }, [16]), 4);
  assert.equal(L.loadStep({ equipment: "machine" }, []), 2.5);
});

test("loadStep: the coach's step_kg wins, and a stack with one load learns from the gym's others", () => {
  // step_kg (a number, or text from the Sheet) beats everything, barbells and the log included.
  assert.equal(L.loadStep({ equipment: "barbell", step_kg: 1 }, [50, 55]), 1);
  assert.equal(L.loadStep({ equipment: "machine", step_kg: "7" }, [23, 25]), 7);
  assert.equal(L.loadStep({ equipment: "machine", step_kg: "" }, [23, 25]), 2);
  // One load on this machine: the smallest jump on the client's other machines.
  assert.equal(L.loadStep({ equipment: "machine" }, [23, 23], [[21, 28, 35], [30, 44]]), 7);
  assert.equal(L.loadStep({ equipment: "machine" }, [23], [[37, 39], [9, 16]]), 2);
  // Its own log still comes first, and with nothing to learn from it's the default.
  assert.equal(L.loadStep({ equipment: "cable" }, [10, 15], [[10, 12.5]]), 5);
  assert.equal(L.loadStep({ equipment: "machine" }, [23], [[30]]), 2.5);
  // Only stacks borrow: dumbbell racks jump differently at different weights.
  assert.equal(L.loadStep({ equipment: "dumbbells" }, [16], [[10, 11]]), 2);
});

test("stackLoads collects the client's other lifts on the same kind of stack", () => {
  const library = {
    "machine chest press": { exercise: "Machine Chest Press", equipment: "machine" },
    "pec deck fly": { exercise: "Pec Deck Fly", equipment: "machine" },
    "leg press": { exercise: "Leg Press", equipment: "machine" },
    "face pull": { exercise: "Face Pull", equipment: "cable" },
    "smith machine squat": { exercise: "Smith Machine Squat", equipment: "smith machine" },
  };
  const r = (exercise, kg, set_type = "N") => ({ exercise, kg, set_type });
  const log = [
    r("Machine Chest Press", 23),
    r("Pec Deck Fly", 21), r("Pec Deck Fly", 28),
    r("Leg Press", 30, "W"), r("Leg Press", 44),
    r("Face Pull", 10), r("Face Pull", 12.5),
    r("Smith Machine Squat", 10), r("Smith Machine Squat", 12.5),
    r("Mystery Machine", 5), r("Mystery Machine", 6),
  ];
  const lib = library["machine chest press"];
  assert.deepEqual(L.stackLoads(log, "Machine Chest Press", lib, library), [[21, 28], [44]]);
  assert.deepEqual(L.stackLoads(log, "Face Pull", library["face pull"], library), []);
  assert.deepEqual(L.stackLoads(log, "Goblet Squat", { equipment: "dumbbells" }, library), []);
  assert.equal(L.stepFor("Machine Chest Press", lib, { log, exercises: library }), 7);
  assert.equal(L.stepFor("Face Pull", library["face pull"], { log, exercises: library }), 2.5);
});

test("progressTarget uses the last normal session's log and target", () => {
  const rows = [
    { session: 1, session_name: "Week 1 · Push", exercise: "Bench", sets: 3, reps: "6-8", target_kg: 55, target_rir: "3" },
    { session: 2, session_name: "Week 2 Deload · Push", exercise: "Bench", sets: 2, reps: "6-8", target_kg: 50, target_rir: "4+" },
    { session: 3, session_name: "Week 3 · Push", exercise: "Bench", sets: 3, reps: "6-8", target_kg: 57.5, target_rir: "2" },
  ];
  const d = { groups: L.groupProgram(rows), log: [] };
  const lib = { equipment: "barbell" };
  const add = (inst, session, name, kg, reps, rir, n) =>
    d.log.push({ instance_id: inst, date: `2026-12-0${session}`, session, session_name: name, exercise: "Bench", set_type: "N", set_no: n, kg, reps, rir });
  // Nothing logged: the plan stands.
  assert.equal(L.progressTarget(L.toTarget(rows[0]), "Bench", lib, d, rows[0].session_name).kg, 55);
  [1, 2, 3].forEach((n) => add("a", 1, rows[0].session_name, 60, 8, "3", n));
  add("b", 2, rows[1].session_name, 55, 6, "5", 1);
  const t = L.progressTarget(L.toTarget(rows[2]), "Bench", lib, d, rows[2].session_name);
  assert.equal(t.kg, 62.5); // from week 1's 60 × 8 @3, not the deload
  // Today a deload: 90% of week 1.
  assert.equal(L.progressTarget(L.toTarget(rows[1]), "Bench", lib, d, rows[1].session_name).kg, 55);
  // Bodyweight moves are left alone.
  assert.equal(L.progressTarget(L.toTarget(rows[2]), "Bench", { bodyweight: true }, d, rows[2].session_name).kg, 57.5);
});

test("progressTarget on a stack with one load uses the gym's step, not a made-up 2.5", () => {
  const rows = [
    { session: 1, session_name: "Week 1 · Day 1", exercise: "Machine Chest Press", sets: 3, reps: "10-12", target_kg: 23, target_rir: "2-3" },
    { session: 2, session_name: "Week 2 · Day 1", exercise: "Machine Chest Press", sets: 3, reps: "10-12", target_kg: 23, target_rir: "2-3" },
  ];
  const exercises = {
    "machine chest press": { exercise: "Machine Chest Press", equipment: "machine" },
    "lat pulldown": { exercise: "Lat Pulldown", equipment: "machine" },
  };
  const row = (exercise, kg, reps, rir, n) => ({ instance_id: "a", date: "2026-12-01", session: 1, session_name: rows[0].session_name, exercise, set_type: "N", set_no: n, kg, reps, rir });
  const log = [row("Machine Chest Press", 23, 10, "2", 1), row("Machine Chest Press", 23, 10, "0", 2), row("Machine Chest Press", 23, 10, "1", 3)];
  const today = L.toTarget(rows[1]);
  const lib = exercises["machine chest press"];
  // Alone, the 2.5 default makes 20.5, a weight a 7 kg stack doesn't have.
  assert.equal(L.progressTarget(today, "Machine Chest Press", lib, { groups: L.groupProgram(rows), log, exercises }, rows[1].session_name).kg, 20.5);
  // With the pulldown logged at 21 and 28, the step is 7 and the load holds at 23.
  log.push(row("Lat Pulldown", 21, 12, "2", 1), row("Lat Pulldown", 28, 8, "1", 2));
  assert.equal(L.progressTarget(today, "Machine Chest Press", lib, { groups: L.groupProgram(rows), log, exercises }, rows[1].session_name).kg, 23);
  // The coach's step_kg says so outright.
  const set = { ...lib, step_kg: 7 };
  assert.equal(L.progressTarget(today, "Machine Chest Press", set, { groups: L.groupProgram(rows), log: log.slice(0, 3), exercises }, rows[1].session_name).kg, 23);
});

test("a locked target_kg wins over the log; without a kg the lock does nothing", () => {
  const rows = [
    { session: 1, session_name: "Week 1 · Push", exercise: "Bench", sets: 3, reps: "6-8", target_kg: 55, target_rir: "3" },
    { session: 2, session_name: "Week 2 · Push", exercise: "Bench", sets: 3, reps: "6-8", target_kg: 50, target_rir: "3", lock_kg: true },
    { session: 3, session_name: "Week 3 · Push", exercise: "Bench", sets: 3, reps: "6-8", target_kg: "", target_rir: "3", lock_kg: "TRUE" },
  ];
  const d = { groups: L.groupProgram(rows), log: [] };
  [1, 2, 3].forEach((n) => d.log.push({ instance_id: "a", date: "2026-12-01", session: 1, session_name: rows[0].session_name, exercise: "Bench", set_type: "N", set_no: n, kg: 60, reps: 8, rir: "3" }));
  const locked = L.progressTarget(L.toTarget(rows[1]), "Bench", { equipment: "barbell" }, d, rows[1].session_name);
  assert.equal(locked.kg, 50);
  assert.equal(locked.held, "coach");
  assert.equal(L.toTarget(rows[2]).lock, false);
  assert.equal(L.progressTarget(L.toTarget(rows[2]), "Bench", { equipment: "barbell" }, d, rows[2].session_name).kg, 62.5);
});

test("a pain mark on last time's session holds the load", () => {
  const rows = [
    { session: 1, session_name: "Week 1 · Legs", exercise: "Leg Curl", sets: 3, reps: "10-12", target_kg: 40, target_rir: "3" },
    { session: 2, session_name: "Week 2 · Legs", exercise: "Leg Curl", sets: 3, reps: "10-12", target_kg: 40, target_rir: "3" },
  ];
  const d = { groups: L.groupProgram(rows), log: [], sessions: [] };
  [1, 2, 3].forEach((n) => d.log.push({ instance_id: "a", date: "2026-12-01", session: 1, session_name: rows[0].session_name, exercise: "Leg Curl", set_type: "N", set_no: n, kg: 40, reps: 12, rir: "5" }));
  const lib = { equipment: "machine" };
  // Easy last time: it goes up.
  assert.ok(L.progressTarget(L.toTarget(rows[1]), "Leg Curl", lib, d, rows[1].session_name).kg > 40);
  d.sessions.push({ instance_id: "a", finished_at: "2026-12-01T01:00:00Z", note: "Felt good overall\nLeg Curl (pain): knee again\nRow: fine" });
  const t = L.progressTarget(L.toTarget(rows[1]), "Leg Curl", lib, d, rows[1].session_name);
  assert.equal(t.kg, 40);
  assert.equal(t.held, "pain");
  // A plain note, or pain on another exercise, doesn't hold it.
  d.sessions[0].note = "Leg Curl: knee pain\nRow (pain)";
  assert.ok(L.progressTarget(L.toTarget(rows[1]), "Leg Curl", lib, d, rows[1].session_name).kg > 40);
});

test("exercise note lines carry the pain mark and read back", () => {
  assert.equal(L.exerciseNoteLine("Row", "  ", false), "");
  assert.equal(L.exerciseNoteLine("Row", "ok", false), "Row: ok");
  assert.equal(L.exerciseNoteLine("Row", "", true), "Row (pain)");
  assert.equal(L.exerciseNoteLine("DB Press (neutral grip)", "elbow", true), "DB Press (neutral grip) (pain): elbow");
  assert.ok(L.painNoted("x\nDB Press (neutral grip) (pain): elbow", "db press (neutral grip)"));
  assert.ok(L.painNoted("Row (pain)", "Row"));
  assert.ok(!L.painNoted("Rowing (pain)", "Row"));
  assert.ok(!L.painNoted("", "Row"));
});

test("a workout is stale after 3 hours with nothing ticked", () => {
  const a = {
    started_at: "2026-11-27T05:36:00.000Z",
    exercises: [{ sets: [{ done: true, at: "2026-11-27T06:10:00.000Z" }, { done: false, at: "" }] }, { sets: [{ done: true, at: "2026-11-27T06:20:00.000Z" }] }],
  };
  assert.equal(L.lastActivity(a), "2026-11-27T06:20:00.000Z");
  assert.equal(L.isStale(a, Date.parse("2026-11-27T09:00:00Z")), false);
  assert.equal(L.isStale(a, Date.parse("2026-11-27T09:21:00Z")), true);
  assert.equal(L.lastActivity({ started_at: "2026-11-27T05:36:00.000Z", exercises: [] }), "2026-11-27T05:36:00.000Z");
  assert.equal(L.isStale(null), false);
});

test("rirPrefill logs the coach's RIR for the set, the low end of a range", () => {
  assert.equal(L.rirPrefill({ rir: "2" }, 1), "2");
  assert.equal(L.rirPrefill({ rir: "1-2" }, 3), "1");
  assert.equal(L.rirPrefill({ rir: "1, 2, 3" }, 2), "2");
  assert.equal(L.rirPrefill({ rir: "1, 2, 3" }, 5), "3");
  assert.equal(L.rirPrefill({ rir: "6" }, 1), "5");
  assert.equal(L.rirPrefill({ rir: "" }, 1), "");
  assert.equal(L.rirPrefill({ rir: "hard" }, 1), "");
});

test("rirTone colours RIR 0-1 red, 2-3 yellow, 4+ green", () => {
  assert.deepEqual(["0", "1", "2", "3", "4", "5"].map(L.rirTone), ["hard", "hard", "mid", "mid", "easy", "easy"]);
  assert.equal(L.rirTone(""), "");
  assert.equal(L.rirTone("–"), "");
});
