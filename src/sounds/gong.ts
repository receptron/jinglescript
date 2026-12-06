// Bell: large resonant bells for shrines, temples, and arenas. "temple" is a Japanese bonsho
// (deep booming bronze fundamental with slow warm beating partials); "boxing" is a rapid bright
// brass ring bell.
import { bandpass } from "../dsp/biquad.ts";
import * as dmath from "../dsp/math.ts";
import { buffer, finish, partialAllowed } from "../instruments/common.ts";
import type { Instrument, SynthInput } from "../instruments/types.ts";
import { addNoise, pickVariant, vary } from "./shared.ts";

const VARIANTS = ["temple", "boxing"] as const;
type Variant = (typeof VARIANTS)[number];
/** Loudness trims per variant, dB: matched to a C5 marimba note at full velocity (mean over seeds). */
const LEVEL_DB: Record<Variant, number> = { temple: 5.9, boxing: 0.6 };

const TEMPLE_MODES = [
  { ratio: 1.0, beat: 0.9, level: 0.9, decay: 2.6 },
  { ratio: 2.02, beat: 1.4, level: 0.52, decay: 1.9 },
  { ratio: 2.98, beat: 2.1, level: 0.32, decay: 1.3 },
  { ratio: 4.18, beat: 2.8, level: 0.18, decay: 0.85 },
  { ratio: 5.56, beat: 3.4, level: 0.1, decay: 0.5 },
] as const;

function renderTemple(out: Float32Array, sampleRate: number, rng: SynthInput["rng"]): void {
  const base = vary(112, 0.04, rng);
  // Soft wooden beam (shumoku) strike thud
  addNoise(out, { decay: 0.035, level: 0.35, filters: [bandpass(260, 1.4, sampleRate)] }, rng, sampleRate);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const attack = 1 - dmath.exp(-t / 0.025);
    let s = 0;
    for (const m of TEMPLE_MODES) {
      const f = base * m.ratio;
      if (!partialAllowed(f, sampleRate)) continue;
      // Split-mode beating gives bonsho its characteristic slow "waan-waan" undulation
      const beatEnv = 0.72 + 0.28 * dmath.cos(2 * Math.PI * m.beat * t);
      s += m.level * beatEnv * dmath.exp(-t / m.decay) * dmath.sin(2 * Math.PI * f * t);
    }
    out[i] = (out[i] ?? 0) + 0.42 * attack * s;
  }
}

function addBoxingDing(out: Float32Array, at: number, base: number, sampleRate: number): void {
  const start = Math.round(at * sampleRate);
  const ratios = [1.0, 2.32, 3.85, 5.41];
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sampleRate;
    if (t > 1.2) break;
    const attack = 1 - dmath.exp(-t / 0.0012);
    let s = 0;
    for (let k = 0; k < ratios.length; k++) {
      const f = base * (ratios[k] ?? 1);
      if (partialAllowed(f, sampleRate)) s += (1 / (k + 1)) * dmath.exp(-t / (0.42 / (k * 0.5 + 1))) * dmath.sin(2 * Math.PI * f * t);
    }
    out[i] = (out[i] ?? 0) + 0.38 * attack * s;
  }
}

function renderBoxing(out: Float32Array, seconds: number, sampleRate: number, rng: SynthInput["rng"]): void {
  const base = vary(980, 0.04, rng);
  // Classic rapid triple ding-ding-ding
  const hits = [0.02, 0.21, 0.4];
  for (const at of hits) {
    if (at < seconds) addBoxingDing(out, at, base, sampleRate);
  }
}

function synthesize(input: SynthInput): Float32Array {
  const { sampleRate, rng } = input;
  const variant = pickVariant(VARIANTS, input.variant);
  const seconds = variant === "temple" ? Math.max(3.2, input.hold) : Math.max(1.4, input.hold);
  const out = buffer(seconds, sampleRate);
  if (variant === "temple") renderTemple(out, sampleRate, rng);
  else renderBoxing(out, seconds, sampleRate, rng);
  return finish(out, { attack: 0.002, endFade: 0.08, gain: input.velocity * dmath.dbToGain(LEVEL_DB[variant]) }, sampleRate);
}

export const gong: Instrument = {
  descriptor: {
    kind: "sfx",
    description:
      'Resonant gongs & bells (sound effect) for shrines, temples, and arenas. Variants "temple" (default, deep Japanese bonsho with slow warm beating) and "boxing" (rapid brass arena ding-ding-ding). `len` sets its length (default 3.2 s).',
    pitched: false,
    duration: { defaultSeconds: 3.2, maxSeconds: 12 },
    sustained: false,
    range: null,
    variants: VARIANTS,
    transpose: 0,
    synthetic: true,
  },
  synthesize,
};
