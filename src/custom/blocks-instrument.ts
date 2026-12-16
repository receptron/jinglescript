// A blocks definition as an instrument: its notes finished (finite, DC-blocked, with an onset ramp and
// an end fade) and balanced against the marimba, by loudness or by peak for very short sounds. Kept
// apart from the instrument table so that built-ins written in blocks (instruments/shakuhachi.ts,
// shamisen.ts) can use it without a cycle through the registry.
import { integratedLoudness } from "../dsp/loudness.ts";
import * as dmath from "../dsp/math.ts";
import { finish, MIN_ATTACK_SECONDS } from "../instruments/common.ts";
import { marimba as marimbaInstrument } from "../instruments/marimba.ts";
import type { Instrument, InstrumentDescriptor, SynthInput } from "../instruments/types.ts";
import { midiToFrequency, pitchToMidi } from "../pitch.ts";
import { createRng } from "../rng.ts";
import { CAP_FADE_SECONDS, followsPitch, isSustained, planOf, renderBlocks } from "./engine.ts";
import { MAX_NOTE_SECONDS, type BlocksDefinition } from "./schema.ts";

/** The rate levels are measured at; a level does not depend on the output rate. */
const LEVEL_RATE = 48000;
/** A note may peak at most this many times a C5 marimba note at full velocity (+12 dB). */
const PEAK_CAP = 4;
/** Sounds shorter than this (from their peak to −20 dB) are balanced by peak, like the built-in impulses. */
const TRANSIENT_SECONDS = 0.1;
/** DC blocker corner, Hz: also removes sub-audio content (a pitch glide that sinks below hearing). */
const DC_HZ = 20;
export const END_FADE_SECONDS = 0.01;

// ---- Levels -----------------------------------------------------------------------------------

interface Reference {
  loudness: number;
  peak: number;
}

const peakOf = (x: ArrayLike<number>): number => {
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i] ?? 0));
  return peak;
};

let marimbaReference: Reference | undefined;

/** A C5 marimba note at full velocity: what every instrument is balanced against (as the built-ins' tests do). */
function marimba(): Reference {
  if (marimbaReference === undefined) {
    const x = marimbaInstrument.synthesize({
      midi: 72,
      frequency: midiToFrequency(72),
      velocity: 1,
      hold: 1,
      variant: undefined,
      sampleRate: LEVEL_RATE,
      rng: createRng(7),
    });
    marimbaReference = { loudness: integratedLoudness([x, x], LEVEL_RATE), peak: peakOf(x) };
  }
  return marimbaReference;
}

/** The gain that balances a sound against the marimba, from reference notes of it (one per seed). */
function balance(notes: readonly Float32Array[]): number {
  const x = notes[0] ?? new Float32Array(1);
  const peak = peakOf(x);
  if (peak === 0) return 1;
  let peakAt = 0;
  let lastLoud = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i] ?? 0);
    if (v === peak) peakAt = i;
    if (v >= 0.1 * peak) lastLoud = i;
  }
  // A short sound's peak depends on its noise: average it over the seeds.
  if ((lastLoud - peakAt) / LEVEL_RATE < TRANSIENT_SECONDS) return marimba().peak / (notes.reduce((sum, n) => sum + peakOf(n), 0) / notes.length);
  const loudness = integratedLoudness([x, x], LEVEL_RATE);
  return Number.isFinite(loudness) ? dmath.dbToGain(marimba().loudness - loudness) : marimba().peak / peak;
}

// ---- Finishing --------------------------------------------------------------------------------

/** In place: non-finite samples are a bug, but never reach the mix. */
export function sanitize(x: Float32Array): void {
  if (!x.every(Number.isFinite)) x.fill(0);
}

/** In place: a one-pole DC blocker. */
function blockDc(x: Float32Array, sampleRate: number): void {
  const r = dmath.exp((-2 * Math.PI * DC_HZ) / sampleRate);
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i] ?? 0;
    const y0 = x0 - x1 + r * y1;
    x[i] = y0;
    x1 = x0;
    y1 = y0;
  }
}

