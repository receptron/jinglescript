// Horror: atmospheric dread and jump-scare cues for mystery, dungeon, and thriller scenes.
// "eerie" is a ghostly detuned spectral shimmer with slow pitch drift; "stinger" is a sudden
// discordant metallic screech shock hit.
import { bandpass, highpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addGlide, addNoise, pickVariant, vary } from "./shared.ts";

const VARIANTS = ["eerie", "stinger"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { eerie: -2.7, stinger: 0.5 };

function renderEerie(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  // Dissonant minor-second / tritone ghostly cluster with slow pitch drift
  const freqs = [vary(220, 0.03, rng), vary(233.1, 0.03, rng), vary(311.1, 0.03, rng), vary(622.3, 0.03, rng)];
  const phases = [0, 0, 0, 0];
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const attack = 1 - dmath.exp(-t / 0.45);
    const release = t <= seconds ? 1 : dmath.exp(-(t - seconds) / 0.55);
    const env = attack * release;
    let s = 0;
    for (let k = 0; k < freqs.length; k++) {
      const drift = 1 + 0.014 * dmath.sin(2 * Math.PI * (0.31 + k * 0.13) * t + k);
      const f = (freqs[k] ?? 220) * drift;
      phases[k] = (phases[k] ?? 0) + (2 * Math.PI * f) / sampleRate;
      const amp = k === 3 ? 0.18 : 0.3;
      s += amp * dmath.sin(phases[k] ?? 0);
    }
    out[i] = (out[i] ?? 0) + env * s;
  }
  addNoise(out, { decay: seconds * 0.85, level: 0.12, filters: [bandpass(1100, 4.5, sampleRate)] }, rng, sampleRate);
}

function renderStinger(out: Float32Array, sampleRate: number, rng: SynthInput["rng"]): void {
  // Low boom + sudden discordant bowing screech cluster
  addGlide(out, { from: 130, to: 38, glide: 0.08, decay: 0.35, level: 0.7 }, sampleRate);
  addNoise(out, { decay: 0.18, level: 0.45, filters: [highpass(1800, 0.8, sampleRate)] }, rng, sampleRate);
  const cluster = [vary(740, 0.04, rng), vary(784, 0.04, rng), vary(1108, 0.04, rng), vary(1568, 0.04, rng)];
  const phases = [0, 0, 0, 0];
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    if (t > 1.4) break;
    const env = (1 - dmath.exp(-t / 0.008)) * dmath.exp(-t / 0.42);
    const bend = 1 + 0.06 * dmath.exp(-t / 0.25);
    let s = 0;
    for (let k = 0; k < cluster.length; k++) {
      const f = (cluster[k] ?? 740) * bend;
      phases[k] = (phases[k] ?? 0) + (2 * Math.PI * f) / sampleRate;
      const p = phases[k] ?? 0;
      s += 0.24 * (dmath.sin(p) + 0.45 * dmath.sin(2 * p));
    }
    out[i] = (out[i] ?? 0) + env * s;
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);
  if (variant === "eerie") renderEerie(out, seconds, sampleRate, rng);
  else renderStinger(out, sampleRate, rng);
  return finish(out, { attack: 0.003, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const horror: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Horror & mystery cues (sound effect). Variants "eerie" (default, ghostly drifting dissonant pad) and "stinger" (sudden discordant shock hit). `len` sets its length (default 2.5 s).',
    pitched: false,
    duration: { defaultSeconds: 2.5, maxSeconds: 12 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
