// Thunder: storm claps and rolling rumbles for dramatic scenes and sound novels.
// "rumble" is distant rolling thunder; "crack" opens with a sharp lightning strike.
import { bandpass, sweptFilter } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addNoise, pickVariant } from "./shared.ts";

const VARIANTS = ["rumble", "crack"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { rumble: 11.7, crack: 8.0 };

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const crack = variant === "crack";
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  // Rolling thunder envelope: several overlapping surges of filtered low noise.
  const peaks = [
    { at: crack ? 0.04 : 0.14, width: 0.22, amp: 1.0 },
    { at: crack ? 0.28 : 0.42, width: 0.35, amp: 0.72 },
    { at: crack ? 0.6 : 0.72, width: 0.48, amp: 0.42 },
  ];

  const raw = Float64Array.from({ length: out.length }, (_, i) => {
    const u = i / out.length;
    let env = 0;
    for (const p of peaks) {
      const d = (u - p.at) / p.width;
      env += p.amp * dmath.exp(-d * d * 2.5);
    }
    // Overall fade toward the tail.
    env *= dmath.exp(-2.2 * u);
    return rng.normal() * env;
  });

  const rumble = sweptFilter(raw, "lowpass", (t) => (crack ? 420 : 280) * dmath.exp(-t / (seconds * 0.55)) + 75, 0.85, sampleRate);
  for (let i = 0; i < out.length; i++) out[i] = (rumble[i] ?? 0) * 1.1;

  if (crack) {
    // Sharp close-range lightning snap right at the start.
    addNoise(out, { decay: 0.035, level: 0.9, filters: [bandpass(1900, 0.7, sampleRate)] }, rng, sampleRate);
    addNoise(out, { at: 0.025, decay: 0.09, level: 0.55, filters: [bandpass(750, 0.8, sampleRate)] }, rng, sampleRate);
  }

  return finish(out, { attack: 0.002, endFade: 0.1, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const thunder: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Thunder (sound effect) for storms and dramatic reveals. Variants "rumble" (default, distant) and "crack" (close lightning strike). `len` sets its length (default 3.2 s).',
    pitched: false,
    duration: { defaultSeconds: 3.2, maxSeconds: 16 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: false,
  },
  synthesize,
};
