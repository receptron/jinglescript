// manageJingleScript: the one tool JingleScript offers to LLMs, independent of how it is carried.
// The MCP server wraps it (text and files); the GUI Chat Protocol plugin wraps it (a ToolResult
// whose `data` a player view renders). Each action calls one library function.
import { z } from "zod";
import { AUDIO_FORMATS, MIME_TYPES } from "./audio-format.ts";
import { encodeAudioBytes, ffmpegAvailable, FfmpegMissingError } from "./encode.ts";
import { removedInstrument } from "./instruments/index.ts";
import { getAuthoringGuide, getInstrument, getSchema, listInstruments, SCHEMA_PARTS, type SchemaPart } from "./llm.ts";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderToFiles } from "./output.ts";
import { scoreToMusicXml } from "./musicxml.ts";
import { deferRender } from "./deferred-renders.ts";
import { RenderFilesFullError, reserveRenderFiles, type RenderFiles, type RenderSlot } from "./render-files.ts";
import { toWav } from "./wav.ts";
import {
  dataUri,
  pendingPlayerData,
  round1,
  toPlayerData,
  VIEWS,
  wantsNotation,
  DEFAULT_VIEW,
  wavPlayerAudio,
  type PlayerAudio,
  type PlayerAudioFormat,
  type PlayerData,
  type Presentation,
} from "./player.ts";
import { PcmInputError } from "./dsp/analysis.ts";
import { AnalysisRangeError, analyzeSound, checkAnalyzeOptions, MAX_ANALYSIS_SECONDS } from "./analyze.ts";
import { render, type RenderProgress, type RenderResult } from "./render.ts";
import "./render-pool.ts";
import { SampleDownloadError } from "./samples/fetch-sample.ts";
import { loadSamples } from "./samples/load.ts";
import { checkSinger, NeutrinoMissingError, NeutrinoVoiceMissingError } from "./singer/neutrino.ts";
import { checkScore, parseScore, type CheckResult, type Score, type ScoreProblem } from "./score.ts";
import type { TimingMap } from "./timing.ts";
import { tagsOf } from "./tags.ts";
import { COMPOSE_NOTE, composeAction } from "./manage-compose.ts";

export const MANAGE_TOOL = "manageJingleScript";
export const MANAGE_ACTIONS = [
  "getGuide",
  "getSchema",
  "listInstruments",
  "getInstrument",
  "checkScore",
  "renderScore",
  "analyzeSound",
  "composeScore",
] as const;
export type ManageAction = (typeof MANAGE_ACTIONS)[number];

/** A score file the tool call names: a `.json` path, relative or absolute, with no `.` / `..` / empty segment. */
export function isScorePath(value: string): boolean {
  if (!value.toLowerCase().endsWith(".json") || value.includes("\0")) return false;
  const segments = value.replace(/^[A-Za-z]:/, "").split(/[\\/]/);
  return segments.every((segment, i) => (segment === "" ? i === 0 : segment !== "." && segment !== ".."));
}

/** The file stem of a score path ("scores/opening.json" → "opening"), when it is a valid one. */
function stemOf(path: string): string | undefined {
  const stem = path
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/\.json$/i, "");
  return stem !== undefined && FILE_STEM.test(stem) ? stem : undefined;
}

/** A file stem: letters, digits, dot, dash, underscore — never a path. */
const FILE_STEM = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;

const REQUIRED: Record<ManageAction, readonly ("instrument" | "score" | "style" | "lyrics")[]> = {
  getGuide: [],
  getSchema: [],
  listInstruments: [],
  getInstrument: ["instrument"],
  checkScore: ["score"],
  renderScore: ["score"],
  analyzeSound: ["score"],
  composeScore: ["style", "lyrics"],
};

export const MANAGE_DESCRIPTION =
  "Write and render jingles and songs (short music, played or sung, with sound effects) plus a timing map an animation can sync to. Start with action getGuide, then getSchema; write a score; checkScore and fix every error; then renderScore. A long score can be written to a .json file and passed as `path` instead of `score`. Only when the user asks for a song composed by YuE2: composeScore writes a melody and chords for lyrics, and the score it saves is rendered with renderScore. To study or compare sounds with numbers instead of ears, analyzeSound renders a score and measures a time window of it (level, spectrum, energy bands, harmonics, envelope).";

