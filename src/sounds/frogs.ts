// Frogs: pond croaking chorus for rice paddies, marshlands and countryside nights.
// "pond" is a lively chorus of tree/pond frogs ("kero-kero"); "bullfrog" is a deep resonant croak.
import { bandpass, biquadFilter } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { pickVariant } from "./shared.ts";

const VARIANTS = ["pond", "bullfrog"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { pond: 9.2, bullfrog: 10.2 };

interface CroakSpec {
  startSec: number;
  durSec: number;
  f0: number;
  f1: number;
  pulseHz: number;
  amp: number;
}

function addCroak(buf: Float64Array, c: CroakSpec, sampleRate: number): void {
  const start = Math.round(c.startSec * sampleRate);
  const len = Math.round(c.durSec * sampleRate);
  let phase = 0;
  for (let j = 0; j < len && start + j < buf.length; j++) {
    const u = j / len;
    const t = j / sampleRate;
    const f = c.f0 + (c.f1 - c.f0) * u;
    const env = dmath.sin(Math.PI * u) * (0.55 + 0.45 * dmath.sin(2 * Math.PI * c.pulseHz * t));
    let s = 0;
    for (let k = 1; k <= 7 && partialAllowed(k * f, sampleRate); k++) s += dmath.sin(k * phase) / dmath.pow(k, 0.7);
    buf[start + j] = (buf[start + j] ?? 0) + c.amp * env * s * 0.4;
    phase += (2 * Math.PI * f) / sampleRate;
  }
}

function renderBullfrog(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const raw = new Float64Array(out.length);
  let t = 0.15;
  while (t < seconds - 0.6) {
    const durSec = 0.48 + rng.next() * 0.22;
    const f0 = 95 + rng.next() * 18;
    addCroak(raw, { startSec: t, durSec, f0, f1: f0 * 0.86, pulseHz: 22, amp: 0.9 }, sampleRate);
    t += durSec + 0.55 + rng.next() * 0.65;
  }
  const shaped = biquadFilter(raw, bandpass(260, 1.5, sampleRate));
  for (let i = 0; i < out.length; i++) out[i] = shaped[i] ?? 0;
}

interface FrogVoice {
  pitchHz: number;
  gap: number;
  amp: number;
}

function addWoodyCroak(out: Float32Array, startSec: number, voice: FrogVoice, sampleRate: number, rng: SynthInput["rng"]): void {
  // Classic Japanese pond frog ("kero" / "geko"): short crisp woody tonal chirp with 4-pulse
  // rapid trill and gentle upward pitch flick (no low pig-like snort noise).
  const dur = 0.075 + rng.next() * 0.025;
  const start = Math.round(startSec * sampleRate);
  const len = Math.round(dur * sampleRate);
  const f0 = voice.pitchHz * (0.94 + rng.next() * 0.12);
  const trillHz = 54 + rng.next() * 14;
  let phase = 0;
  for (let j = 0; j < len && start + j < out.length; j++) {
    const u = j / len;
    const t = j / sampleRate;
    // Slight woody upward flick then settle
    const f = f0 * (1 + 0.18 * dmath.sin(Math.PI * u));
    const env = dmath.sin(Math.PI * u) * (0.55 + 0.45 * dmath.sin(2 * Math.PI * trillHz * t));
    phase += (2 * Math.PI * f) / sampleRate;
    const s =
      dmath.sin(phase) +
      (partialAllowed(2 * f, sampleRate) ? 0.55 * dmath.sin(2 * phase) : 0) +
      (partialAllowed(3 * f, sampleRate) ? 0.25 * dmath.sin(3 * phase) : 0);
    out[start + j] = (out[start + j] ?? 0) + voice.amp * env * s * 0.4;
  }
}

function renderPond(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  // Three pond frogs at distinct woody pitches calling in lively "kero-kero" phrases.
  const voices: readonly FrogVoice[] = [
    { pitchHz: 720, gap: 0.19, amp: 0.75 },
    { pitchHz: 890, gap: 0.16, amp: 0.52 },
    { pitchHz: 590, gap: 0.23, amp: 0.42 },
  ];
  for (const voice of voices) {
    let t = 0.06 + rng.next() * 0.35;
    while (t < seconds - 0.25) {
      const calls = 2 + Math.floor(rng.next() * 3);
      for (let c = 0; c < calls && t < seconds - 0.15; c++) {
        addWoodyCroak(out, t, voice, sampleRate, rng);
        t += voice.gap * (0.9 + rng.next() * 0.22);
      }
      t += 0.35 + rng.next() * 0.55;
    }
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = input.hold;
  const out = buffer(seconds, sampleRate);

  if (variant === "bullfrog") renderBullfrog(out, seconds, sampleRate, rng);
  else renderPond(out, seconds, sampleRate, rng);

  return finish(out, { attack: 0.01, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const frogs: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Frog chorus (sound effect) for ponds, rice fields and rural nights. Variants "pond" (default, lively frogs) and "bullfrog" (deep croak). `len` sets its length (default 3.5 s).',
    pitched: false,
    duration: { defaultSeconds: 3.5, maxSeconds: 30 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
