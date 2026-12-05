// Foghorn: a deep ship or lighthouse horn (汽笛) for maritime scenes and sound novels.
// "deep" is a full-bodied harbour horn; "distant" is muffled through heavy fog.
import { biquadFilter, lowpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["deep", "distant"] as const;
type Variant = (typeof VARIANTS)[number];
const DEFAULT_HZ = 73.42; // D2
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { deep: 0.7, distant: 3.3 };

interface HornSpec {
  detune: number;
  maxHarmonics: number;
  rolloff: number;
  breath: number;
  cutoff: number;
}

const SPECS: Record<Variant, HornSpec> = {
  deep: { detune: 1.006, maxHarmonics: 12, rolloff: 0.95, breath: 0.06, cutoff: 980 },
  distant: { detune: 1.004, maxHarmonics: 7, rolloff: 1.35, breath: 0.03, cutoff: 420 },
};

function hornEnvelope(u: number): number {
  const attack = u < 0.14 ? 0.5 - 0.5 * dmath.cos((Math.PI * u) / 0.14) : 1;
  const release = u > 0.72 ? dmath.pow(dmath.cos(((Math.PI / 2) * (u - 0.72)) / 0.28), 1.4) : 1;
  return attack * release;
}

function sumReed(p1: number, p2: number, f: number, spec: HornSpec, sampleRate: number): number {
  let s = 0;
  for (let k = 1; k <= spec.maxHarmonics && partialAllowed(k * f * spec.detune, sampleRate); k++) {
    const weight = 1 / dmath.pow(k, spec.rolloff);
    s += weight * (0.6 * dmath.sin(k * p1) + 0.4 * dmath.sin(k * p2));
  }
  return s;
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const spec = SPECS[variant];
  const seconds = input.hold;
  const base = input.frequency ?? DEFAULT_HZ;
  const out = buffer(seconds, sampleRate);

  let p1 = 0;
  let p2 = 0;
  const raw = new Float64Array(out.length);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const u = t / seconds;
    const sag = u > 0.7 ? 1 - 0.035 * ((u - 0.7) / 0.3) : 1;
    const f = base * sag * (1 + 0.002 * dmath.sin(2 * Math.PI * 2.5 * t));
    const s = sumReed(p1, p2, f, spec, sampleRate);
    raw[i] = (s * 0.45 + rng.normal() * spec.breath) * hornEnvelope(u);
    p1 += (2 * Math.PI * f) / sampleRate;
    p2 += (2 * Math.PI * f * spec.detune) / sampleRate;
  }

  const shaped = biquadFilter(raw, lowpass(spec.cutoff, 0.8, sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = shaped[i] ?? 0;

  return finish(out, { attack: 0.01, endFade: 0.06, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const foghorn: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Ship / lighthouse foghorn (sound effect) for maritime scenes and sound novels. Variants "deep" (default) and "distant". Optional `pitch` sets the horn pitch (default D2); `len` sets its length (default 2.8 s).',
    pitched: false,
    pitchOptional: true,
    defaultFrequency: DEFAULT_HZ,
    duration: { defaultSeconds: 2.8, maxSeconds: 12 },
    sustained: false,
    range: { low: "C1", high: "C3" },
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
