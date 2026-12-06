// Sword: blade & steel foley for RPG, samurai, and action games. "slash" is a crisp blade cut
// through air with a steel edge; "clash" is sword-on-sword metallic ring; "draw" is unsheathing
// steel sliding out of a scabbard.
import { bandpass, highpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addNoise, pickVariant, vary } from "./shared.ts";

const VARIANTS = ["slash", "clash", "draw"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { slash: 4.1, clash: 2.0, draw: -7.0 };

const STEEL_MODES = [
  { ratio: 1.0, level: 0.7, decay: 0.42 },
  { ratio: 1.58, level: 0.55, decay: 0.34 },
  { ratio: 2.34, level: 0.45, decay: 0.28 },
  { ratio: 3.19, level: 0.35, decay: 0.22 },
  { ratio: 4.41, level: 0.24, decay: 0.16 },
  { ratio: 5.87, level: 0.15, decay: 0.11 },
] as const;

function addSteelRing(out: Float32Array, startSec: number, baseHz: number, amp: number, decayScale: number, sampleRate: number): void {
  const start = Math.round(startSec * sampleRate);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sampleRate;
    if (t > 1.8 * decayScale) break;
    const attack = 1 - dmath.exp(-t / 0.0015);
    let s = 0;
    for (const m of STEEL_MODES) {
      const f = baseHz * m.ratio;
      if (partialAllowed(f, sampleRate)) s += m.level * dmath.exp(-t / (m.decay * decayScale)) * dmath.sin(2 * Math.PI * f * t);
    }
    out[i] = (out[i] ?? 0) + amp * attack * s;
  }
}

function renderSlash(out: Float32Array, sampleRate: number, rng: SynthInput["rng"]): void {
  const n = out.length;
  const dur = 0.28;
  // Sweeping bandpass air-cut + metallic edge
  let lp = 0;
  let hp = 0;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    if (t > dur * 1.6) break;
    const env = dmath.exp(-t / 0.085) * (1 - dmath.exp(-t / 0.004));
    const u = Math.min(1, t / dur);
    const sweepHz = 650 + 3600 * dmath.sin(Math.PI * u * 0.75);
    const aLp = Math.min(0.95, (2 * Math.PI * sweepHz) / sampleRate);
    const aHp = Math.min(0.95, (2 * Math.PI * sweepHz * 0.45) / sampleRate);
    const w = rng.normal();
    lp += aLp * (w - lp);
    hp = (1 - aHp) * (hp + lp - prev);
    prev = lp;
    out[i] = (out[i] ?? 0) + 1.3 * env * hp;
  }
  addSteelRing(out, 0.02, vary(1450, 0.08, rng), 0.16, 0.45, sampleRate);
}

function renderClash(out: Float32Array, sampleRate: number, rng: SynthInput["rng"]): void {
  const base = vary(1120, 0.08, rng);
  // Sharp metallic impact transient + dual ringing blades
  addNoise(out, { decay: 0.018, level: 0.9, filters: [bandpass(vary(3200, 0.1, rng), 1.8, sampleRate)] }, rng, sampleRate);
  addNoise(out, { at: 0.008, decay: 0.055, level: 0.4, filters: [highpass(2200, 0.8, sampleRate)] }, rng, sampleRate);
  addSteelRing(out, 0, base, 0.42, 1.0, sampleRate);
  addSteelRing(out, 0.006, base * 1.19, 0.32, 0.85, sampleRate);
}

function renderDraw(out: Float32Array, sampleRate: number, rng: SynthInput["rng"]): void {
  const n = out.length;
  const dur = Math.min(0.55, n / sampleRate);
  // Crisp koiguchi (scabbard latch) release click at onset
  addNoise(out, { decay: 0.008, level: 2.2, filters: [bandpass(2800, 1.5, sampleRate)] }, rng, sampleRate);
  // Rising narrow-band steel scrape along scabbard
  let y1 = 0;
  let y2 = 0;
  let phase = 0;
  const base = vary(1650, 0.07, rng);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    if (t > dur) break;
    const u = t / dur;
    const env = dmath.sin(Math.PI * u) * (0.45 + 0.55 * u);
    const fc = 1200 + 3800 * u;
    const r = 0.975;
    const omega = (2 * Math.PI * fc) / sampleRate;
    const x = rng.normal() * 0.09;
    const y = x + 2 * r * dmath.cos(omega) * y1 - r * r * y2;
    y2 = y1;
    y1 = y;
    const f = base * (1 + 0.35 * u);
    phase += (2 * Math.PI * f) / sampleRate;
    const shimmer = 0.08 * dmath.sin(phase) * (0.6 + 0.4 * dmath.sin(phase * 2.31));
    out[i] = (out[i] ?? 0) + env * (y + shimmer);
  }
  addSteelRing(out, dur * 0.72, base * 1.25, 0.22, 0.65, sampleRate);
}

const LENGTH_SEC: Record<Variant, number> = { slash: 0.65, clash: 1.5, draw: 0.9 };

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const out = buffer(LENGTH_SEC[variant], sampleRate);
  if (variant === "slash") renderSlash(out, sampleRate, rng);
  else if (variant === "clash") renderClash(out, sampleRate, rng);
  else renderDraw(out, sampleRate, rng);
  return finish(out, { attack: 0.001, endFade: 0.04, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const sword: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Blade & steel foley (sound effect) for RPG and action games. Variants "slash" (default, crisp blade cut), "clash" (sword-on-sword metallic ring) and "draw" (unsheathing steel).',
    pitched: false,
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
