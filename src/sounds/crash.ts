// Crash: collision impacts for vehicles, crates and wall bumps.
// "metal" is a car/machinery collision with ringing steel; "wood" is a splintering crate; "bump" is a blunt thud.
import { bandpass, highpass, lowpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addGlide, addNoise, pickVariant, vary } from "./shared.ts";

const VARIANTS = ["metal", "wood", "bump"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { metal: 1.5, wood: 4.0, bump: 3.2 };

function addDebrisScatter(out: Float32Array, sampleRate: number, rng: SynthInput["rng"]): void {
  // Brief shattering glass & small sheet-metal debris ticks (no bell-like sustained sines)
  for (let k = 0; k < 10; k++) {
    const at = 0.06 + rng.next() * 0.48;
    const decay = 0.004 + rng.next() * 0.01;
    const f = 2600 + rng.next() * 4400;
    addNoise(out, { at, decay, level: 0.22 + rng.next() * 0.2, filters: [bandpass(f, 3.2, sampleRate)] }, rng, sampleRate);
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);

  if (variant === "bump") {
    const out = buffer(0.55, sampleRate);
    addGlide(out, { from: 150, to: 52, glide: 0.04, decay: 0.12, level: 1.0 }, sampleRate);
    addNoise(out, { decay: 0.025, level: 0.45, filters: [lowpass(900, 0.7, sampleRate)] }, rng, sampleRate);
    return finish(out, { attack: 0.001, endFade: 0.03, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
  }

  if (variant === "wood") {
    const out = buffer(0.85, sampleRate);
    addGlide(out, { from: 210, to: 85, glide: 0.03, decay: 0.09, level: 0.85 }, sampleRate);
    addNoise(out, { decay: 0.04, level: 0.9, filters: [bandpass(950, 1.1, sampleRate)] }, rng, sampleRate);
    addNoise(out, { at: 0.045, decay: 0.06, level: 0.65, filters: [bandpass(1650, 1.2, sampleRate)] }, rng, sampleRate);
    addNoise(out, { at: 0.11, decay: 0.05, level: 0.35, filters: [bandpass(1200, 1.0, sampleRate)] }, rng, sampleRate);
    return finish(out, { attack: 0.001, endFade: 0.04, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
  }

  // "metal": heavy chassis impact + sheet-metal crumple bursts + shattering debris (no bell ring).
  const out = buffer(1.1, sampleRate);
  addGlide(out, { from: 125, to: 34, glide: 0.06, decay: 0.2, level: 1.05 }, sampleRate);
  addNoise(out, { decay: 0.045, level: 1.15, filters: [lowpass(1400, 0.7, sampleRate)] }, rng, sampleRate);
  addNoise(out, { at: 0.015, decay: 0.06, level: 0.95, filters: [bandpass(vary(920, 0.12, rng), 0.9, sampleRate)] }, rng, sampleRate);
  addNoise(out, { at: 0.048, decay: 0.08, level: 0.75, filters: [bandpass(vary(1850, 0.12, rng), 1.0, sampleRate)] }, rng, sampleRate);
  addNoise(out, { at: 0.09, decay: 0.11, level: 0.48, filters: [highpass(2200, 0.8, sampleRate)] }, rng, sampleRate);
  addDebrisScatter(out, sampleRate, rng);
  // Subtle asymmetric soft-clip crunch on the initial 200 ms crumple
  const crunchEnd = Math.min(out.length, Math.round(0.22 * sampleRate));
  for (let i = 0; i < crunchEnd; i++) {
    const x = (out[i] ?? 0) * 1.6;
    out[i] = x / (1 + Math.abs(x));
  }
  return finish(out, { attack: 0.001, endFade: 0.05, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const crash: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Collision crash (sound effect) for vehicles, obstacles and impacts. Variants "metal" (default, car/metal smash), "wood" (crate break) and "bump" (blunt wall thud).',
    pitched: false,
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
