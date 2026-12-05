// Rain: steady rainfall ambience with seeded raindrop patter.
// "light" is gentle drizzle; "heavy" is a dense downpour.
import { bandpass, biquadFilter, highpass, lowpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["light", "heavy"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { light: -1.3, heavy: -6.0 };

function windowEnv(u: number): number {
  const edge = 0.1;
  if (u < edge) return 0.5 - 0.5 * dmath.cos((Math.PI * u) / edge);
  if (u > 1 - edge) return 0.5 - 0.5 * dmath.cos((Math.PI * (1 - u)) / edge);
  return 1;
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const heavy = variant === "heavy";
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  // Steady rainfall hiss: shaped broadband noise.
  const raw = Float64Array.from({ length: out.length }, () => rng.normal());
  const shaped = biquadFilter(biquadFilter(raw, highpass(heavy ? 450 : 900, 0.7, sampleRate)), lowpass(heavy ? 6800 : 5200, 0.7, sampleRate));

  // Add scattered individual raindrop micro-taps on top of the hiss.
  const drops = Math.max(8, Math.round(seconds * (heavy ? 55 : 22)));
  const taps = new Float64Array(out.length);
  for (let d = 0; d < drops; d++) {
    const start = Math.floor(rng.next() * Math.max(1, out.length - Math.round(0.02 * sampleRate)));
    const len = Math.round((0.004 + rng.next() * 0.006) * sampleRate);
    const amp = (heavy ? 0.55 : 0.7) * (0.4 + 0.6 * rng.next());
    for (let j = 0; j < len && start + j < out.length; j++) {
      const env = dmath.exp(-j / (0.0018 * sampleRate));
      taps[start + j] = (taps[start + j] ?? 0) + rng.normal() * amp * env;
    }
  }
  const filteredTaps = biquadFilter(taps, bandpass(heavy ? 2400 : 3200, 1.2, sampleRate));

  for (let i = 0; i < out.length; i++) {
    const env = windowEnv(i / out.length);
    const steady = (shaped[i] ?? 0) * (heavy ? 0.65 : 0.45);
    out[i] = (steady + (filteredTaps[i] ?? 0) * 0.9) * env;
  }

  return finish(out, { attack: 0.02, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const rain: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Rain ambience (sound effect) with steady hiss and raindrop patter. Variants "light" (default) and "heavy". `len` sets its length (default 3.0 s).',
    pitched: false,
    duration: { defaultSeconds: 3.0, maxSeconds: 30 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
