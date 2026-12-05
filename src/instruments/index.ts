// The built-in instruments and sound effects (src/sounds/). Adding a name to INSTRUMENT_NAMES without an entry
// in INSTRUMENTS is a type error.
import { clap } from "./clap.ts";
import { grandpiano } from "./grandpiano.ts";
import { glockenspiel } from "./glockenspiel.ts";
import { marimba } from "./marimba.ts";
import { musicbox } from "./musicbox.ts";
import { organ } from "./organ.ts";
import { piccolo } from "./piccolo.ts";
import { trumpet } from "./trumpet.ts";
import { ukulele } from "./ukulele.ts";
import { vibraphone } from "./vibraphone.ts";
import { xylophone } from "./xylophone.ts";
import { alarm } from "../sounds/alarm.ts";
import { clock } from "../sounds/clock.ts";
import { explosion } from "../sounds/explosion.ts";
import { foghorn } from "../sounds/foghorn.ts";
import { footsteps } from "../sounds/footsteps.ts";
import { heels } from "../sounds/heels.ts";
import { impact } from "../sounds/impact.ts";
import { jump } from "../sounds/jump.ts";
import { knock } from "../sounds/knock.ts";
import { laser } from "../sounds/laser.ts";
import { ocean } from "../sounds/ocean.ts";
import { pistol } from "../sounds/pistol.ts";
import { pop } from "../sounds/pop.ts";
import { powerup } from "../sounds/powerup.ts";
import { rain } from "../sounds/rain.ts";
import { applause, book, cards, cloth, coin, dice, ding, door, droplet, glass, metal, page, punch, shutter } from "../sounds/recorded.ts";
import { riser } from "../sounds/riser.ts";
import { tapdance } from "../sounds/tapdance.ts";
import { thunder } from "../sounds/thunder.ts";
import { whoosh } from "../sounds/whoosh.ts";
import { wind } from "../sounds/wind.ts";
import type { Instrument, InstrumentDescriptor } from "./types.ts";

export const INSTRUMENT_NAMES = [
  "marimba",
  "xylophone",
  "glockenspiel",
  "vibraphone",
  "musicbox",
  "grandpiano",
  "organ",
  "ukulele",
  "piccolo",
  "trumpet",
  "clap",
  "clock",
  "footsteps",
  "heels",
  "tapdance",
  "pistol",
  "laser",
  "whoosh",
  "riser",
  "impact",
  "pop",
  "knock",
  "glass",
  "ding",
  "metal",
  "punch",
  "book",
  "door",
  "dice",
  "cards",
  "cloth",
  "applause",
  "shutter",
  "coin",
  "page",
  "droplet",
  "explosion",
  "jump",
  "powerup",
  "alarm",
  "ocean",
  "wind",
  "rain",
  "foghorn",
  "thunder",
] as const;
export type InstrumentName = (typeof INSTRUMENT_NAMES)[number];

export const INSTRUMENTS: Record<InstrumentName, Instrument> = {
  marimba,
  xylophone,
  glockenspiel,
  vibraphone,
  musicbox,
  grandpiano,
  organ,
  ukulele,
  piccolo,
  trumpet,
  clap,
  clock,
  footsteps,
  heels,
  tapdance,
  pistol,
  laser,
  whoosh,
  riser,
  impact,
  pop,
  knock,
  glass,
  ding,
  metal,
  punch,
  book,
  door,
  dice,
  cards,
  cloth,
  applause,
  shutter,
  coin,
  page,
  droplet,
  explosion,
  jump,
  powerup,
  alarm,
  ocean,
  wind,
  rain,
  foghorn,
  thunder,
};

/** Built-ins that were removed, each with the one to use instead, so an old score's error says what to write. */
export const REMOVED_INSTRUMENTS: Readonly<Record<string, { since: string; use: InstrumentName }>> = {
  piano: { since: "0.11.0", use: "grandpiano" },
};

/** Why a name is no longer an instrument, and what to use instead; undefined for any other name. */
export function removedInstrument(name: string): string | undefined {
  const removed = REMOVED_INSTRUMENTS[name];
  return removed === undefined ? undefined : `"${name}" was removed in ${removed.since}; use "${removed.use}" instead.`;
}

export function isInstrumentName(name: string): name is InstrumentName {
  return INSTRUMENT_NAMES.some((known) => known === name);
}

export function descriptorOf(name: InstrumentName): InstrumentDescriptor {
  return INSTRUMENTS[name].descriptor;
}

export type { Instrument, InstrumentDescriptor, SynthInput } from "./types.ts";
