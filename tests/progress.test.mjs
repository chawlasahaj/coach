import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../web/logic.js";

const db = {
  sessions: [
    { instance_id: "a", session: 1, date: "2026-12-07", finished_at: "x" },
    { instance_id: "b", session: 2, date: "2026-12-09", finished_at: "x" },
    { instance_id: "c", session: 3, date: "2026-12-10", finished_at: "" },
  ],
  log: [
    { instance_id: "a", date: "2026-12-07", exercise: "Bench", set_type: "W", set_no: 1, kg: 40, reps: 8 },
    { instance_id: "a", date: "2026-12-07", exercise: "Bench", set_type: "N", set_no: 1, kg: 60, reps: 8 },
    { instance_id: "a", date: "2026-12-07", exercise: "Bench", set_type: "N", set_no: 2, kg: 60, reps: 7 },
    { instance_id: "b", date: "2026-12-09", exercise: "Bench", set_type: "N", set_no: 1, kg: 62.5, reps: 6 },
    { instance_id: "b", date: "2026-12-09", exercise: "Plank", set_type: "N", set_no: 1, kg: "", reps: 45 },
    { instance_id: "c", date: "2026-12-10", exercise: "Bench", set_type: "N", set_no: 1, kg: 100, reps: 5 },
  ],
};

test("e1rm uses Epley and ignores unloaded or very long sets", () => {
  assert.equal(L.e1rm(60, 8), 76);
  assert.equal(L.e1rm(100, 1), 100);
  assert.equal(L.e1rm("", 10), null);
  assert.equal(L.e1rm(20, 30), null);
});

test("weekStart and blockWeek", () => {
  assert.equal(L.weekStart("2026-12-13"), "2026-12-07");
  assert.equal(L.weekStart("2026-12-07"), "2026-12-07");
  assert.equal(L.blockWeek("PPL · Week 5 Deload · Push"), 5);
  assert.equal(L.blockWeek("Phase 1 · Groundwork"), null);
});

test("progress takes top sets from finished workouts, warm-ups out by default", () => {
  const p = L.progress(db);
  const bench = p.find((x) => x.name === "Bench");
  assert.equal(bench.times, 2);
  assert.deepEqual(bench.points[0].top, { kg: 60, reps: 8 });
  assert.equal(bench.points[0].sets, 2);
  assert.deepEqual(bench.bestTop, { kg: 62.5, reps: 6 });
  assert.equal(bench.best, 76);
  const plank = p.find((x) => x.name === "Plank");
  assert.deepEqual(plank.last.top, { kg: 0, reps: 45 });
  assert.equal(L.progress(db, { warm: true }).find((x) => x.name === "Bench").points[0].sets, 3);
});

test("weeklyVolume counts working sets and kg per week", () => {
  const v = L.weeklyVolume(db, { weeks: 2, today: "2026-12-11" });
  assert.deepEqual(v[0], { week: "2026-11-30", sets: 0, kg: 0, sessions: 0 });
  assert.deepEqual(v[1], { week: "2026-12-07", sets: 4, kg: 60 * 8 + 60 * 7 + 62.5 * 6, sessions: 2 });
  assert.equal(L.weeklyVolume(db, { weeks: 1, today: "2026-12-11", warm: true })[0].sets, 5);
});

test("blockWeeks counts done sessions per block week", () => {
  const groups = [
    { session: 1, name: "Week 1 · Push" },
    { session: 2, name: "Week 1 · Pull" },
    { session: 3, name: "Week 2 · Push" },
    { session: 4, name: "Extra" },
  ];
  assert.deepEqual(L.blockWeeks(groups, db.sessions), [
    { week: 1, planned: 2, done: 2 },
    { week: 2, planned: 1, done: 0 },
  ]);
});

test("blockRows ramps sets, tapers RIR, deloads and peaks", () => {
  const t = {
    client_id: "x",
    first_session: 10,
    name: "PPL",
    days: [
      { name: "Push", exercises: [{ exercise: "Bench", sets: 3, reps: "6-8", type: "compound", rest_sec: 150, warmup_sets: 2 }, { exercise: "Fly", sets: 2, reps: "12-15", type: "isolation" }] },
      { name: "Pull", exercises: [{ exercise: "Row", sets: 3, reps: "8-10" }] },
    ],
  };
  const rows = L.blockRows(t);
  assert.equal(rows.length, 12 * 3);
  const at = (w, ex) => rows.find((r) => L.blockWeek(r.session_name) === w && r.exercise === ex);
  assert.equal(at(1, "Bench").session, 10);
  assert.equal(at(1, "Row").session, 11);
  assert.equal(at(2, "Bench").session, 12);
  assert.equal(at(1, "Bench").session_name, "PPL · Week 1 · Push");
  assert.deepEqual([at(1, "Bench").sets, at(1, "Bench").target_rir], [3, "3"]);
  assert.deepEqual([at(3, "Bench").sets, at(3, "Bench").target_rir], [4, "2"]);
  assert.deepEqual([at(9, "Bench").sets, at(9, "Bench").target_rir], [5, "1"]);
  assert.equal(at(5, "Bench").session_name, "PPL · Week 5 Deload · Push");
  assert.deepEqual([at(5, "Bench").sets, at(5, "Fly").sets, at(5, "Bench").target_rir], [2, 1, "3"]);
  assert.deepEqual([at(11, "Bench").sets, at(11, "Bench").target_rir, at(11, "Fly").target_rir], [5, "0", "1"]);
  assert.equal(at(1, "Bench").rest_sec, 150);
  assert.equal(at(1, "Fly").rest_sec, L.DEFAULT_REST_SEC);
  // RIR walks down across the build weeks without going below the floor.
  const rirs = [1, 2, 3, 4, 6, 7, 8, 9].map((w) => Number(at(w, "Row").target_rir));
  assert.deepEqual([...rirs].sort((a, b) => b - a), rirs);
  assert.equal(Math.min(...rirs), 1);
});

