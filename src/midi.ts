// Score → Standard MIDI File (type 1), for editing the jingle in a DAW or notation program. Built
// from the same expanded events as the audio, so every note sits where it sounds: one MIDI track
// per score track, General MIDI sounds for the built-ins, cues as markers and lyrics as lyric
// events. Sound effects with no General MIDI equivalent (a whoosh, a laser) become markers named
// after the effect, so their place is kept.
import type { Expanded, NoteEvent, PedalSpan } from "./events.ts";
import { isInstrumentName, type InstrumentName } from "./instruments/index.ts";
import { pitchToMidi } from "./pitch.ts";
import { expandOrThrow } from "./render.ts";
import { JingleScriptError, type Score } from "./score.ts";
import { secondsToBeats } from "./time.ts";

export const MIDI_MIME_TYPE = "audio/midi";

/** Ticks per quarter note. */
const PPQ = 480;
const DRUM_CHANNEL = 9;
/** A MIDI file counts its tracks in 16 bits. */
const MAX_TRACKS = 0xffff;
const TIMING_TRACK_NAME = "cues";

/**
 * A General MIDI program (0-based) on a melodic channel (`key`: the key an unpitched sound plays),
 * a key on the drum channel, or only a marker.
 */
type GmSound = { program: number; key?: number } | { drum: number } | { marker: true };

const GM: Record<InstrumentName, GmSound> = {
  marimba: { program: 12 },
  xylophone: { program: 13 },
  glockenspiel: { program: 9 },
  vibraphone: { program: 11 },
  musicbox: { program: 10 },
  grandpiano: { program: 0 },
  electricpiano: { program: 4 },
  organ: { program: 16 },
  ukulele: { program: 24 },
  shamisen: { program: 106 },
  shakuhachi: { program: 77 },
  piccolo: { program: 72 },
  trumpet: { program: 56 },
  clap: { drum: 39 },
  clock: { drum: 76 },
  knock: { drum: 77 },
  impact: { drum: 49 },
  pistol: { program: 127, key: 60 },
  footsteps: { marker: true },
  heels: { marker: true },
  tapdance: { marker: true },
  laser: { marker: true },
  whoosh: { marker: true },
  riser: { marker: true },
  pop: { marker: true },
  glass: { marker: true },
  ding: { program: 14, key: 72 },
  metal: { marker: true },
  punch: { marker: true },
  book: { marker: true },
  door: { marker: true },
  dice: { marker: true },
  cards: { marker: true },
  cloth: { marker: true },
  applause: { program: 126, key: 60 },
  shutter: { marker: true },
  coin: { marker: true },
  page: { marker: true },
  droplet: { marker: true },
  golf: { marker: true },
  explosion: { marker: true },
  jump: { marker: true },
  powerup: { marker: true },
  alarm: { marker: true },
  ocean: { marker: true },
  wind: { marker: true },
  rain: { marker: true },
  foghorn: { marker: true },
  thunder: { marker: true },
  stream: { marker: true },
  crickets: { marker: true },
  frogs: { marker: true },
  birds: { marker: true },
  crowd: { marker: true },
  fire: { marker: true },
  chime: { marker: true },
  engine: { marker: true },
  screech: { marker: true },
  crash: { marker: true },
  heartbeat: { marker: true },
  magic: { marker: true },
  sword: { marker: true },
  ui: { marker: true },
  phone: { marker: true },
  train: { marker: true },
  water: { marker: true },
  siren: { marker: true },
  typing: { marker: true },
  gong: { marker: true },
  horror: { marker: true },
  glitch: { marker: true },
};

interface Resolved {
  sound: GmSound;
  /** Semitones from the written pitch to the sounding one. */
  shift: number;
  /** Seconds after the note's onset that the sound starts (a delayed layer). */
  delay: number;
}

/**
 * What a track's instrument is in General MIDI, and how far it transposes: a custom instrument
 * sounds like the built-in it is based on (the first layer's, for a stack), adding each tweak's
 * transpose and layer delay on the way; one built from blocks sounds like a piano, or is a marker
 * when unpitched.
 */
