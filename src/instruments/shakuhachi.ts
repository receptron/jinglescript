// The shakuhachi, an end-blown bamboo flute: sine partials that swell in with the breath, band-passed
// breath noise, a scoop up to the pitch and a vibrato that starts a fixed time in, written in the block vocabulary and
// played by the block engine. Notes hold for `len`. The variants are the articulations of the
// piece it was made for (Tsukimachi, examples/tsukimachi.json): they differ in how long the breath
// takes to settle, how deep the scoop is and when the vibrato comes in.
import { blocksDescriptor, blocksInstrument } from "../custom/blocks-instrument.ts";
import { BlocksDefinitionSchema, type BlocksDefinitionInput } from "../custom/schema.ts";
import type { Instrument, InstrumentDescriptor, SynthInput } from "./types.ts";

export const VARIANTS = ["mid", "open", "long", "short", "burst", "end"] as const;
export type ShakuhachiVariant = (typeof VARIANTS)[number];
/** The variant a note without `variant` plays. */
export const DEFAULT_VARIANT: ShakuhachiVariant = "mid";

/** Each variant as a blocks definition: the sounds as the user approved them, written out as data. */
export const DEFINITIONS: Record<ShakuhachiVariant, BlocksDefinitionInput> = {
  /** Mid-length note, moderate breath, late vibrato. */
  mid: {
    blocks: [
      { osc: "sine", level: 1, env: { attack: 0.14, decay: 0.25, sustain: 0.88, release: 0.4 } },
      { osc: "sine", ratio: 2, level: 0.55, env: { attack: 0.19, decay: 0.3, sustain: 0.8, release: 0.4 } },
      { osc: "sine", ratio: 3, level: 0.22, env: { attack: 0.24000000000000002, decay: 0.3, sustain: 0.75, release: 0.4 } },
      { osc: "sine", ratio: 4, level: 0.08, env: { attack: 0.26, decay: 0.3, sustain: 0.7, release: 0.4 } },
      { noise: "white", level: 0.22, filter: { type: "bandpass", cutoff: 2300, q: 1.1 }, env: { attack: 0.035, decay: 0.45, sustain: 0.28, release: 0.25 } },
      { noise: "pink", level: 0.15, filter: { type: "bandpass", cutoff: 950, q: 0.8 }, env: { attack: 0.05, decay: 0.6, sustain: 0.4, release: 0.3 } },
      { pitchEnv: { from: -1.3, to: 0, time: 0.11, curve: "exp" } },
      { lfo: "vibrato", rate: 5, depth: 20, delay: 0.85 },
    ],
  },
  /** Opening D: breath first, deep scoop, slow late vibrato. */
  open: {
    blocks: [
      { osc: "sine", level: 1, env: { attack: 0.3, decay: 0.25, sustain: 0.88, release: 0.4 } },
      { osc: "sine", ratio: 2, level: 0.49500000000000005, env: { attack: 0.35, decay: 0.3, sustain: 0.8, release: 0.4 } },
      { osc: "sine", ratio: 3, level: 0.198, env: { attack: 0.4, decay: 0.3, sustain: 0.75, release: 0.4 } },
      { osc: "sine", ratio: 4, level: 0.07200000000000001, env: { attack: 0.42, decay: 0.3, sustain: 0.7, release: 0.4 } },
      { noise: "white", level: 0.5, filter: { type: "bandpass", cutoff: 2300, q: 1.1 }, env: { attack: 0.035, decay: 0.45, sustain: 0.28, release: 0.25 } },
      { noise: "pink", level: 0.5, filter: { type: "bandpass", cutoff: 950, q: 0.8 }, env: { attack: 0.05, decay: 0.6, sustain: 0.4, release: 0.3 } },
      { pitchEnv: { from: -2.6, to: 0, time: 0.22, curve: "exp" } },
      { lfo: "vibrato", rate: 4.6, depth: 24, delay: 1.7 },
    ],
  },
  /** Long note, airy, vibrato from a fixed 1.3 s after the start (not half the note). */
  long: {
    blocks: [
      { osc: "sine", level: 1, env: { attack: 0.18, decay: 0.25, sustain: 0.88, release: 0.4 } },
      { osc: "sine", ratio: 2, level: 0.44000000000000006, env: { attack: 0.22999999999999998, decay: 0.3, sustain: 0.8, release: 0.4 } },
      { osc: "sine", ratio: 3, level: 0.17600000000000002, env: { attack: 0.28, decay: 0.3, sustain: 0.75, release: 0.4 } },
      { osc: "sine", ratio: 4, level: 0.064, env: { attack: 0.3, decay: 0.3, sustain: 0.7, release: 0.4 } },
      { noise: "white", level: 0.32, filter: { type: "bandpass", cutoff: 2300, q: 1.1 }, env: { attack: 0.035, decay: 0.45, sustain: 0.28, release: 0.25 } },
      { noise: "pink", level: 0.225, filter: { type: "bandpass", cutoff: 950, q: 0.8 }, env: { attack: 0.05, decay: 0.6, sustain: 0.4, release: 0.3 } },
      { pitchEnv: { from: -1.7, to: 0, time: 0.14, curve: "exp" } },
      { lfo: "vibrato", rate: 4.8, depth: 28, delay: 1.3 },
    ],
  },
  /** Short note: small scoop, light breath, no vibrato. */
  short: {
    blocks: [
      { osc: "sine", level: 1, env: { attack: 0.07, decay: 0.25, sustain: 0.88, release: 0.25 } },
      { osc: "sine", ratio: 2, level: 0.6050000000000001, env: { attack: 0.12000000000000001, decay: 0.3, sustain: 0.8, release: 0.25 } },
      { osc: "sine", ratio: 3, level: 0.24200000000000002, env: { attack: 0.17, decay: 0.3, sustain: 0.75, release: 0.25 } },
      { osc: "sine", ratio: 4, level: 0.08800000000000001, env: { attack: 0.19, decay: 0.3, sustain: 0.7, release: 0.25 } },
      { noise: "white", level: 0.14, filter: { type: "bandpass", cutoff: 2300, q: 1.1 }, env: { attack: 0.035, decay: 0.45, sustain: 0.28, release: 0.25 } },
      { noise: "pink", level: 0.09, filter: { type: "bandpass", cutoff: 950, q: 0.8 }, env: { attack: 0.05, decay: 0.6, sustain: 0.4, release: 0.3 } },
      { pitchEnv: { from: -0.8, to: 0, time: 0.06, curve: "exp" } },
    ],
  },
  /** High D with a hard breath burst and a fast, wide scoop. */
  burst: {
    blocks: [
      { osc: "sine", level: 1, env: { attack: 0.05, decay: 0.25, sustain: 0.88, release: 0.4 } },
      { osc: "sine", ratio: 2, level: 0.7150000000000001, env: { attack: 0.1, decay: 0.3, sustain: 0.8, release: 0.4 } },
      { osc: "sine", ratio: 3, level: 0.28600000000000003, env: { attack: 0.15000000000000002, decay: 0.3, sustain: 0.75, release: 0.4 } },
      { osc: "sine", ratio: 4, level: 0.10400000000000001, env: { attack: 0.16999999999999998, decay: 0.3, sustain: 0.7, release: 0.4 } },
      { noise: "white", level: 0.4, filter: { type: "bandpass", cutoff: 2300, q: 1.1 }, env: { attack: 0.035, decay: 0.45, sustain: 0.28, release: 0.25 } },
      { noise: "pink", level: 0.15, filter: { type: "bandpass", cutoff: 950, q: 0.8 }, env: { attack: 0.05, decay: 0.6, sustain: 0.4, release: 0.3 } },
      { noise: "white", level: 0.9, burst: 0.07, filter: { type: "bandpass", cutoff: 3300, q: 1.4 } },
      { pitchEnv: { from: -2.2, to: 0, time: 0.07, curve: "exp" } },
      { lfo: "vibrato", rate: 5.4, depth: 22, delay: 0.9 },
    ],
  },
  /** Last D: soft scoop, vibrato late, long release into breath. */
  end: {
    blocks: [
      { osc: "sine", level: 1, env: { attack: 0.16, decay: 0.25, sustain: 0.88, release: 0.9 } },
      { osc: "sine", ratio: 2, level: 0.41250000000000003, env: { attack: 0.21000000000000002, decay: 0.3, sustain: 0.8, release: 0.9 } },
      { osc: "sine", ratio: 3, level: 0.165, env: { attack: 0.26, decay: 0.3, sustain: 0.75, release: 0.9 } },
      { osc: "sine", ratio: 4, level: 0.06, env: { attack: 0.28, decay: 0.3, sustain: 0.7, release: 0.9 } },
      { noise: "white", level: 0.3, filter: { type: "bandpass", cutoff: 2300, q: 1.1 }, env: { attack: 0.035, decay: 0.45, sustain: 0.28, release: 0.25 } },
      { noise: "pink", level: 0.25, filter: { type: "bandpass", cutoff: 950, q: 0.8 }, env: { attack: 0.05, decay: 0.6, sustain: 0.4, release: 0.3 } },
      { pitchEnv: { from: -1.2, to: 0, time: 0.12, curve: "exp" } },
      { lfo: "vibrato", rate: 4.4, depth: 18, delay: 1 },
    ],
  },
};

