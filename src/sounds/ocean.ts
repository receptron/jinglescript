// Ocean: rolling waves and receding foam for harbours, beaches and sound novels.
// "gentle" is calm lapping water; "surf" is heavy crashing breakers.
import { sweptFilter } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["gentle", "surf"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { gentle: 6.8, surf: 4.4 };

/** Smooth bell over [0, 1] so the ambient swell fades in and out cleanly. */
function windowEnv(u: number): number {
  const edge = 0.12;
  if (u < edge) return 0.5 - 0.5 * dmath.cos((Math.PI * u) / edge);
  if (u > 1 - edge) return 0.5 - 0.5 * dmath.cos((Math.PI * (1 - u)) / edge);
  return 1;
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const surf = variant === "surf";
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  // Slow organic wave cycle (roughly one roll every ~3.6 s for gentle, ~3.0 s for surf).
  const period = surf ? 3.0 : 3.6;
  const phaseOffset = rng.next() * 2 * Math.PI;
  const waveAt = (t: number): number => {
    const w1 = 0.5 - 0.5 * dmath.cos((2 * Math.PI * t) / period + phaseOffset);
    const w2 = 0.5 - 0.5 * dmath.cos((2 * Math.PI * t) / (period * 1.63) + phaseOffset * 0.5);
    return 0.72 * w1 + 0.28 * w2;
  };

  // Base white noise stream, split into deep water swell and higher foam hiss.
  const noiseA = Float64Array.from({ length: out.length }, () => rng.normal());
  const noiseB = Float64Array.from({ length: out.length }, () => rng.normal());

  const body = sweptFilter(noiseA, "lowpass", (t) => (surf ? 180 + 780 * dmath.pow(waveAt(t), 1.4) : 160 + 460 * waveAt(t)), 0.75, sampleRate);
  const foam = sweptFilter(noiseB, "bandpass", (t) => (surf ? 900 + 2200 * dmath.pow(waveAt(t), 1.8) : 700 + 1300 * waveAt(t)), 0.9, sampleRate);

  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const w = waveAt(t);
    const env = windowEnv(i / out.length);
    const bodyAmp = 0.45 + 0.55 * w;
    const foamAmp = (surf ? 0.55 : 0.3) * dmath.pow(w, surf ? 2.0 : 1.5);
    out[i] = ((body[i] ?? 0) * bodyAmp + (foam[i] ?? 0) * foamAmp) * env;
  }

  return finish(out, { attack: 0.02, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const ocean: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Ocean waves ambience (sound effect) for harbours, beaches and sound novels. Variants "gentle" (default) and "surf". `len` sets its length (default 4.0 s).',
    pitched: false,
    duration: { defaultSeconds: 4.0, maxSeconds: 30 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