function resolveSound(name: string, score: Score, expanded: Expanded, seen: ReadonlySet<string> = new Set()): Resolved {
  if (isInstrumentName(name)) return { sound: GM[name], shift: expanded.instruments.get(name)?.descriptor.transpose ?? 0, delay: 0 };
  const definition = score.instruments?.[name];
  let step: { base: string; transpose?: number; delay?: number } | undefined;
  if (definition !== undefined && "base" in definition) step = definition;
  else if (definition !== undefined && "layers" in definition) step = definition.layers[0];
  if (step !== undefined && !seen.has(step.base)) {
    const base = resolveSound(step.base, score, expanded, new Set([...seen, name]));
    return { sound: base.sound, shift: base.shift + (step.transpose ?? 0), delay: base.delay + (step.delay ?? 0) };
  }
  const descriptor = expanded.instruments.get(name)?.descriptor;
  return { sound: descriptor?.pitched === true ? { program: 0 } : { marker: true }, shift: descriptor?.transpose ?? 0, delay: 0 };
}

interface MidiEvent {
  tick: number;
  /** Order among events on one tick: meta first, then pedal up, pedal down, note-offs, note-ons. */
  order: number;
  bytes: number[];
}

const encoder = new TextEncoder();

function varLength(value: number): number[] {
  const bytes = [value & 0x7f];
  for (let rest = value >>> 7; rest > 0; rest >>>= 7) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}

function meta(tick: number, type: number, data: readonly number[]): MidiEvent {
  return { tick, order: 0, bytes: [0xff, type, ...varLength(data.length), ...data] };
}

const text = (tick: number, type: number, value: string): MidiEvent => meta(tick, type, [...encoder.encode(value)]);

function chunk(type: string, data: readonly number[]): number[] {
  const length = data.length;
  return [...encoder.encode(type), (length >>> 24) & 0xff, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff, ...data];
}

/** A track chunk; it ends at `end` or at its last event, whichever is later. */
function trackChunk(events: MidiEvent[], end: number): number[] {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.order - b.order);
  const data: number[] = [];
  let last = 0;
  for (const event of sorted) {
    data.push(...varLength(event.tick - last), ...event.bytes);
    last = event.tick;
  }
  data.push(...varLength(Math.max(end, last) - last), 0xff, 0x2f, 0x00);
  return chunk("MTrk", data);
}

const velocity = (vel: number): number => Math.min(127, Math.max(1, Math.round(vel * 127)));

interface Played {
  key: number;
  on: number;
  off: number;
  velocity: number;
}

/** Drum hits are a sixteenth note long: a drum channel ignores note-offs, but editors draw them. */
const DRUM_TICKS = PPQ / 4;

/**
 * Each pitch of each event as a key held from its onset (`delay` later) for its hold (`ticks`
 * instead, when given). A note that would start at or after `end` is left out: the audio has stopped.
 */
function playedKeys(
  events: readonly NoteEvent[],
  toTick: (seconds: number) => number,
  keyOf: (pitch: string | undefined) => number | undefined,
  timing: { delay: number; ticks: number | undefined; end: number },
): Played[] {
  const played: Played[] = [];
  for (const event of events) {
    const pitches: (string | undefined)[] = event.pitches.length > 0 ? event.pitches : [undefined];
    pitches.forEach((pitch, voice) => {
      const level = event.vel * (event.strum?.weights[voice] ?? 1);
      const key = keyOf(pitch);
      // A silent note (vel 0) is left out: velocity 0 would be a note-off.
      if (level <= 0 || key === undefined || key < 0 || key > 127) return;
      const start = event.seconds + timing.delay + (event.strum?.offsets[voice] ?? 0);
      const on = toTick(start);
      if (on >= timing.end) return;
      const off = timing.ticks === undefined ? toTick(start + event.hold) : on + timing.ticks;
      played.push({ key, on, off: Math.max(on + 1, off), velocity: velocity(level) });
    });
  }
  return played;
}

