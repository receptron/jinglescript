// Stream: babbling brook and rushing waterfall for nature scenes and sound novels.
// "brook" pairs wandering filtered water flow with subtle micro-droplets; "waterfall" is a fuller cascade.
import { biquadFilter, highpass, lowpass, sweptFilter } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["brook", "waterfall"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { brook: 8.1, waterfall: -0.6 };

function windowEnv(u: number): number {
  const edge = 0.1;
  if (u < edge) return 0.5 - 0.5 * dmath.cos((Math.PI * u) / edge);
  if (u > 1 - edge) return 0.5 - 0.5 * dmath.cos((Math.PI * (1 - u)) / edge);
  return 1;
}

function addBubbles(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  // Ultra-soft, tiny water droplets blended gently into the warm flow (no loud plops).
  const count = Math.max(12, Math.round(seconds * 16));
  for (let b = 0; b < count; b++) {
    const start = Math.floor(rng.next() * Math.max(1, out.length - Math.round(0.03 * sampleRate)));
    const dur = 0.01 + rng.next() * 0.016;
    const len = Math.round(dur * sampleRate);
    const f0 = 480 + rng.next() * 680;
    const rise = 1.15 + rng.next() * 0.2;
    const amp = 0.008 + rng.next() * 0.014;
    let phase = 0;
    for (let j = 0; j < len && start + j < out.length; j++) {
      const u = j / len;
      const f = f0 * dmath.pow(rise, u);
      const env = dmath.sin(Math.PI * u) * dmath.exp(-2.4 * u);
      out[start + j] = (out[start + j] ?? 0) + amp * env * dmath.sin(phase);
      phase += (2 * Math.PI * f) / sampleRate;
    }
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const cascade = variant === "waterfall";
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  const rawA = Float64Array.from({ length: out.length }, () => rng.normal());
  const rawB = Float64Array.from({ length: out.length }, () => rng.normal());
  const p = rng.next() * 2 * Math.PI;

  if (cascade) {
    const deep = biquadFilter(rawA, lowpass(520, 0.7, sampleRate));
    const spray = biquadFilter(biquadFilter(rawB, highpass(700, 0.7, sampleRate)), lowpass(5500, 0.7, sampleRate));
    for (let i = 0; i < out.length; i++) {
      const swell = 0.85 + 0.15 * dmath.sin(2 * Math.PI * 0.45 * (i / sampleRate) + p);
      out[i] = ((deep[i] ?? 0) * 0.75 + (spray[i] ?? 0) * 0.45) * swell * windowEnv(i / out.length);
    }
  } else {
    // Warm, velvety, low-mid babbling brook (minimal harsh high-mids so it feels soft and peaceful).
    const driftRaw = Float64Array.from({ length: out.length }, () => rng.normal());
    const drift = biquadFilter(driftRaw, lowpass(0.7, 0.7, sampleRate));
    const warmBed = biquadFilter(biquadFilter(rawA, highpass(160, 0.7, sampleRate)), lowpass(680, 0.7, sampleRate));
    const flow = sweptFilter(
      rawB,
      "bandpass",
      (t) => {
        const idx = Math.min(drift.length - 1, Math.floor(t * sampleRate));
        return Math.max(320, Math.min(820, 520 + 1600 * (drift[idx] ?? 0)));
      },
      0.8,
      sampleRate,
    );
    for (let i = 0; i < out.length; i++) {
      const ripple = Math.max(0.55, 0.8 + 3.0 * (drift[i] ?? 0));
      out[i] = ((warmBed[i] ?? 0) * 0.65 + (flow[i] ?? 0) * 0.28) * ripple * windowEnv(i / out.length);
    }
    addBubbles(out, seconds, sampleRate, rng);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) * windowEnv(i / out.length);
  }

  return finish(out, { attack: 0.02, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const stream: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Running water ambience (sound effect) for countryside scenes and sound novels. Variants "brook" (default, steady river flow / 川の流れ) and "waterfall". `len` sets its length (default 4.0 s).',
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
