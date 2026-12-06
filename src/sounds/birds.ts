// Birds: iconic morning bird calls for urban and rural scenes in games and sound novels.
// "crow" is a Tokyo morning crow ("kaa, kaa"); "kite" is a coastal/countryside black kite
// ("pi-hyororo"); "sparrow" is light morning chirping.
import { bandpass, biquadFilter } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["crow", "kite", "sparrow"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { crow: 6.4, kite: -6.5, sparrow: -0.3 };

function addCrowCaw(buf: Float64Array, startSec: number, durSec: number, baseHz: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const start = Math.round(startSec * sampleRate);
  const len = Math.round(durSec * sampleRate);
  let phase = 0;
  let subPhase = 0;
  const gritHz = 38 + rng.next() * 14;
  for (let j = 0; j < len && start + j < buf.length; j++) {
    const u = j / len;
    const t = j / sampleRate;
    // Abrupt nasal onset, sustained harsh plateau, then pitch drop at the end ("KAAa-").
    const attack = u < 0.06 ? u / 0.06 : 1;
    const release = u > 0.78 ? (1 - u) / 0.22 : 1;
    const env = attack * release;
    const pitchCurve = u < 0.35 ? 0.94 + 0.1 * (u / 0.35) : 1.04 - 0.22 * ((u - 0.35) / 0.65);
    // Syrinx roughness: gravelly ~45 Hz FM + AM modulation (non-musical rasp).
    const grit = dmath.sin(2 * Math.PI * gritHz * t + 0.6 * dmath.sin(2 * Math.PI * 19 * t));
    const f = baseHz * pitchCurve * (1 + 0.045 * grit);
    const roughAmp = 0.72 + 0.28 * grit;

    let s = 0;
    for (let k = 1; k <= 8 && partialAllowed(k * f, sampleRate); k++) {
      s += dmath.sin(k * phase) / dmath.pow(k, 0.55);
    }
    // Period-doubling subharmonic gives the unmistakable coarse crow croak.
    s += 0.35 * dmath.sin(subPhase);
    buf[start + j] = (buf[start + j] ?? 0) + (s * 0.3 * roughAmp + rng.normal() * 0.08) * env;
    phase += (2 * Math.PI * f) / sampleRate;
    subPhase += (Math.PI * f) / sampleRate;
  }
}

function renderCrow(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const raw = new Float64Array(out.length);
  const base = 515 + rng.next() * 45;
  addCrowCaw(raw, 0.1, 0.34, base, sampleRate, rng);
  if (seconds >= 1.1) addCrowCaw(raw, 0.68, 0.36, base * 0.97, sampleRate, rng);
  if (seconds >= 1.9) addCrowCaw(raw, 1.32, 0.32, base * 0.94, sampleRate, rng);
  // Open nasal "AAH" vocal-tract formants (F1 ~1350 Hz, F2 ~2350 Hz) with upper harshness.
  const f1 = biquadFilter(raw, bandpass(1350, 2.8, sampleRate));
  const f2 = biquadFilter(raw, bandpass(2350, 3.2, sampleRate));
  const f3 = biquadFilter(raw, bandpass(3400, 2.5, sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = (f1[i] ?? 0) * 0.95 + (f2[i] ?? 0) * 0.65 + (f3[i] ?? 0) * 0.25;
}

function renderKite(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  // Black kite (トンビ): clear high whistle "piii-hyorororo" falling with rapid vibrato.
  const start = Math.round(0.1 * sampleRate);
  const dur = Math.min(seconds - 0.25, 1.9);
  const len = Math.max(1, Math.round(dur * sampleRate));
  const fHigh = 2750 + rng.next() * 200;
  let phase = 0;
  for (let j = 0; j < len && start + j < out.length; j++) {
    const u = j / len;
    const t = j / sampleRate;
    const glide = u < 0.22 ? 1 + 0.04 * (u / 0.22) : 1.04 - 0.34 * ((u - 0.22) / 0.78);
    const trillDepth = u < 0.22 ? 0.008 : 0.065;
    const f = fHigh * glide * (1 + trillDepth * dmath.sin(2 * Math.PI * 13.5 * t));
    const env = dmath.sin(Math.PI * dmath.pow(u, 0.7)) * (1 - 0.25 * (u > 0.22 ? 0.5 - 0.5 * dmath.cos(2 * Math.PI * 13.5 * t) : 0));
    let s = dmath.sin(phase);
    if (partialAllowed(2 * f, sampleRate)) s += 0.14 * dmath.sin(2 * phase);
    out[start + j] = s * env * 0.7;
    phase += (2 * Math.PI * f) / sampleRate;
  }
}

function renderSparrow(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const chirps = Math.max(3, Math.round(seconds * 3.2));
  for (let c = 0; c < chirps; c++) {
    const startSec = 0.08 + (c / chirps) * Math.max(0.3, seconds - 0.3) + rng.next() * 0.08;
    const start = Math.round(startSec * sampleRate);
    const len = Math.round((0.055 + rng.next() * 0.045) * sampleRate);
    const f0 = 3100 + rng.next() * 1100;
    const sweep = rng.next() > 0.5 ? 1.32 : 0.76;
    const amp = 0.45 + rng.next() * 0.35;
    let phase = 0;
    for (let j = 0; j < len && start + j < out.length; j++) {
      const u = j / len;
      const f = f0 * dmath.pow(sweep, u);
      const env = dmath.sin(Math.PI * u);
      if (partialAllowed(f, sampleRate)) out[start + j] = (out[start + j] ?? 0) + amp * env * dmath.sin(phase);
      phase += (2 * Math.PI * f) / sampleRate;
    }
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  if (variant === "crow") renderCrow(out, seconds, sampleRate, rng);
  else if (variant === "kite") renderKite(out, seconds, sampleRate, rng);
  else renderSparrow(out, seconds, sampleRate, rng);

  return finish(out, { attack: 0.005, endFade: 0.06, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const birds: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Morning bird calls (sound effect) for city and countryside scenes. Variants "crow" (default, urban morning crow), "kite" (coastal/rural black kite whistle) and "sparrow" (light chirping). `len` sets its length (default 2.5 s).',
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