/**
 * On one channel a key sounds once, whichever track plays it. Notes of a key struck together — at
 * most a tick apart, one after another — end together, at the latest end (or the first note-off
 * would stop them all); the key ends a tick before it is struck again, so the note-off comes first
 * whichever track chunk a player merges first; and nothing sounds past `end`, where the audio stops.
 */
function fitChannel(notes: readonly Played[], end: number): void {
  const byKey = new Map<number, Played[]>();
  for (const note of notes) byKey.set(note.key, [...(byKey.get(note.key) ?? []), note]);
  for (const keyNotes of byKey.values()) {
    const sorted = [...keyNotes].sort((a, b) => a.on - b.on);
    const runs: Played[][] = [];
    for (const note of sorted) {
      const run = runs.at(-1);
      const last = run?.at(-1);
      if (run !== undefined && last !== undefined && note.on - last.on <= 1) run.push(note);
      else runs.push([note]);
    }
    runs.forEach((run, i) => {
      const lastOn = run.at(-1)?.on ?? 0;
      const nextOn = runs[i + 1]?.[0]?.on;
      const off = Math.min(Math.max(...run.map((note) => note.off)), nextOn === undefined ? end : nextOn - 1, end);
      for (const note of run) note.off = Math.max(lastOn + 1, off);
    });
  }
}

const MELODIC_CHANNELS = Array.from({ length: 16 }, (_, channel) => channel).filter((channel) => channel !== DRUM_CHANNEL);

/**
 * A channel per melodic track while they last. With more tracks than channels, tracks share by
 * program, since a program change holds for the whole channel; the built-ins use fewer programs
 * than there are channels. A track with a pedal always gets a channel of its own: the sustain pedal
 * holds for the whole channel, and players order events of different tracks at one tick as they
 * please.
 */
function assignChannels(sounds: readonly GmSound[], pedals: readonly (readonly PedalSpan[])[]): (number | undefined)[] {
  const melodic = sounds.flatMap((sound, track) =>
    "program" in sound ? [{ track, group: (pedals[track] ?? []).length > 0 ? `pedal/${track}` : `program/${sound.program}` }] : [],
  );
  const channels: (number | undefined)[] = sounds.map((sound) => ("drum" in sound ? DRUM_CHANNEL : undefined));
  const groups = [...new Set(melodic.map(({ group }) => group))];
  if (groups.length > MELODIC_CHANNELS.length) {
    throw new JingleScriptError([
      {
        path: "tracks",
        message: `MIDI has ${MELODIC_CHANNELS.length} melodic channels; this score needs ${groups.length} (one per sound, and one per track with a pedal).`,
        hint: "Use fewer instruments, or fewer tracks with a pedal.",
      },
    ]);
  }
  if (melodic.length <= MELODIC_CHANNELS.length) {
    melodic.forEach(({ track }, i) => (channels[track] = MELODIC_CHANNELS[i]));
    return channels;
  }
  for (const { track, group } of melodic) channels[track] = MELODIC_CHANNELS[groups.indexOf(group)];
  return channels;
}

/**
 * Sustain pedal (controller 64). At one tick a change of pedal lifts it before putting it down, and
 * the pedal goes down before note-offs (order 1): a key released as the pedal goes down is held, as
 * in the audio.
 */
function pedalEvents(spans: readonly PedalSpan[], channel: number, toTick: (seconds: number) => number, end: number): MidiEvent[] {
  return spans.flatMap((span) => {
    const down = toTick(span.down);
    const up = Math.min(toTick(span.up), end);
    // A stretch shorter than a tick would lift before it goes down, leaving the pedal down.
    if (up <= down) return [];
    return [
      { tick: down, order: 0.8, bytes: [0xb0 | channel, 64, 127] },
      { tick: up, order: 0.6, bytes: [0xb0 | channel, 64, 0] },
    ];
  });
}