export const ManageInputSchema = z
  .object({
    action: z
      .enum(MANAGE_ACTIONS)
      .describe(
        "What to do. The loop: getGuide (how to write a jingle) → getSchema (the exact format) → write a score → checkScore → fix every error → renderScore. listInstruments / getInstrument show the sounds. analyzeSound measures a rendered window (to compare two versions of a sound, give both the same notes, seed and window). composeScore has YuE2 (an AI composer) write a melody and chords for lyrics, only when the user asks for that.",
      ),
    part: z
      .enum(SCHEMA_PARTS)
      .optional()
      .describe('getSchema: one part only ("score" is the whole format, "instrument" a custom instrument\'s, "timing" the timing map\'s).'),
    instrument: z.string().optional().describe("getInstrument: the instrument or sound effect's name."),
    score: z
      .unknown()
      .optional()
      .describe(
        "checkScore, renderScore: the score as a JSON object (format jinglescript/1). A JSON string is accepted too. Give `score` or `path`, not both.",
      ),
    path: z
      .string()
      .optional()
      .describe(
        "checkScore, renderScore: path of a score file (.json) to read instead of passing `score` — better for long scores. Relative to the project directory, or absolute. Give `score` or `path`, not both.",
      ),
    fileName: z
      .string()
      .regex(FILE_STEM, { error: 'fileName is a plain file stem such as "opening" — no folders, no extension.' })
      .optional()
      .describe(
        'renderScore: file stem for the outputs (default: the score file\'s name with `path`, otherwise "jingle"; a host that keeps renders as files answers with their paths, `audioFile` and `timingFile`, and never overwrites an earlier render: a taken name becomes "<stem>-2", "<stem>-3" …). composeScore: file stem of the score it saves (default "song"); when that name is taken it saves as "<stem>-2", "<stem>-3" …, never over an earlier score, and answers with the path it used.',
      ),
    format: z.enum(AUDIO_FORMATS).optional().describe('renderScore: "wav" (default), "mp3" or "ogg" (MP3 and OGG need ffmpeg).'),
    view: z
      .enum(VIEWS)
      .optional()
      .describe(
        'renderScore: leave it out. The player shows a score with pitched notes as sheet music (with a cursor following playback) and the user can switch to the waveform there; a score of sound effects only shows its waveform. Give "waveform" only when the user asks to see the waveform instead of the notes ("notation" is the default). checkScore: "notation" also reports what the sheet music had to round or shorten. Only where a player view shows the result.',
      ),
    autoplay: z
      .boolean()
      .optional()
      .describe("renderScore: true to start playing as soon as the player appears (once). Only where a player view shows the result."),
    autoplayDelay: z
      .number()
      .min(0)
      .max(30)
      .optional()
      .describe(
        "renderScore with autoplay: seconds the player waits after it appears before it plays. Default: at once, or in a voice chat until you have spoken and fallen quiet. Set it when you will say more than a few words after renderScore.",
      ),
    notifyWhenDone: z
      .boolean()
      .optional()
      .describe(
        'renderScore: true to be told when the user has heard it to the end: the player then sends you one message ("Finished playing …") and you can go on (ask a question about it, play the next exercise). Until then say no more than a few words that it is about to play. Do not wait for it where no player view is shown.',
      ),
    includeTiming: z
      .boolean()
      .optional()
      .describe(
        "renderScore: true to get the whole timing map back (every beat, note and lyric syllable). By default only its summary comes back — tempo, duration, cues, audibleUntil, note counts — which is enough to check that cues land where intended.",
      ),
    windowStart: z
      .number()
      .min(0)
      .optional()
      .describe(
        "analyzeSound: start of the analyzed window, seconds from the start of the audio (default 0). Start a little before a hit's onset to measure its rise.",
      ),
    windowEnd: z
      .number()
      .positive()
      .optional()
      .describe(
        `analyzeSound: end of the window, seconds (default: the end of the audio, at most ${MAX_ANALYSIS_SECONDS} s after the start; an end past the audio is clamped, and the answer says the window used). At most ${MAX_ANALYSIS_SECONDS} s.`,
      ),
    fundamentalHz: z
      .number()
      .positive()
      .optional()
      .describe("analyzeSound: the sound's fundamental in Hz; adds the levels of its first eight harmonics relative to the first (e.g. 55 for A1)."),
    style: z
      .string()
      .min(1)
      .optional()
      .describe(
        `composeScore: genre, instruments, voice, language and tempo for YuE2, e.g. "Japanese, bright children's TV jingle, marimba, female vocal, 120 BPM". ${COMPOSE_NOTE}`,
      ),
    lyrics: z
      .string()
      .min(1)
      .optional()
      .describe(
        'composeScore: the words, in sections YuE2 writes a melody for: "[Verse]\\nline\\nline\\n\\n[Chorus]\\nline". One melody note per mora: to be sung (`sing`), write them in hiragana or katakana (no kanji, no English).',
      ),
    seed: z.int().min(0).optional().describe("composeScore: YuE2's sampling seed (default 1); another seed gives another melody."),
    section: z
      .string()
      .optional()
      .describe(
        'composeScore: keep only this section of the song YuE2 plans (it plans whole songs even for one line), e.g. "chorus", "chorus_2" for the second chorus. Without it the whole song is kept; the answer lists the sections.',
      ),
    sing: z.boolean().optional().describe("composeScore: true to have NEUTRINO sing the lyrics on the melody (they must be kana)."),
    voice: z.string().optional().describe("composeScore: the NEUTRINO voice to sing with (implies `sing`)."),
    melody: z.string().optional().describe('composeScore: the instrument playing the melody (default "marimba"; with `sing` it doubles the voice).'),
  })
  .superRefine((input, ctx) => {
    for (const field of REQUIRED[input.action]) {
      if (field === "score") {
        if (input.score === undefined && input.path === undefined) {
          ctx.addIssue({ code: "custom", path: ["score"], message: `${input.action} needs \`score\` (the score itself) or \`path\` (a score file).` });
        } else if (input.score !== undefined && input.path !== undefined) {
          ctx.addIssue({ code: "custom", path: ["path"], message: "Give `score` or `path`, not both." });
        }
      } else if (input[field] === undefined) {
        ctx.addIssue({ code: "custom", path: [field], message: `${input.action} needs \`${field}\`.` });
      }
    }
  });

