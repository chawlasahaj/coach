import { test } from "node:test";
import assert from "node:assert/strict";
import { chime, CHIME_NOTES, CHIME_PEAK, CHIME_SEC } from "../web/sound.js";

// Just enough of an AudioContext to see what the chime schedules.
function fakeCtx() {
  const ctx = { currentTime: 10, destination: {}, oscillators: [], gains: [] };
  const param = () => ({ value: 0, events: [], setValueAtTime(v, t) { this.events.push(["set", v, t]); }, linearRampToValueAtTime(v, t) { this.events.push(["lin", v, t]); }, exponentialRampToValueAtTime(v, t) { this.events.push(["exp", v, t]); } });
  ctx.createPeriodicWave = (real, imag) => ({ real, imag });
  ctx.createOscillator = () => {
    const o = { frequency: param(), connect: (n) => n, setPeriodicWave(w) { this.wave = w; }, start(t) { this.from = t; }, stop(t) { this.to = t; } };
    ctx.oscillators.push(o);
    return o;
  };
  ctx.createGain = () => {
    const g = { gain: param(), connect: (n) => n };
    ctx.gains.push(g);
    return g;
  };
  return ctx;
}

test("the chime is three rising notes, twice, one at a time", () => {
  const ctx = fakeCtx();
  const end = chime(ctx);
  assert.deepEqual(ctx.oscillators.map((o) => o.frequency.value), [1047, 1319, 1568, 1047, 1319, 1568]);
  for (let i = 1; i < ctx.oscillators.length; i++) assert.ok(ctx.oscillators[i].from >= ctx.oscillators[i - 1].to, "notes don't overlap");
  assert.equal(ctx.oscillators[0].from, 10, "starts now");
  assert.ok(end - 10 === CHIME_SEC && CHIME_SEC < 3, "over in under 3 seconds");
  assert.equal(CHIME_NOTES.length, 6);
});

test("the chime stays under full scale and starts and ends at silence", () => {
  const ctx = fakeCtx();
  chime(ctx);
  assert.ok(CHIME_PEAK > 0.9 && CHIME_PEAK < 1, "near full volume without clipping");
  for (const g of ctx.gains) {
    const vals = g.gain.events.map((e) => e[1]);
    assert.ok(Math.max(...vals) <= CHIME_PEAK);
    assert.equal(vals[0], 0, "no click at the start");
    assert.ok(vals[vals.length - 1] <= 0.001, "fades out");
  }
});
