// Jump: a rising pitch sweep for leaps, hops and springs. "arcade" uses crisp band-limited odd
// harmonics; "soft" is a rounder sine-like hop. Optional `pitch` sets the starting note.
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["arcade", "soft"] as const;
type Variant = (typeof VARIANTS)[number];
const DEFAULT_START_HZ = 260;
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity. */
const LEVEL_DB: Record<Variant, number> = { arcade: 0.4, soft: -0.9 };

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const start = input.frequency ?? DEFAULT_START_HZ;
  const ratio = variant === "arcade" ? 2.6 : 2.1;
  const out = buffer(seconds, sampleRate);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const u = t / seconds;
    // Fast initial upward flick that settles smoothly toward the top.
    const f = start * dmath.pow(ratio, 1 - dmath.exp(-3.5 * u));
    const env = dmath.exp(-2.4 * u);
    let s = 0;
    if (variant === "arcade") {
      for (let k = 1; k <= 11 && partialAllowed(k * f, sampleRate); k += 2) {
        s += dmath.sin(k * phase) / k;
      }
      s *= 0.65;
    } else {
      s = dmath.sin(phase);
      if (partialAllowed(2 * f, sampleRate)) s += 0.2 * dmath.sin(2 * phase);
      s *= 0.85;
    }
    out[i] = s * env;
    phase += (2 * Math.PI * f) / sampleRate;
  }
  return finish(out, { attack: 0.002, endFade: 0.015, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const jump: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Jump / hop sweep (sound effect): a rising pitch for leaps and springs. Variants "arcade" (default) and "soft". Optional `pitch` sets where it starts (default about C4); `len` sets its length (default 0.22 s).',
    pitched: false,
    pitchOptional: true,
    defaultFrequency: DEFAULT_START_HZ,
    duration: { defaultSeconds: 0.22 },
    sustained: false,
    range: { low: "C3", high: "C6" },
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
