// analyzeSound: renders a score and measures a window of the finished PCM (src/dsp/analysis.ts). The
// report is not part of the timing map and the render is the same one renderScore makes. To study one
// instrument, analyze a one-note score with `master.reverb` "none" (and, to keep its level as the
// engine made it, `master.limiter` false: that only stops the peak limiting; the loudness is still
// normalised, with the true peak capping the gain).
import { analyzePcm, validatePcm, type PcmAnalysis } from "./dsp/analysis.ts";
import { render, type RenderOptions } from "./render.ts";
import type { Score } from "./score.ts";

/** The longest window analyzed, seconds: the work (and the report's meaning) stays bounded. */
export const MAX_ANALYSIS_SECONDS = 30;

/** What the analysis measures: the audio the master stage hands to the encoder. */
export const ANALYSIS_STAGE = "master output: mixed, reverb, loudness-normalised, limited and faded, before encoding";

export interface AnalyzeOptions {
  /** Window start, seconds from the start of the audio (default 0). */
  start?: number;
  /** Window end, seconds (default: the end of the audio, or start + MAX_ANALYSIS_SECONDS if that is sooner). */
  end?: number;
  /** A positive frequency in Hz: report its first eight harmonics. */
  fundamentalHz?: number;
  /** Passed to render(): recorded samples for sampled instruments. */
  samples?: NonNullable<RenderOptions["samples"]>;
}

export interface SoundAnalysis extends PcmAnalysis {
  /** The window actually analyzed. */
  window: { startSeconds: number; endSeconds: number; seconds: number; samples: number };
  sampleRate: number;
  channels: number;
  stage: string;
}

/** A window or option that cannot be analyzed; the message says what to give instead. */
export class AnalysisRangeError extends Error {
  override readonly name = "AnalysisRangeError";
}

/** Rejects ranges that can never be analyzed, before anything is rendered. */
export function checkAnalyzeOptions(options: AnalyzeOptions): void {
  const { start, end, fundamentalHz } = options;
  const finite = (name: string, value: number | undefined) => {
    if (value !== undefined && !Number.isFinite(value)) throw new AnalysisRangeError(`${name} must be a finite number of seconds (got ${value}).`);
  };
  finite("start", start);
  finite("end", end);
  if (start !== undefined && start < 0) throw new AnalysisRangeError(`start is ${start}: a window starts at 0 s or later.`);
  if (end !== undefined && end <= (start ?? 0)) throw new AnalysisRangeError(`end (${end} s) must be after start (${start ?? 0} s).`);
  if (end !== undefined && end - (start ?? 0) > MAX_ANALYSIS_SECONDS) {
    throw new AnalysisRangeError(`The window is ${end - (start ?? 0)} s; at most ${MAX_ANALYSIS_SECONDS} s can be analyzed at once. Give a shorter start/end.`);
  }
  if (fundamentalHz !== undefined && !(Number.isFinite(fundamentalHz) && fundamentalHz > 0)) {
    throw new AnalysisRangeError(`fundamentalHz must be a positive frequency in Hz (got ${fundamentalHz}).`);
  }
}

/** The sample range of a window on audio of `length` samples; the end is clamped to the audio, a start beyond it is an error (known only once the audio exists, so analyzeSound reports it after rendering). */
function sampleRange(options: AnalyzeOptions, length: number, sampleRate: number): { from: number; to: number } {
  const startSeconds = options.start ?? 0;
  const audioSeconds = length / sampleRate;
  if (startSeconds >= audioSeconds) {
    throw new AnalysisRangeError(`start (${startSeconds} s) is not inside the audio, which is ${audioSeconds.toFixed(3)} s long.`);
  }
  const endSeconds = Math.min(options.end ?? startSeconds + MAX_ANALYSIS_SECONDS, audioSeconds, startSeconds + MAX_ANALYSIS_SECONDS);
  return { from: Math.round(startSeconds * sampleRate), to: Math.min(length, Math.round(endSeconds * sampleRate)) };
}

/** Window times to a microsecond, so a one-sample window keeps a non-zero duration. */
const roundWindow = (seconds: number): number => Math.round(seconds * 1e6) / 1e6;

/** Pure part of analyzeSound: measures a window of PCM that is already rendered. */
export function analyzeRendered(audio: readonly Float32Array[], sampleRate: number, options: AnalyzeOptions = {}): SoundAnalysis {
  validatePcm(audio, sampleRate);
  checkAnalyzeOptions(options);
  const { from, to } = sampleRange(options, audio[0]?.length ?? 0, sampleRate);
  if (to <= from) throw new AnalysisRangeError("The window holds no samples; give a longer start/end.");
  const windowed = audio.map((channel) => channel.subarray(from, to));
  const analysis = analyzePcm(windowed, sampleRate, options.fundamentalHz === undefined ? {} : { fundamentalHz: options.fundamentalHz });
  return {
    window: {
      startSeconds: roundWindow(from / sampleRate),
      endSeconds: roundWindow(to / sampleRate),
      seconds: roundWindow((to - from) / sampleRate),
      samples: to - from,
    },
    sampleRate,
    channels: windowed.length,
    stage: ANALYSIS_STAGE,
    ...analysis,
  };
}

/** Renders `score` (as renderScore does, at the default sample rate and its own seed) and analyzes a window of the result. */
export async function analyzeSound(score: Score, options: AnalyzeOptions = {}): Promise<SoundAnalysis> {
  checkAnalyzeOptions(options);
  const result = await render(score, options.samples === undefined ? {} : { samples: options.samples });
  return analyzeRendered(result.audio, result.sampleRate, options);
}