export type ManageInput = z.infer<typeof ManageInputSchema>;

export interface ManageResult {
  /** For the LLM. */
  text: string;
  isError: boolean;
  /** For a view: present after a successful renderScore when `player` was asked for. */
  player?: PlayerData;
}

export interface ManageOptions {
  /**
   * Reads a score file named by `path` (already checked to be a `.json` path). The carrier decides
   * what a path may reach and what a relative one is relative to. Without it, `path` is refused.
   */
  readScoreFile?: (path: string) => Promise<string>;
  /** Write renders here (MCP). Without it (and without `renderFiles`), renderScore writes no files. */
  outDir?: string;
  /**
   * Keeps every render's audio and timing map as files through the carrier's file access (a GUI
   * Chat host's workspace), and tells the model their paths, for a tool that animates to the song.
   * A render never takes an earlier one's names: "<stem>-2", "<stem>-3" … Not used with `outDir`.
   */
  renderFiles?: RenderFiles;
  /** Build PlayerData for a view (GUI Chat Protocol). */
  player?: boolean;
  /**
   * With `player`: when the audio takes longer than `waitMs` (default DEFER_WAIT_MS), answer
   * renderScore without it; with `waitMs` 0, always. The PlayerData is then `pending` (the score,
   * sheet music and timing, no audio) and the view collects the finished one with
   * awaitDeferredPlayer. Only for a carrier whose view can call back.
   */
  deferAudio?: boolean | { waitMs: number };
  /**
   * Saves a file the tool made (composeScore's score, named "<stem>.json", and its ABC) and returns
   * the path the model gives back as `path` — or undefined, without writing, when a file of that
   * name exists: it never overwrites (composeScore then tries "<stem>-2", "<stem>-3", …). Without
   * it, composeScore returns the score itself.
   */
  saveFile?: (name: string, content: string) => Promise<string | undefined>;
}

/** How long a deferred renderScore waits for the audio before answering without it: a short jingle is done by then. */
export const DEFER_WAIT_MS = 1000;

/** MP3 when ffmpeg is there (small), otherwise 16-bit WAV. */
async function embeddedAudio(result: RenderResult, score: Score): Promise<PlayerAudio> {
  try {
    return { audio: dataUri(MIME_TYPES.mp3, await encodeAudioBytes(result.audio, result.sampleRate, "mp3", tagsOf(score))), mimeType: MIME_TYPES.mp3 };
  } catch (error) {
    if (!(error instanceof FfmpegMissingError)) throw error;
    return wavPlayerAudio(result, score);
  }
}

