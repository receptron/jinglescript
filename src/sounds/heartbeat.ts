// Heartbeat: rhythmic "lub-dub" pulse for suspense, horror and low-health tension.
// "calm" beats steadily around 65 BPM; "tense" races around 115 BPM.
import { biquadFilter, highpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addGlide, pickVariant } from "./shared.ts";

const VARIANTS = ["calm", "tense"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { calm: 5.8, tense: 3.9 };

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const tense = variant === "tense";
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  const period = tense ? 0.52 : 0.92;
  const gap = tense ? 0.16 : 0.23;
  let t = 0.04;
  while (t < seconds - gap - 0.12) {
    // First beat ("lub"): deeper and fuller.
    addGlide(out, { at: t, from: tense ? 68 : 60, to: 34, glide: 0.04, decay: 0.09, level: 1.0 }, sampleRate);
    // Second beat ("dub"): slightly higher and shorter.
    addGlide(out, { at: t + gap, from: tense ? 82 : 72, to: 42, glide: 0.03, decay: 0.07, level: 0.72 }, sampleRate);
    t += period;
  }

  // Strip sub-audible DC from fast decaying low glides.
  const clean = biquadFilter(out, highpass(20, 0.7, sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = clean[i] ?? 0;

  return finish(out, { attack: 0.002, endFade: 0.05, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const heartbeat: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Heartbeat pulse (sound effect) for suspense, horror and low-health warnings. Variants "calm" (default, ~65 BPM) and "tense" (~115 BPM). `len` sets its length (default 2.5 s).',
    pitched: false,
    duration: { defaultSeconds: 2.5, maxSeconds: 16 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