const isVariant = (name: string | undefined): name is ShakuhachiVariant => VARIANTS.some((v) => v === name);

const built = new Map<ShakuhachiVariant, Instrument>();
function variantInstrument(variant: ShakuhachiVariant): Instrument {
  const known = built.get(variant);
  if (known !== undefined) return known;
  const instrument = blocksInstrument(BlocksDefinitionSchema.parse(DEFINITIONS[variant]));
  built.set(variant, instrument);
  return instrument;
}

const descriptor: InstrumentDescriptor = {
  ...blocksDescriptor(BlocksDefinitionSchema.parse(DEFINITIONS[DEFAULT_VARIANT])),
  description:
    "Shakuhachi, the Japanese bamboo flute: breathy, with a scoop into each note and a vibrato that starts a fixed time after the note begins (0.85-1.7 s, by variant, whatever the note length); notes hold for `len`. Variants: mid (default, a moderate breath), open (a slow, deep scoop for a first long note), long (airy, vibrato after a fixed 1.3 s), short (a light, plain note), burst (a hard breath burst and a fast, wide scoop for high notes), end (a long release for the last note).",
  range: { low: "D4", high: "D6" },
  variants: VARIANTS,
};

export const shakuhachi: Instrument = {
  descriptor,
  synthesize(input: SynthInput): Float32Array {
    const variant = input.variant ?? DEFAULT_VARIANT;
    return variantInstrument(isVariant(variant) ? variant : DEFAULT_VARIANT).synthesize({ ...input, variant: undefined });
  },
};