/** The render as the bytes of an audio file in `format`, tagged like the embedded audio. */
async function audioBytes(result: RenderResult, score: Score, format: PlayerAudioFormat): Promise<Uint8Array> {
  if (format === "mp3") return encodeAudioBytes(result.audio, result.sampleRate, "mp3", tagsOf(score));
  return toWav(result.audio, result.sampleRate, 16, tagsOf(score));
}

/** Whether two paths the model and the carrier use name the same file: as written, but for `\\` (a score path has no `.` or `..` segment). */
const samePath = (a: string, b: string): boolean => a.replaceAll("\\", "/") === b.replaceAll("\\", "/");

/** The files a render is kept as, named before it starts; undefined when the carrier keeps none (or writes to `outDir`). */
async function slotFor(input: ManageInput, options: ManageOptions, stem: string): Promise<RenderSlot | undefined> {
  if (options.outDir !== undefined || options.renderFiles === undefined) return undefined;
  // Read from the very file that holds the stem among the kept files ("jinglescript/song.json"): that
  // score is this render's own. A file of the same name elsewhere is another song's.
  const ownsScore = input.fileName === undefined && input.path !== undefined && samePath(input.path, options.renderFiles.pathOf(`${stem}.json`));
  return reserveRenderFiles(options.renderFiles, stem, (await ffmpegAvailable()) ? "mp3" : "wav", ownsScore);
}

/** The audio a player embeds; with a slot, the same bytes and the timing map are written to its files first. */
async function playerAudio(result: RenderResult, score: Score, slot: RenderSlot | undefined): Promise<PlayerAudio> {
  if (slot === undefined) return embeddedAudio(result, score);
  const bytes = await audioBytes(result, score, slot.format);
  await slot.save(bytes, result.timing);
  return { audio: dataUri(MIME_TYPES[slot.format], bytes), mimeType: MIME_TYPES[slot.format] };
}

/** Where a kept render's files are, for the model to hand to another tool. */
const slotPaths = (slot: RenderSlot | undefined): { audioFile: string; timingFile: string } | Record<string, never> =>
  slot === undefined ? {} : { audioFile: slot.audioFile, timingFile: slot.timingFile };

const TIMING_IN_FILE = "in timingFile, or render again with includeTiming: true";

function parseMaybeJson(score: unknown): unknown {
  if (typeof score !== "string") return score;
  try {
    const parsed: unknown = JSON.parse(score);
    return parsed;
  } catch {
    return score;
  }
}

const json = (value: unknown): string => JSON.stringify(value, null, 2);
/** Reference data (a schema, the instrument list) goes to the model without indentation: the same content, 40% shorter. */
const compact = (value: unknown): string => JSON.stringify(value);

/** What the score schema says about `instruments` here: their own format is a part of its own, which few scores need. */
const CUSTOM_INSTRUMENTS_STUB = {
  type: "object",
  description:
    'Custom instruments and effects, by name, used in tracks like built-ins: { "softBell": { "base": "glockenspiel", "params": { "decay": 1.5 } } }. Only when no built-in fits; the format of one is getSchema with part "instrument".',
};

/**
 * The schema the model reads: the whole score's leaves out the format of custom instruments
 * (half its length), which getSchema with part "instrument" gives.
 */
function schemaForModel(part: SchemaPart | undefined): Record<string, unknown> {
  const schema = getSchema(part);
  if ((part ?? "score") !== "score") return schema;
  const properties: unknown = schema.properties;
  if (typeof properties !== "object" || properties === null) return schema;
  return { ...schema, properties: { ...properties, instruments: CUSTOM_INSTRUMENTS_STUB } };
}

