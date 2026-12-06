// Crickets: evening insect chorus for countryside nights and Japanese sound novels ("ri-ri-ri").
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";

/** Loudness trim, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB = 2.6;

function windowEnv(u: number): number {
  const edge = 0.08;
  if (u < edge) return 0.5 - 0.5 * dmath.cos((Math.PI * u) / edge);
  if (u > 1 - edge) return 0.5 - 0.5 * dmath.cos((Math.PI * (1 - u)) / edge);
  return 1;
}

function addCricketVoice(out: Float32Array, carrierHz: number, chirpRate: number, phaseOffset: number, level: number, sampleRate: number): void {
  if (!partialAllowed(carrierHz, sampleRate)) return;
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const cycle = (t * chirpRate + phaseOffset) % 1;
    // Active chirp burst for ~48% of each cycle, modulated by fast 34 Hz stridulation pulses.
    if (cycle < 0.48) {
      const burst = dmath.sin((Math.PI * cycle) / 0.48);
      const pulse = 0.5 - 0.5 * dmath.cos(2 * Math.PI * 34 * t);
      const env = burst * pulse * pulse;
      let s = dmath.sin(phase);
      if (partialAllowed(2 * carrierHz, sampleRate)) s += 0.22 * dmath.sin(2 * phase);
      out[i] = (out[i] ?? 0) + level * env * s;
    }
    phase += (2 * Math.PI * carrierHz) / sampleRate;
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const out = buffer(input.hold, sampleRate);

  // Three crickets at slightly different pitches and rhythms for a natural night chorus.
  addCricketVoice(out, 4250 + rng.next() * 140, 1.35, rng.next(), 0.45, sampleRate);
  addCricketVoice(out, 4520 + rng.next() * 160, 1.6, rng.next(), 0.35, sampleRate);
  addCricketVoice(out, 3980 + rng.next() * 120, 1.15, rng.next(), 0.28, sampleRate);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * windowEnv(i / out.length);

  return finish(out, { attack: 0.015, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB) }, sampleRate);
}

export const crickets: Instrument = {
  descriptor: {
    kind: "sfx",
    description: "Evening cricket chorus ambience (sound effect) for rural nights and sound novels. `len` sets its length (default 4.0 s).",
    pitched: false,
    duration: { defaultSeconds: 4.0, maxSeconds: 30 },
    sustained: false,
    range: null,
    variants: [],
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