/** In place: scales a note down if it peaks above the cap. */
export function capPeak(x: Float32Array): void {
  const peak = peakOf(x);
  const cap = PEAK_CAP * marimba().peak;
  if (peak > cap) for (let i = 0; i < x.length; i++) x[i] = (x[i] ?? 0) * (cap / peak);
}

// ---- Blocks -----------------------------------------------------------------------------------

/** Balancing gains per definition and decay scale; the same definition always gets the same gain. */
const levelCache = new Map<string, number>();
const LEVEL_CACHE_SIZE = 512;

/** Seeds of the reference notes a level is measured on. */
const REFERENCE_SEEDS = [7, 1, 2, 3, 4];

function referenceInput(definition: BlocksDefinition, pitched: boolean, seed: number): SynthInput {
  return {
    midi: pitched ? 72 : undefined,
    frequency: pitched ? midiToFrequency(72) : undefined,
    velocity: 1,
    hold: definition.length ?? 1,
    variant: undefined,
    sampleRate: LEVEL_RATE,
    rng: createRng(seed),
  };
}

/** One finished note of a blocks definition at unit gain (before velocity and level). */
function rawBlocksNote(definition: BlocksDefinition, input: SynthInput, scale: number, gain: number): Float32Array {
  const { out, cut } = renderBlocks(definition, input, scale);
  sanitize(out);
  blockDc(out, input.sampleRate);
  return finish(out, { attack: MIN_ATTACK_SECONDS, endFade: cut ? CAP_FADE_SECONDS : END_FADE_SECONDS, gain }, input.sampleRate);
}

function blocksLevel(definition: BlocksDefinition, pitched: boolean, scale: number): number {
  const key = `${scale}|${JSON.stringify(definition)}`;
  const cached = levelCache.get(key);
  if (cached !== undefined) return cached;
  const gain = balance(REFERENCE_SEEDS.map((seed) => rawBlocksNote(definition, referenceInput(definition, pitched, seed), scale, 1)));
  if (levelCache.size >= LEVEL_CACHE_SIZE) levelCache.clear();
  levelCache.set(key, gain);
  return gain;
}

/** The descriptor a blocks definition implies. */
export function blocksDescriptor(definition: BlocksDefinition): InstrumentDescriptor {
  const plan = planOf(definition);
  const pitchFollowing = plan.sources.some(followsPitch);
  const sfx = definition.kind === "sfx";
  const withLength = sfx && definition.length !== undefined;
  return {
    kind: definition.kind,
    description: definition.description ?? (sfx ? "Custom sound effect built from blocks." : "Custom instrument built from blocks."),
    pitched: pitchFollowing && !sfx,
    ...(pitchFollowing && sfx ? { pitchOptional: true, defaultFrequency: midiToFrequency(pitchToMidi(definition.pitch ?? "A4") ?? 69) } : {}),
    ...(withLength ? { duration: { defaultSeconds: definition.length ?? 1, maxSeconds: MAX_NOTE_SECONDS } } : {}),
    sustained: !withLength && isSustained(plan),
    range: pitchFollowing ? { low: "C1", high: "C8" } : null,
    variants: [],
    transpose: 0,
    synthetic: false,
  };
}

/** A blocks definition as an instrument, its notes rendered at `scale` × every decay time. */
export function blocksInstrument(definition: BlocksDefinition, scale = 1): Instrument {
  const descriptor = blocksDescriptor(definition);
  const pitched = descriptor.pitched || descriptor.pitchOptional === true;
  return {
    descriptor,
    synthesize(input) {
      const x = rawBlocksNote(definition, input, scale, input.velocity * blocksLevel(definition, pitched && descriptor.pitched, scale));
      capPeak(x);
      return x;
    },
  };
}
