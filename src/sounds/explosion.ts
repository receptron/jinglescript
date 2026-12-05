// Explosion: a blast with a sub-bass shockwave, mid-band crackle and a dark rumbling tail.
// "small" is a barrel or grenade pop; "large" is a deep, lingering detonation.
import { bandpass, lowpass, sweptFilter } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addGlide, addNoise, pickVariant } from "./shared.ts";

const VARIANTS = ["small", "large"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { small: 2.8, large: 3.5 };

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const large = variant === "large";
  const seconds = large ? 2.6 : 1.3;
  const out = buffer(seconds, sampleRate);

  // Initial shockwave thump: drops rapidly into sub-bass.
  addGlide(out, { from: large ? 95 : 130, to: large ? 24 : 36, glide: large ? 0.16 : 0.09, decay: large ? 0.75 : 0.38, level: 0.9 }, sampleRate);
  // Sharp initial crack.
  addNoise(out, { decay: large ? 0.04 : 0.025, level: 0.85, filters: [bandpass(large ? 1600 : 2200, 0.9, sampleRate)] }, rng, sampleRate);

  // Sweeping low-pass rumble tail with subtle crackle modulation.
  const raw = Float64Array.from({ length: out.length }, (_, i) => {
    const t = i / sampleRate;
    const env = dmath.exp(-t / (large ? 0.65 : 0.3));
    const flutter = 0.75 + 0.25 * dmath.sin(2 * Math.PI * (large ? 9 : 14) * t + 0.7 * dmath.sin(2 * Math.PI * 3.1 * t));
    return rng.normal() * env * flutter;
  });
  const rumble = sweptFilter(raw, "lowpass", (t) => (large ? 1400 : 1800) * dmath.exp(-t / (large ? 0.5 : 0.25)) + (large ? 140 : 200), 0.85, sampleRate);
  for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) + 0.75 * (rumble[i] ?? 0);

  // Secondary debris crackle just after the blast.
  addNoise(
    out,
    { at: large ? 0.06 : 0.03, decay: large ? 0.28 : 0.12, level: 0.35, filters: [lowpass(large ? 2400 : 3200, 0.7, sampleRate)] },
    rng,
    sampleRate,
  );

  return finish(out, { attack: 0.001, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const explosion: Instrument = {
  descriptor: {
    kind: "sfx",
    description: 'Explosion blast (sound effect) with shockwave and rumbling tail. Variants "small" (default, ~1.3 s) and "large" (~2.6 s).',
    pitched: false,
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