/** The first track: copyright (the standard puts it first), name, tempo and a marker per cue. */
function timingTrackEvents(score: Score, expanded: Expanded, toTick: (seconds: number) => number): MidiEvent[] {
  const tempo = Math.round(60_000_000 / expanded.tempo);
  return [
    ...(score.copyright ? [text(0, 0x02, score.copyright)] : []),
    text(0, 0x03, score.title ?? TIMING_TRACK_NAME),
    meta(0, 0x51, [(tempo >>> 16) & 0xff, (tempo >>> 8) & 0xff, tempo & 0xff]),
    ...Object.entries(expanded.cues).map(([name, seconds]) => text(toTick(seconds), 0x06, name)),
  ];
}

/** The score as a Standard MIDI File (type 1). Throws JingleScriptError for a score that does not render. */
export function scoreToMidi(score: Score): Uint8Array {
  const expanded = expandOrThrow(score);
  const toTick = (seconds: number): number => Math.max(0, Math.round(secondsToBeats(seconds, expanded.tempo) * PPQ));
  const timingTrack = timingTrackEvents(score, expanded, toTick);
  const end = toTick(expanded.duration);
  const syllables = expanded.lyrics.flatMap((line) => line.syllables.map((syllable) => ({ track: line.track, ...syllable })));
  const resolved = score.tracks.map((track) => resolveSound(track.instrument, score, expanded));
  const channels = assignChannels(
    resolved.map(({ sound }) => sound),
    expanded.pedals,
  );
  const played = score.tracks.map((_, index): Played[] => {
    const { sound, shift, delay } = resolved[index] ?? { sound: { marker: true }, shift: 0, delay: 0 };
    if ("marker" in sound) return [];
    const keyOf = (pitch: string | undefined): number | undefined => {
      if ("drum" in sound) return sound.drum;
      if (sound.key !== undefined) return sound.key;
      const written = pitch === undefined ? undefined : pitchToMidi(pitch);
      return written === undefined ? undefined : written + shift;
    };
    const own = expanded.events.filter((event) => event.track === index);
    return playedKeys(own, toTick, keyOf, { delay, ticks: "drum" in sound ? DRUM_TICKS : undefined, end });
  });
  for (const channel of new Set(channels)) {
    if (channel !== undefined) fitChannel(played.filter((_, index) => channels[index] === channel).flat(), end);
  }
  const tracks = score.tracks.map((track, index) => {
    const sound = resolved[index]?.sound;
    const channel = channels[index];
    const events: MidiEvent[] = [text(0, 0x03, track.name ?? track.instrument)];
    if (channel === undefined) {
      const own = expanded.events.filter((event) => event.track === index);
      const delay = resolved[index]?.delay ?? 0;
      const ticks = own.map((event) => toTick(event.seconds + delay)).filter((tick) => tick < end);
      events.push(...ticks.map((tick) => text(tick, 0x06, track.instrument)));
    } else {
      if (sound !== undefined && "program" in sound) events.push({ tick: 0, order: 0, bytes: [0xc0 | channel, sound.program] });
      for (const note of played[index] ?? []) {
        events.push({ tick: note.on, order: 2, bytes: [0x90 | channel, note.key, note.velocity] });
        events.push({ tick: note.off, order: 1, bytes: [0x80 | channel, note.key, 0] });
      }
      events.push(...pedalEvents(expanded.pedals[index] ?? [], channel, toTick, end));
    }
    events.push(...syllables.filter((syllable) => syllable.track === index).map((syllable) => text(toTick(syllable.seconds), 0x05, syllable.text)));
    return trackChunk(events, end);
  });
  const count = tracks.length + 1;
  if (count > MAX_TRACKS) {
    throw new JingleScriptError([
      {
        path: "tracks",
        message: `MIDI holds at most ${MAX_TRACKS - 1} tracks; this score has ${tracks.length}.`,
        hint: "Merge tracks that play the same instrument.",
      },
    ]);
  }
  const header = chunk("MThd", [0, 1, count >>> 8, count & 0xff, PPQ >>> 8, PPQ & 0xff]);
  return Uint8Array.from([...header, ...trackChunk(timingTrack, end), ...tracks.flat()]);
}
