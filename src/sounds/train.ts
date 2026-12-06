// Train: commuter & express rail sounds for travel and Tokyo sound-novel scenes. "pass" is a
// train rattling past on steel rails (gatan-goton clack + rushing air); "horn" is a dual-tone
// air horn echoing from an approaching train.
import { bandpass, biquadFilter, lowpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addNoise, pickVariant, vary } from "./shared.ts";

const VARIANTS = ["pass", "horn"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { pass: 10.0, horn: -1.2 };

function renderPass(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const n = out.length;
  // Low rolling rumble + wind rush with gradual approach/recede arc
  const raw = Float64Array.from({ length: n }, () => rng.normal());
  const rumble = biquadFilter(raw, lowpass(190, 0.8, sampleRate));
  const rush = biquadFilter(raw, bandpass(680, 0.7, sampleRate));
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const u = Math.min(1, t / Math.max(0.2, seconds));
    const arc = dmath.sin(Math.PI * u);
    const env = 0.25 + 0.75 * arc * arc;
    out[i] = (out[i] ?? 0) + env * (0.55 * (rumble[i] ?? 0) + 0.35 * (rush[i] ?? 0));
  }
  // Rhythmic rail-joint clacks: "gatan-goton" double-beat every ~0.58s
  const beat = vary(0.58, 0.06, rng);
  for (let t = 0.1; t < seconds - 0.15; t += beat) {
    const u = t / Math.max(0.2, seconds);
    const gain = 0.3 + 0.7 * dmath.sin(Math.PI * u);
    addNoise(out, { at: t, decay: 0.022, level: 0.65 * gain, filters: [bandpass(420, 2.2, sampleRate)] }, rng, sampleRate);
    addNoise(out, { at: t + 0.11, decay: 0.025, level: 0.55 * gain, filters: [bandpass(360, 2.0, sampleRate)] }, rng, sampleRate);
  }
}

function renderHorn(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  // Dual-tone Japanese commuter train air horn (minor third / fourth interval, warm brassy harmonics)
  const f1 = vary(349.2, 0.03, rng);
  const f2 = f1 * 1.26;
  const dur = Math.min(seconds, 1.4);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    if (t > dur + 0.45) break;
    const attack = 1 - dmath.exp(-t / 0.045);
    const release = t <= dur ? 1 : dmath.exp(-(t - dur) / 0.14);
    const env = attack * release;
    let s = 0;
    for (let h = 1; h <= 7; h++) {
      const w = 1 / (h * 0.9);
      if (partialAllowed(f1 * h, sampleRate)) s += w * dmath.sin(2 * Math.PI * f1 * h * t);
      if (partialAllowed(f2 * h, sampleRate)) s += 0.85 * w * dmath.sin(2 * Math.PI * f2 * h * t);
    }
    out[i] = (out[i] ?? 0) + 0.22 * env * s;
  }
  addNoise(out, { decay: dur * 0.5, level: 0.06, filters: [bandpass(900, 1.5, sampleRate)] }, rng, sampleRate);
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);
  if (variant === "pass") renderPass(out, seconds, sampleRate, rng);
  else renderHorn(out, seconds, sampleRate, rng);
  return finish(out, { attack: 0.005, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const train: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Rail & train cues (sound effect) for travel and city scenes. Variants "pass" (default, rhythmic gatan-goton clack & rumble) and "horn" (dual-tone commuter air horn). `len` sets its length (default 3.0 s).',
    pitched: false,
    duration: { defaultSeconds: 3.0, maxSeconds: 12 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
