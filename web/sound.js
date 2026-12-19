// The "rest's up" chime.
//
// Phone and iPad speakers lose the bass and do best from about 1 to 4 kHz, which is also where
// ears are most sensitive and gym music is thinnest. So the notes sit at 1 to 1.6 kHz (high
// enough for a small speaker, low enough for older ears, which lose the top end first), with a
// touch of the third harmonic: that adds some edge and flattens the wave's peaks, so more of it
// fits under full volume. Each note plays near full scale for long enough to sound loud.
// Three rising notes, twice over.

export const CHIME_PEAK = 0.95; // of full scale: as loud as it goes without clipping
const HARMONICS = [0, 1, 0, 0.3]; // amplitude of each harmonic, fundamental first (index 0 is DC)
const NOTES = [1047, 1319, 1568]; // C6, E6, G6
const NOTE_SEC = 0.22;
const STEP_SEC = 0.28; // note to note
const ROUND_SEC = 1.3; // first round to second
const ATTACK_SEC = 0.006;
const FADE_SEC = 0.08;

// When each note starts (seconds from the first) and its pitch.
export const CHIME_NOTES = [0, ROUND_SEC].flatMap((round) => NOTES.map((hz, i) => ({ at: round + i * STEP_SEC, hz, sec: NOTE_SEC })));
export const CHIME_SEC = Math.max(...CHIME_NOTES.map((n) => n.at + n.sec));

// Plays the chime on an AudioContext (or an OfflineAudioContext, to measure it) starting at `when`.
export function chime(ctx, when = ctx.currentTime, out = ctx.destination) {
  const imag = new Float32Array(HARMONICS);
  // A periodic wave is scaled so its peak is 1, so CHIME_PEAK is the real peak whatever the harmonics.
  const wave = ctx.createPeriodicWave(new Float32Array(imag.length), imag);
  for (const n of CHIME_NOTES) {
    const t = when + n.at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.setPeriodicWave(wave);
    o.frequency.value = n.hz;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(CHIME_PEAK, t + ATTACK_SEC);
    g.gain.setValueAtTime(CHIME_PEAK, t + n.sec - FADE_SEC);
    g.gain.exponentialRampToValueAtTime(0.001, t + n.sec);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + n.sec + 0.01);
  }
  return when + CHIME_SEC;
}
