// The shamisen, a three-string Japanese lute: a plucked string with the bachi's knock on the skin and
// the sawari buzz, written in the block vocabulary and played by the block engine. The variants are
// the registers of the piece it was made for (Tsukimachi, examples/tsukimachi.json): the lower the
// string, the more skin knock and sawari; the high string is brighter and shorter.
import { blocksDescriptor, blocksInstrument } from "../custom/blocks-instrument.ts";
import { BlocksDefinitionSchema, type BlocksDefinitionInput } from "../custom/schema.ts";
import type { Instrument, InstrumentDescriptor, SynthInput } from "./types.ts";

export const VARIANTS = ["mid", "low", "high", "hit"] as const;
export type ShamisenVariant = (typeof VARIANTS)[number];
/** The variant a note without `variant` plays. */
export const DEFAULT_VARIANT: ShamisenVariant = "mid";

/** Each variant as a blocks definition: the sounds as the user approved them, written out as data. */
export const DEFINITIONS: Record<ShamisenVariant, BlocksDefinitionInput> = {
  /** Middle strings: dry pluck, bachi knock, some sawari. */
  mid: {
    blocks: [
      { string: { pluck: 5600, position: 0.13, damping: 0.3, ring: 1.15, body: 5800 }, level: 1 },
      { noise: "white", level: 0.5, burst: 0.004, filter: { type: "bandpass", cutoff: 2900, q: 1.2 } },
      { noise: "pink", level: 0.5, decay: 0.085, filter: { type: "bandpass", cutoff: 170, q: 1.4 } },
      { noise: "white", level: 0.25, decay: 0.05, filter: { type: "bandpass", cutoff: 900, q: 1.5 } },
      {
        modes: [
          { ratio: 1.007, level: 0.11200000000000002, decay: 0.9199999999999999 },
          { ratio: 5.03, level: 0.08000000000000002, decay: 0.9 },
          { ratio: 7.06, level: 0.05600000000000001, decay: 0.6 },
          { ratio: 11.2, level: 0.032, decay: 0.35 },
        ],
      },
      { noise: "white", level: 0.08, at: 0.012, decay: 0.55, filter: { type: "bandpass", cutoff: 3500, q: 7 } },
    ],
  },
  /** Low strings: dry pluck, bachi knock, strong sawari buzz. */
  low: {
    blocks: [
      { string: { pluck: 4200, position: 0.13, damping: 0.3, ring: 1.5, body: 5800 }, level: 1 },
      { noise: "white", level: 0.5, burst: 0.004, filter: { type: "bandpass", cutoff: 2900, q: 1.2 } },
      { noise: "pink", level: 0.8, decay: 0.085, filter: { type: "bandpass", cutoff: 170, q: 1.4 } },
      { noise: "white", level: 0.25, decay: 0.05, filter: { type: "bandpass", cutoff: 900, q: 1.5 } },
      {
        modes: [
          { ratio: 1.007, level: 0.196, decay: 1.2000000000000002 },
          { ratio: 5.03, level: 0.13999999999999999, decay: 0.9 },
          { ratio: 7.06, level: 0.098, decay: 0.6 },
          { ratio: 11.2, level: 0.055999999999999994, decay: 0.35 },
        ],
      },
      { noise: "white", level: 0.16, at: 0.012, decay: 0.55, filter: { type: "bandpass", cutoff: 3500, q: 7 } },
    ],
  },
  /** High string: bright short pluck with little sawari. */
  high: {
    blocks: [
      { string: { pluck: 7000, position: 0.13, damping: 0.3, ring: 0.85, body: 5800 }, level: 1 },
      { noise: "white", level: 0.55, burst: 0.004, filter: { type: "bandpass", cutoff: 2900, q: 1.2 } },
      { noise: "pink", level: 0.3, decay: 0.085, filter: { type: "bandpass", cutoff: 170, q: 1.4 } },
      { noise: "white", level: 0.275, decay: 0.05, filter: { type: "bandpass", cutoff: 900, q: 1.5 } },
      {
        modes: [
          { ratio: 1.007, level: 0.05600000000000001, decay: 0.68 },
          { ratio: 5.03, level: 0.04000000000000001, decay: 0.9 },
          { ratio: 7.06, level: 0.028000000000000004, decay: 0.6 },
          { ratio: 11.2, level: 0.016, decay: 0.35 },
        ],
      },
      { noise: "white", level: 0.04, at: 0.012, decay: 0.55, filter: { type: "bandpass", cutoff: 3500, q: 7 } },
    ],
  },
  /** The last strike: harder bachi, deep skin thump, full sawari. */
  hit: {
    blocks: [
      { string: { pluck: 5200, position: 0.13, damping: 0.3, ring: 2.8, body: 5800 }, level: 1 },
      { noise: "white", level: 0.9, burst: 0.004, filter: { type: "bandpass", cutoff: 2900, q: 1.2 } },
      { noise: "pink", level: 1, decay: 0.085, filter: { type: "bandpass", cutoff: 170, q: 1.4 } },
      { noise: "white", level: 0.45, decay: 0.05, filter: { type: "bandpass", cutoff: 900, q: 1.5 } },
      {
        modes: [
          { ratio: 1.007, level: 0.25200000000000006, decay: 2.2399999999999998 },
          { ratio: 5.03, level: 0.18000000000000002, decay: 0.9 },
          { ratio: 7.06, level: 0.12600000000000003, decay: 0.6 },
          { ratio: 11.2, level: 0.07200000000000001, decay: 0.35 },
        ],
      },
      { noise: "white", level: 0.22, at: 0.012, decay: 0.55, filter: { type: "bandpass", cutoff: 3500, q: 7 } },
    ],
  },
};

const isVariant = (name: string | undefined): name is ShamisenVariant => VARIANTS.some((v) => v === name);

const built = new Map<ShamisenVariant, Instrument>();
function variantInstrument(variant: ShamisenVariant): Instrument {
  const known = built.get(variant);
  if (known !== undefined) return known;
  const instrument = blocksInstrument(BlocksDefinitionSchema.parse(DEFINITIONS[variant]));
  built.set(variant, instrument);
  return instrument;
}

const descriptor: InstrumentDescriptor = {
  ...blocksDescriptor(BlocksDefinitionSchema.parse(DEFINITIONS[DEFAULT_VARIANT])),
  description:
    "Shamisen, the Japanese three-string lute: a dry pluck with the bachi's knock and a sawari buzz; notes ring out. Variants: mid (default, middle strings), low (deep strings, strong sawari), high (bright, short, little sawari), hit (a hard final strike with a deep skin thump and long ring).",
  range: { low: "C3", high: "C6" },
  variants: VARIANTS,
};

export const shamisen: Instrument = {
  descriptor,
  synthesize(input: SynthInput): Float32Array {
    const variant = input.variant ?? DEFAULT_VARIANT;
    return variantInstrument(isVariant(variant) ? variant : DEFAULT_VARIANT).synthesize({ ...input, variant: undefined });
  },
};
