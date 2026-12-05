// Wind: drifting air and storm gusts for outdoor scenes, caves and sound novels.
// "breeze" is soft air; "gale" is heavy rushing wind; "howl" adds an eerie resonant whistle.
import { sweptFilter } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["breeze", "gale", "howl"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { breeze: 4.6, gale: 0.3, howl: 4.7 };

interface WindSpec {
  mainBase: number;
  mainSpan: number;
  mainQ: number;
  upperBase: number;
  upperSpan: number;
  upperQ: number;
  upperWeight: number;
}

const SPECS: Record<Variant, WindSpec> = {
  breeze: { mainBase: 350, mainSpan: 450, mainQ: 1.6, upperBase: 900, upperSpan: 700, upperQ: 1.4, upperWeight: 0.25 },
  gale: { mainBase: 240, mainSpan: 960, mainQ: 1.1, upperBase: 750, upperSpan: 1400, upperQ: 1.4, upperWeight: 0.45 },
  howl: { mainBase: 280, mainSpan: 620, mainQ: 1.6, upperBase: 520, upperSpan: 540, upperQ: 10.0, upperWeight: 0.65 },
};

function windowEnv(u: number): number {
  const edge = 0.14;
  if (u < edge) return 0.5 - 0.5 * dmath.cos((Math.PI * u) / edge);
  if (u > 1 - edge) return 0.5 - 0.5 * dmath.cos((Math.PI * (1 - u)) / edge);
  return 1;
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const spec = SPECS[variant];
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  const p1 = rng.next() * 2 * Math.PI;
  const p2 = rng.next() * 2 * Math.PI;
  const gust = (t: number): number => {
    const a = 0.5 + 0.5 * dmath.sin(2 * Math.PI * 0.31 * t + p1);
    const b = 0.5 + 0.5 * dmath.sin(2 * Math.PI * 0.53 * t + p2);
    return 0.65 * a + 0.35 * b;
  };

  const n1 = Float64Array.from({ length: out.length }, () => rng.normal());
  const n2 = Float64Array.from({ length: out.length }, () => rng.normal());

  const main = sweptFilter(n1, "bandpass", (t) => spec.mainBase + spec.mainSpan * gust(t), spec.mainQ, sampleRate);
  const upper = sweptFilter(n2, "bandpass", (t) => spec.upperBase + spec.upperSpan * gust(t), spec.upperQ, sampleRate);

  for (let i = 0; i < out.length; i++) {
    const g = gust(i / sampleRate);
    const env = windowEnv(i / out.length);
    const amp = 0.4 + 0.6 * g;
    out[i] = ((main[i] ?? 0) + (upper[i] ?? 0) * spec.upperWeight) * amp * env;
  }

  return finish(out, { attack: 0.02, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const wind: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Wind ambience (sound effect) for outdoors, storms and sound novels. Variants "breeze" (default), "gale" and "howl". `len` sets its length (default 3.0 s).',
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