test("personalBests: heavier, more reps at a weight, and no-load bests", () => {
  const log = [
    { instance_id: "a", date: "2026-12-01", exercise: "Press", set_type: "W", set_no: 1, kg: 30, reps: 5 },
    { instance_id: "a", date: "2026-12-01", exercise: "Press", set_type: "N", set_no: 1, kg: 23, reps: 10 },
    { instance_id: "a", date: "2026-12-01", exercise: "Press", set_type: "N", set_no: 2, kg: 25, reps: 8 },
    { instance_id: "a", date: "2026-12-01", exercise: "Plank", set_type: "N", set_no: 1, kg: "", reps: 45 },
    { instance_id: "a", date: "2026-12-01", exercise: "Push-Up", set_type: "N", set_no: 1, kg: "", reps: 12 },
    { instance_id: "a", date: "2026-12-01", exercise: "Carry", set_type: "N", set_no: 1, kg: 12.5, reps: 30 },
    { instance_id: "a", date: "2026-12-01", exercise: "Assisted Pull-Up", set_type: "N", set_no: 1, kg: 30, reps: 5 },
    // Today's own rows, already in the log once ticked, never count against today.
    { instance_id: "t", date: "2026-12-08", exercise: "Press", set_type: "N", set_no: 1, kg: 27.5, reps: 8 },
  ];
  const opts = {
    instance: "t",
    bodyweight: (n) => n === "Push-Up",
    unit: (n) => (n === "Plank" ? "sec" : n === "Carry" ? "m" : "reps"),
  };
  const pb = (name, sets) => L.personalBests([{ name, sets }], log, opts);

  // Heavier than any working set before (the 30 kg warm-up doesn't count).
  assert.deepEqual(pb("Press", [{ kg: "27.5", reps: "8" }, { kg: "25", reps: "9" }]), [
    { name: "Press", kind: "kg", kg: 27.5, reps: 8, was: 25, unit: "reps" },
  ]);
  // More reps at 25 than ever at 25 or heavier.
  assert.deepEqual(pb("Press", [{ kg: "23", reps: "10" }, { kg: "25", reps: "9" }]), [
    { name: "Press", kind: "reps", kg: 25, reps: 9, was: 8, unit: "reps" },
  ]);
  // 11 at 23 is a best: the heavier 25 kg was only done for 8.
  assert.equal(pb("Press", [{ kg: "23", reps: "11" }])[0].was, 10);
  // A weight never used before isn't a rep best; the same as before isn't a best at all.
  assert.deepEqual(pb("Press", [{ kg: "24", reps: "12" }]), []);
  assert.deepEqual(pb("Press", [{ kg: "23", reps: "10" }, { kg: "25", reps: "8" }]), []);
  // No load: more reps, seconds or metres in one set.
  assert.deepEqual(pb("Plank", [{ kg: "", reps: "60" }]), [{ name: "Plank", kind: "reps", kg: null, reps: 60, was: 45, unit: "sec" }]);
  assert.equal(pb("Push-Up", [{ kg: "", reps: "15" }])[0].reps, 15);
  // A carry counts when it's heavier, not when it's longer at the same weight.
  assert.equal(pb("Carry", [{ kg: "15", reps: "30" }])[0].kind, "kg");
  assert.deepEqual(pb("Carry", [{ kg: "12.5", reps: "40" }]), []);
  // First time, assisted work, and load on one side only: nothing.
  assert.deepEqual(pb("Leg Press", [{ kg: "50", reps: "10" }]), []);
  assert.deepEqual(pb("Assisted Pull-Up", [{ kg: "20", reps: "8" }]), []);
  assert.deepEqual(pb("Press", [{ kg: "", reps: "20" }]), []);
});

test("bestText says what the best is and what it beat", () => {
  assert.equal(L.bestText({ kind: "kg", kg: 27.5, reps: 8, was: 25, unit: "reps" }), "27.5 kg × 8, up from 25 kg");
  assert.equal(L.bestText({ kind: "reps", kg: 25, reps: 9, was: 8, unit: "reps" }), "9 reps at 25 kg, up from 8");
  assert.equal(L.bestText({ kind: "reps", kg: null, reps: 60, was: 45, unit: "sec" }), "60 s, up from 45 s");
  assert.equal(L.bestText({ kind: "reps", kg: null, reps: 15, was: 12, unit: "reps" }), "15 reps, up from 12 reps");
  assert.equal(L.bestText({ kind: "kg", kg: 15, reps: 30, was: 12.5, unit: "m" }), "15 kg for 30 m, up from 12.5 kg");
});