/** The score the call gave: inline, or read from `path`; or the answer to send back when that fails. */
async function scoreOf(input: ManageInput, options: ManageOptions): Promise<{ ok: true; score: unknown } | { ok: false; result: ManageResult }> {
  const path = input.path;
  if (path === undefined) return { ok: true, score: parseMaybeJson(input.score) };
  const failed = (text: string): { ok: false; result: ManageResult } => ({ ok: false, result: { text, isError: true } });
  if (!isScorePath(path)) return failed(`\`path\` must name a .json file, without \`.\` or \`..\` segments: ${JSON.stringify(path)}.`);
  if (options.readScoreFile === undefined) return failed("This host cannot read files: pass the score itself as `score` instead of `path`.");
  let text: string;
  try {
    text = await options.readScoreFile(path);
  } catch (error) {
    return failed(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}. Check the path, or pass the score itself as \`score\`.`);
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return { ok: true, score: parsed };
  } catch (error) {
    return failed(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}.`);
  }
}

/** The timing map without its per-beat, per-note and per-syllable lists, which are long and rarely needed by the LLM. */
function timingSummary(timing: TimingMap, trackCount: number, fullTimingAt: string) {
  const notesPerTrack = Array.from({ length: trackCount }, () => 0);
  for (const note of timing.notes) notesPerTrack[note.track] = (notesPerTrack[note.track] ?? 0) + 1;
  return {
    format: timing.format,
    tempo: timing.tempo,
    duration: timing.duration,
    cues: timing.cues,
    audibleUntil: timing.audibleUntil,
    notesPerTrack,
    ...(timing.lyrics ? { lyricLines: timing.lyrics.length } : {}),
    omitted: `beats, notes${timing.lyrics ? " and lyrics" : ""} — ${fullTimingAt}`,
  };
}

/** Writes the score's sheet music next to its audio; undefined when it has none to write. */
async function writeNotation(score: Score, dir: string, stem: string): Promise<string | undefined> {
  const musicxml = scoreToMusicXml(score);
  if (musicxml === undefined) return undefined;
  const file = join(dir, `${stem}.musicxml`);
  await writeFile(file, musicxml);
  return file;
}

/** What the player was asked to do with the render. */
function presentationOf(input: ManageInput): Presentation {
  return {
    view: input.view ?? DEFAULT_VIEW,
    autoplay: input.autoplay === true,
    ...(input.autoplayDelay === undefined ? {} : { autoplayDelay: input.autoplayDelay }),
    notifyWhenDone: input.notifyWhenDone === true,
    renderedAt: Date.now(),
  };
}

/** Errors whose message tells the user what to install or set up (ffmpeg, samples, NEUTRINO). */
const isSetupError = (error: unknown): error is Error =>
  error instanceof FfmpegMissingError ||
  error instanceof SampleDownloadError ||
  error instanceof NeutrinoMissingError ||
  error instanceof NeutrinoVoiceMissingError;

/** What to tell the user when the score sings and NEUTRINO or its voice is missing; checked before rendering, so it never surfaces only later (a deferred render). */
function missingSinger(score: Score): ManageResult | undefined {
  try {
    checkSinger(score);
    return undefined;
  } catch (error) {
    if (isSetupError(error)) return { text: error.message, isError: true };
    throw error;
  }
}

/**
 * A valid score that sings, checked for NEUTRINO and its voice too: checkScore answers what
 * renderScore would, so the model learns whether it can sing before it renders (or gives up).
 */
function withSinger(check: CheckResult, raw: unknown): CheckResult {
  if (!check.ok) return check;
  const score = parseScore(raw);
  const track = score.tracks.findIndex((t) => t.sing !== undefined);
  if (track < 0) return check;
  const missing = missingSinger(score);
  if (missing === undefined) return check;
  return { ...check, ok: false, errors: [{ path: `tracks[${track}].sing`, message: missing.text }] };
}

/** The name of the render's files and its title when the score has none. */
const stemFor = (input: ManageInput): string => input.fileName ?? (input.path === undefined ? undefined : stemOf(input.path)) ?? "jingle";

/** How long renderScore waits for the audio before answering without it, or undefined when it always waits. */
function deferWait(options: ManageOptions): number | undefined {
  if (options.player !== true || options.outDir !== undefined || options.deferAudio === undefined || options.deferAudio === false) return undefined;
  return options.deferAudio === true ? DEFER_WAIT_MS : options.deferAudio.waitMs;
}

/** A renderScore call that passed its checks: what to render, under which name, and the files it is kept as. */
interface RenderJob {
  input: ManageInput;
  score: Score;
  /** The score as it was written, for the player to give back. */
  written: unknown;
  stem: string;
  warnings: readonly ScoreProblem[];
  slot: RenderSlot | undefined;
}

async function renderAction(input: ManageInput, options: ManageOptions): Promise<ManageResult> {
  const source = await scoreOf(input, options);
  if (!source.ok) return source.result;
  const check = checkScore(source.score, { notation: input.view === "notation" });
  if (!check.ok) return { text: json({ ok: false, errors: check.errors }), isError: true };
  const score = parseScore(source.score);
  const stem = stemFor(input);
  const missing = missingSinger(score);
  if (missing !== undefined) return missing;
  let slot: RenderSlot | undefined;
  try {
    slot = await slotFor(input, options, stem);
  } catch (error) {
    if (error instanceof RenderFilesFullError) return { text: error.message, isError: true };
    throw error;
  }
  const job: RenderJob = { input, score, written: source.score, stem, warnings: check.warnings, slot };
  const waitMs = deferWait(options);
  return waitMs === undefined ? renderNow(job, options) : deferredRenderAction(job, waitMs);
}

/**
 * analyzeSound: renders the score (nothing is written or shown) and measures a window of the final
 * PCM. One-note scores with `master.reverb` "none" isolate an instrument.
 */
async function analyzeAction(input: ManageInput, options: ManageOptions): Promise<ManageResult> {
  const source = await scoreOf(input, options);
  if (!source.ok) return source.result;
  const check = checkScore(source.score);
  if (!check.ok) return { text: json({ ok: false, errors: check.errors }), isError: true };
  const score = parseScore(source.score);
  const missing = missingSinger(score);
  if (missing !== undefined) return missing;
  const range = {
    ...(input.windowStart === undefined ? {} : { start: input.windowStart }),
    ...(input.windowEnd === undefined ? {} : { end: input.windowEnd }),
  };
  try {
    checkAnalyzeOptions({ ...range, ...(input.fundamentalHz === undefined ? {} : { fundamentalHz: input.fundamentalHz }) });
    const analysis = await analyzeSound(score, {
      ...range,
      ...(input.fundamentalHz === undefined ? {} : { fundamentalHz: input.fundamentalHz }),
      samples: await loadSamples(score),
    });
    return { text: compact({ ok: true, ...analysis, warnings: check.warnings }), isError: false };
  } catch (error) {
    if (error instanceof AnalysisRangeError || error instanceof PcmInputError || isSetupError(error)) return { text: error.message, isError: true };
    throw error;
  }
}

/** A render that is done: its files in `outDir` (MCP), and the audio a player embeds (also written to the job's slot). */
interface Rendered {
  result: RenderResult;
  files?: { audio: string; timing: string };
  audio?: PlayerAudio;
}

async function rendered(job: RenderJob, options: ManageOptions): Promise<Rendered> {
  const { input, score, stem, slot } = job;
  try {
    if (options.outDir !== undefined) {
      const { result, ...files } = await renderToFiles(score, options.outDir, stem, { format: input.format ?? "wav" });
      return { result, files, ...(options.player === true ? { audio: await embeddedAudio(result, score) } : {}) };
    }
    const result = await render(score, { samples: await loadSamples(score) });
    return { result, ...(options.player === true || slot !== undefined ? { audio: await playerAudio(result, score, slot) } : {}) };
  } catch (error) {
    slot?.release();
    throw error;
  }
}

/** renderScore that answers when the audio is there. */
async function renderNow(job: RenderJob, options: ManageOptions): Promise<ManageResult> {
  const { input, score, stem, slot } = job;
  let done: Rendered;
  try {
    done = await rendered(job, options);
  } catch (error) {
    if (isSetupError(error)) return { text: error.message, isError: true };
    throw error;
  }
  const { result, files, audio } = done;
  const notationFile =
    files && options.outDir !== undefined && wantsNotation(score, input.view ?? "waveform") ? await writeNotation(score, options.outDir, stem) : undefined;
  const summary = {
    ok: true,
    ...(files ? { audio: files.audio, timingFile: files.timing } : {}),
    ...slotPaths(slot),
    ...(notationFile === undefined ? {} : { notationFile }),
    ...renderSummary(input, score, result, job.warnings, files || slot ? TIMING_IN_FILE : FULL_TIMING_AT),
  };
  if (options.player !== true || audio === undefined) return { text: json(summary), isError: false };
  const player = { ...toPlayerData(score, result, stem, audio, presentationOf(input)), written: job.written };
  return { text: json(summary), isError: false, player };
}

function renderSummary(input: ManageInput, score: Score, result: RenderResult, warnings: readonly ScoreProblem[], fullTimingAt: string) {
  return {
    loudness: round1(result.stats.loudness),
    truePeak: round1(result.stats.truePeak),
    limitingDb: round1(result.stats.limitingDb),
    belowLoudnessTarget: result.stats.limitedByPeak,
    warnings,
    timing: input.includeTiming ? result.timing : timingSummary(result.timing, score.tracks.length, fullTimingAt),
  };
}

/** The audio for a player, rendered and embedded; `renderedAt` is when it was ready. */
async function renderPlayer(
  score: Score,
  stem: string,
  presentation: Presentation,
  slot: RenderSlot | undefined,
  onProgress?: (progress: RenderProgress) => void,
): Promise<{ result: RenderResult; player: PlayerData }> {
  try {
    const result = await render(score, { samples: await loadSamples(score), ...(onProgress ? { onProgress } : {}) });
    const player = toPlayerData(score, result, stem, await playerAudio(result, score, slot), { ...presentation, renderedAt: Date.now() });
    return { result, player };
  } catch (error) {
    slot?.release();
    throw error;
  }
}

const FULL_TIMING_AT = "render again with includeTiming: true to get them";

/**
 * renderScore for a view that can collect the audio later: the finished result when the audio is
 * ready within `waitMs`, else (and always when `waitMs` is 0) a `pending` player at once while the
 * render goes on.
 */
async function deferredRenderAction(job: RenderJob, waitMs: number): Promise<ManageResult> {
  const { input, score, written, stem, warnings, slot } = job;
  const presentation = presentationOf(input);
  let progress: RenderProgress | undefined;
  const rendering = renderPlayer(score, stem, presentation, slot, (latest) => (progress = latest)).then(({ result, player }) => ({
    result,
    player: { ...player, written },
  }));
  let done: { result: RenderResult; player: PlayerData } | undefined;
  try {
    // A render that runs in place (no worker) can finish before even a 0 ms timer: 0 does not wait at all.
    done = waitMs <= 0 ? undefined : await Promise.race([rendering, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), waitMs))]);
  } catch (error) {
    if (isSetupError(error)) return { text: error.message, isError: true };
    throw error;
  }
  if (done !== undefined)
    return {
      text: json({ ok: true, ...slotPaths(slot), ...renderSummary(input, score, done.result, warnings, slot ? TIMING_IN_FILE : FULL_TIMING_AT) }),
      isError: false,
      player: done.player,
    };
  const id = deferRender(
    rendering.then(({ player }) => player),
    () => progress,
  );
  const player = { ...pendingPlayerData(score, stem, presentation, id), written };
  const summary = {
    ok: true,
    audio: `still rendering: the player shows the score now and plays it when the audio is ready (loudness and true peak are not known yet${slot ? "; audioFile and timingFile are written then" : ""})`,
    ...slotPaths(slot),
    warnings,
    timing: input.includeTiming ? player.timing : timingSummary(player.timing, score.tracks.length, FULL_TIMING_AT),
  };
  return { text: json(summary), isError: false, player };
}

export async function manage(input: ManageInput, options: ManageOptions = {}): Promise<ManageResult> {
  switch (input.action) {
    case "getGuide":
      return { text: getAuthoringGuide(), isError: false };
    case "getSchema":
      return { text: compact(schemaForModel(input.part)), isError: false };
    case "listInstruments":
      return { text: compact(listInstruments()), isError: false };
    case "getInstrument": {
      const name = input.instrument ?? "";
      const info = getInstrument(name);
      if (info) return { text: json(info), isError: false };
      const unknown = removedInstrument(name) ?? `Unknown instrument "${name}".`;
      return {
        text: `${unknown} Available: ${listInstruments()
          .map((i) => i.name)
          .join(", ")}.`,
        isError: true,
      };
    }
    case "checkScore": {
      const source = await scoreOf(input, options);
      return source.ok
        ? { text: json(withSinger(checkScore(source.score, { notation: input.view === "notation" }), source.score)), isError: false }
        : source.result;
    }
    case "renderScore":
      return renderAction(input, options);
    case "analyzeSound":
      return analyzeAction(input, options);
    case "composeScore":
      return composeAction(input, options, withSinger);
  }
}

/** The tool's input as JSON Schema (for function-calling hosts), from the same zod schema. */
export function manageInputJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ManageInputSchema, { io: "input", target: "draft-2020-12" });
}
