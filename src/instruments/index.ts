// The built-in instruments and sound effects (src/sounds/). Adding a name to INSTRUMENT_NAMES without an entry
// in INSTRUMENTS is a type error.
import { clap } from "./clap.ts";
import { electricpiano } from "./electricpiano.ts";
import { grandpiano } from "./grandpiano.ts";
import { glockenspiel } from "./glockenspiel.ts";
import { marimba } from "./marimba.ts";
import { musicbox } from "./musicbox.ts";
import { organ } from "./organ.ts";
import { piccolo } from "./piccolo.ts";
import { shakuhachi } from "./shakuhachi.ts";
import { shamisen } from "./shamisen.ts";
import { trumpet } from "./trumpet.ts";
import { ukulele } from "./ukulele.ts";
import { vibraphone } from "./vibraphone.ts";
import { xylophone } from "./xylophone.ts";
import { alarm } from "../sounds/alarm.ts";
import { birds } from "../sounds/birds.ts";
import { chime } from "../sounds/chime.ts";
import { clock } from "../sounds/clock.ts";
import { crash } from "../sounds/crash.ts";
import { crickets } from "../sounds/crickets.ts";
import { crowd } from "../sounds/crowd.ts";
import { engine } from "../sounds/engine.ts";
import { explosion } from "../sounds/explosion.ts";
import { fire } from "../sounds/fire.ts";
import { foghorn } from "../sounds/foghorn.ts";
import { footsteps } from "../sounds/footsteps.ts";
import { frogs } from "../sounds/frogs.ts";
import { glitch } from "../sounds/glitch.ts";
import { gong } from "../sounds/gong.ts";
import { heartbeat } from "../sounds/heartbeat.ts";
import { heels } from "../sounds/heels.ts";
import { horror } from "../sounds/horror.ts";
import { impact } from "../sounds/impact.ts";
import { jump } from "../sounds/jump.ts";
import { knock } from "../sounds/knock.ts";
import { laser } from "../sounds/laser.ts";
import { magic } from "../sounds/magic.ts";
import { ocean } from "../sounds/ocean.ts";
import { phone } from "../sounds/phone.ts";
import { pistol } from "../sounds/pistol.ts";
import { pop } from "../sounds/pop.ts";
import { powerup } from "../sounds/powerup.ts";
import { rain } from "../sounds/rain.ts";
import { applause, book, cards, cloth, coin, dice, ding, door, droplet, glass, golf, metal, page, punch, shutter } from "../sounds/recorded.ts";
import { riser } from "../sounds/riser.ts";
import { screech } from "../sounds/screech.ts";
import { siren } from "../sounds/siren.ts";
import { stream } from "../sounds/stream.ts";
import { sword } from "../sounds/sword.ts";
import { tapdance } from "../sounds/tapdance.ts";
import { thunder } from "../sounds/thunder.ts";
import { train } from "../sounds/train.ts";
import { typing } from "../sounds/typing.ts";
import { ui } from "../sounds/ui.ts";
import { water } from "../sounds/water.ts";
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
  "electricpiano",
  "organ",
  "ukulele",
  "shamisen",
  "shakuhachi",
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
  "golf",
  "explosion",
  "jump",
  "powerup",
  "alarm",
  "ocean",
  "wind",
  "rain",
  "foghorn",
  "thunder",
  "stream",
  "crickets",
  "frogs",
  "birds",
  "crowd",
  "fire",
  "chime",
  "engine",
  "screech",
  "crash",
  "heartbeat",
  "magic",
  "sword",
  "ui",
  "phone",
  "train",
  "water",
  "siren",
  "typing",
  "gong",
  "horror",
  "glitch",
] as const;
export type InstrumentName = (typeof INSTRUMENT_NAMES)[number];

export const INSTRUMENTS: Record<InstrumentName, Instrument> = {
  marimba,
  xylophone,
  glockenspiel,
  vibraphone,
  musicbox,
  grandpiano,
  electricpiano,
  organ,
  ukulele,
  shamisen,
  shakuhachi,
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
  golf,
  explosion,
  jump,
  powerup,
  alarm,
  ocean,
  wind,
  rain,
  foghorn,
  thunder,
  stream,
  crickets,
  frogs,
  birds,
  crowd,
  fire,
  chime,
  engine,
  screech,
  crash,
  heartbeat,
  magic,
  sword,
  ui,
  phone,
  train,
  water,
  siren,
  typing,
  gong,
  horror,
  glitch,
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
