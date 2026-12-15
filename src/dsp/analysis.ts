// A pure analyzer of finished PCM: level, spectrum, energy by band, harmonics and a hit's envelope.
// No rendering, no I/O, no randomness: the same samples give the same report, bit for bit. All math
// goes through src/dsp/math.ts. A measurement that is undefined for the input is null and says why
// in `notes`; no value in the report is NaN or infinite.
//
// How it measures (the numbers are part of the contract):
// - Spectrum: Welch average of periodic Hann-windowed FFTs of FFT_SIZE samples (fewer for a short
//   window: the largest power of two that fits, at least MIN_FFT_SIZE), 50 % overlap, plus one more
//   segment aligned to the end when the last one does not reach it. Each channel is transformed on
//   its own and the POWERS are averaged, so opposite-polarity channels do not cancel. A bin's power
//   is scaled so that the bins add up to the Hann-weighted mean square of the segments (samples
//   weighted by the squared window), close to but not exactly the window's plain mean square; band
//   fractions come from these bins, band levels are placed on the plain mean square.
// - Rounding: Hz to 0.1, dB to 0.1, fractions to 0.000001, seconds to 0.0001.
import { fft } from "./fft.ts";
import { integratedLoudness, truePeak } from "./loudness.ts";
import * as dmath from "./math.ts";

export const FFT_SIZE = 4096;
export const MIN_FFT_SIZE = 256;
export const ENVELOPE_FRAME_SECONDS = 0.005;
export const MAX_PEAKS = 8;
export const MAX_HARMONICS = 8;
/** Where the energy bands split, Hz; bands above the Nyquist frequency are left out. */
export const BAND_EDGES_HZ = [80, 250, 2000, 8000] as const;
export const BAND_NAMES = ["sub", "low", "mid", "high", "air"] as const;
/** Shortest window integrated loudness is defined for: one BS.1770 gating block. */
export const LUFS_MIN_SECONDS = 0.4;
/** Spectral peaks weaker than this many dB under the strongest are not reported. */
const PEAK_RANGE_DB = 60;
/** Peaks closer than this many bins to a stronger one are its sidelobes, not separate peaks. */
const PEAK_SEPARATION_BINS = 3;
/** A fundamental weaker than this under the strongest peak counts as missing. */
const MISSING_FUNDAMENTAL_DB = 40;

export interface PeakReport {
  frequencyHz: number;
  /** Power relative to the strongest peak, dB (0 for the strongest). */
  relativeDb: number;
}

export interface BandReport {
  name: string;
  fromHz: number;
  toHz: number;
  /** Share of the window's energy in the band, 0–1; the bands add up to 1. */
  fraction: number;
  /** The band's own mean-square level, dBFS: the window's mean-square level plus the fraction. null when the band is empty. */
  levelDbfs: number | null;
}

export interface HarmonicReport {
  n: number;
  frequencyHz: number;
  /** Level relative to the first harmonic, dB; null above the Nyquist frequency. */
  relativeDb: number | null;
  status: "ok" | "above-nyquist";
}

export interface EnvelopeReport {
  frameSeconds: number;
  /** Centre of the loudest frame, seconds from the window's start. */
  peakTimeSeconds: number;
  /** RMS of the loudest frame, dBFS. */
  peakFrameDbfs: number;
  /** 10 % to 90 % of the peak, seconds; null when not resolved (see notes). */
  riseSeconds: number | null;
  /** From the peak to 20 dB below it, seconds; null when the window ends first (see notes). */
  decay20DbSeconds: number | null;
}

export interface PcmAnalysis {
  level: {
    truePeakDbtp: number | null;
    samplePeakDbfs: number | null;
    rmsDbfs: number | null;
    /** Sample peak minus RMS, dB. */
    crestDb: number | null;
    integratedLufs: number | null;
  };
  spectrum: {
    window: "hann";
    fftSize: number;
    hopSize: number;
    segments: number;
    binWidthHz: number;
    peaks: PeakReport[];
  } | null;
  bands: { edgesHz: number[]; bands: BandReport[] } | null;
  harmonics: { fundamentalHz: number; levels: HarmonicReport[] } | null;
  envelope: EnvelopeReport | null;
  /** Why a measurement is null, and caveats about resolution, by measurement ("level.integratedLufs", "spectrum", "envelope.riseSeconds", …). */
  notes: Record<string, string>;
}

export interface PcmAnalysisOptions {
  /** A positive frequency: report the levels of its first eight harmonics. */
  fundamentalHz?: number;
}

const sq = (x: number): number => x * x;
const round = (x: number, scale: number): number => Math.round(x * scale) / scale;
const roundHz = (x: number): number => round(x, 10);
const roundDb = (x: number): number => round(x, 10);
const roundFraction = (x: number): number => round(x, 1000000);
const roundSeconds = (x: number): number => round(x, 10000);
const dbOrNull = (power: number): number | null => (power > 0 ? roundDb(10 * dmath.log10(power)) : null);
const finiteDb = (db: number): number | null => (Number.isFinite(db) ? roundDb(db) : null);

/** Mean square over every sample of every channel. */
function meanSquare(channels: readonly Float32Array[]): number {
  let sum = 0;
  let count = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) sum += sq(channel[i] ?? 0);
    count += channel.length;
  }
  return count === 0 ? 0 : sum / count;
}

function samplePeak(channels: readonly Float32Array[]): number {
  let peak = 0;
  for (const channel of channels) for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i] ?? 0));
  return peak;
}

function levelReport(channels: readonly Float32Array[], sampleRate: number, notes: Record<string, string>): PcmAnalysis["level"] {
  const length = channels[0]?.length ?? 0;
  const peak = samplePeak(channels);
  const ms = meanSquare(channels);
  if (peak === 0) {
    notes["level"] = "The window is silent: no level is defined.";
    return { truePeakDbtp: null, samplePeakDbfs: null, rmsDbfs: null, crestDb: null, integratedLufs: null };
  }
  const samplePeakDb = 20 * dmath.log10(peak);
  const rmsDb = 10 * dmath.log10(ms);
  let integratedLufs: number | null = null;
  if (length / sampleRate < LUFS_MIN_SECONDS)
    notes["level.integratedLufs"] = `The window is shorter than ${LUFS_MIN_SECONDS} s, one loudness gating block: integrated loudness is not defined.`;
  else {
    integratedLufs = finiteDb(integratedLoudness(channels, sampleRate));
    if (integratedLufs === null)
      notes["level.integratedLufs"] = "Every block of the window is below the -70 LUFS absolute gate: integrated loudness is not defined.";
  }
  return {
    truePeakDbtp: finiteDb(truePeak(channels)),
    samplePeakDbfs: roundDb(samplePeakDb),
    rmsDbfs: roundDb(rmsDb),
    crestDb: roundDb(samplePeakDb - rmsDb),
    integratedLufs,
  };
}

// ---- Spectrum ---------------------------------------------------------------------------------

/** The FFT size for a window: FFT_SIZE, or the largest power of two that fits; undefined under MIN_FFT_SIZE. */
export function fftSizeFor(length: number): number | undefined {
  let size = FFT_SIZE;
  while (size > length) size /= 2;
  return size < MIN_FFT_SIZE ? undefined : size;
}

interface Spectrum {
  /** One-sided power per bin 0…size/2, summing to the Hann-weighted mean square of the segments (see the header). */
  power: Float64Array;
  fftSize: number;
  hop: number;
  segments: number;
  binWidthHz: number;
}

function segmentStarts(length: number, size: number, hop: number): number[] {
  const starts: number[] = [];
  for (let start = 0; start + size <= length; start += hop) starts.push(start);
  const last = starts.at(-1) ?? 0;
  if (last + size < length) starts.push(length - size);
  return starts;
}

function averagedSpectrum(channels: readonly Float32Array[], sampleRate: number, size: number): Spectrum {
  const length = channels[0]?.length ?? 0;
  const hop = size / 2;
  const hann = new Float64Array(size);
  let windowEnergy = 0;
  for (let n = 0; n < size; n++) {
    hann[n] = 0.5 - 0.5 * dmath.cos((2 * Math.PI * n) / size);
    windowEnergy += sq(hann[n] ?? 0);
  }
  const starts = segmentStarts(length, size, hop);
  const power = new Float64Array(size / 2 + 1);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (const channel of channels) {
    for (const start of starts) {
      for (let n = 0; n < size; n++) {
        re[n] = (hann[n] ?? 0) * (channel[start + n] ?? 0);
        im[n] = 0;
      }
      fft(re, im);
      for (let k = 0; k <= size / 2; k++) {
        const fold = k === 0 || k === size / 2 ? 1 : 2;
        power[k] = (power[k] ?? 0) + (fold * (sq(re[k] ?? 0) + sq(im[k] ?? 0))) / (size * windowEnergy);
      }
    }
  }
  const runs = channels.length * starts.length;
  for (let k = 0; k < power.length; k++) power[k] = (power[k] ?? 0) / runs;
  return { power, fftSize: size, hop, segments: starts.length, binWidthHz: sampleRate / size };
}

function interpolatedBin(power: Float64Array, k: number): number {
  const a = dmath.log10(power[k - 1] ?? 0);
  const b = dmath.log10(power[k] ?? 0);
  const c = dmath.log10(power[k + 1] ?? 0);
  const curvature = a - 2 * b + c;
  if (!Number.isFinite(curvature) || curvature >= 0) return k;
  return k + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / curvature));
}

function spectralPeaks(spectrum: Spectrum): PeakReport[] {
  const { power, binWidthHz } = spectrum;
  const strongest = power.reduce((m, p) => Math.max(m, p), 0);
  if (strongest <= 0) return [];
  const floor = strongest * dmath.pow(10, -PEAK_RANGE_DB / 10);
  const candidates: number[] = [];
  for (let k = 1; k < power.length - 1; k++) {
    const p = power[k] ?? 0;
    if (p >= floor && p > (power[k - 1] ?? 0) && p >= (power[k + 1] ?? 0)) candidates.push(k);
  }
  candidates.sort((x, y) => (power[y] ?? 0) - (power[x] ?? 0) || x - y);
  const chosen: number[] = [];
  for (const k of candidates) {
    if (chosen.length >= MAX_PEAKS) break;
    if (chosen.every((other) => Math.abs(other - k) >= PEAK_SEPARATION_BINS)) chosen.push(k);
  }
  return chosen.map((k) => ({
    frequencyHz: roundHz(interpolatedBin(power, k) * binWidthHz),
    relativeDb: roundDb(10 * dmath.log10((power[k] ?? 0) / strongest)),
  }));
}

function bandReport(spectrum: Spectrum, sampleRate: number, windowMeanSquare: number): { edgesHz: number[]; bands: BandReport[] } {
  const nyquist = sampleRate / 2;
  const edges = BAND_EDGES_HZ.filter((edge) => edge < nyquist);
  const sums = new Float64Array(edges.length + 1);
  let total = 0;
  spectrum.power.forEach((p, k) => {
    const f = k * spectrum.binWidthHz;
    let band = 0;
    while (band < edges.length && f >= (edges[band] ?? Infinity)) band++;
    sums[band] = (sums[band] ?? 0) + p;
    total += p;
  });
  const bands = [...sums].map((sum, i) => {
    const fraction = total > 0 ? sum / total : 0;
    return {
      name: BAND_NAMES[i] ?? `band${i}`,
      fromHz: i === 0 ? 0 : (edges[i - 1] ?? 0),
      toHz: i < edges.length ? (edges[i] ?? nyquist) : nyquist,
      fraction: roundFraction(fraction),
      levelDbfs: dbOrNull(windowMeanSquare * fraction),
    };
  });
  return { edgesHz: [0, ...edges, nyquist], bands };
}

/** Strongest bin power within one bin of `frequencyHz`. */
function powerNear(spectrum: Spectrum, frequencyHz: number): number {
  const centre = Math.round(frequencyHz / spectrum.binWidthHz);
  let best = 0;
  for (let k = Math.max(0, centre - 1); k <= Math.min(spectrum.power.length - 1, centre + 1); k++) best = Math.max(best, spectrum.power[k] ?? 0);
  return best;
}

function harmonicReport(spectrum: Spectrum, sampleRate: number, fundamentalHz: number, notes: Record<string, string>): PcmAnalysis["harmonics"] {
  if (2 * spectrum.binWidthHz > fundamentalHz) {
    notes["harmonics"] =
      `Unresolved: bins are ${roundHz(spectrum.binWidthHz)} Hz wide, so harmonics of ${fundamentalHz} Hz fall within two bins of each other. Analyze a longer window (the FFT size is ${spectrum.fftSize} samples) or a higher fundamental.`;
    return null;
  }
  const first = powerNear(spectrum, fundamentalHz);
  const strongest = spectrum.power.reduce((m, p) => Math.max(m, p), 0);
  if (first <= 0 || first < strongest * dmath.pow(10, -MISSING_FUNDAMENTAL_DB / 10)) {
    notes["harmonics"] =
      `The fundamental ${fundamentalHz} Hz is missing: it is more than ${MISSING_FUNDAMENTAL_DB} dB under the strongest peak, so levels relative to it are not defined. Check \`fundamentalHz\` against spectrum.peaks.`;
    return null;
  }
  const nyquist = sampleRate / 2;
  const levels: HarmonicReport[] = [];
  for (let n = 1; n <= MAX_HARMONICS; n++) {
    const frequencyHz = n * fundamentalHz;
    if (frequencyHz >= nyquist) levels.push({ n, frequencyHz: roundHz(frequencyHz), relativeDb: null, status: "above-nyquist" });
    else levels.push({ n, frequencyHz: roundHz(frequencyHz), relativeDb: dbOrNull(powerNear(spectrum, frequencyHz) / first), status: "ok" });
  }
  return { fundamentalHz, levels };
}

// ---- Envelope ---------------------------------------------------------------------------------

/** RMS of each non-overlapping frame, channels averaged by power. The partial frame at the end is dropped. */
function frameLevels(channels: readonly Float32Array[], frame: number): Float64Array {
  const count = Math.floor((channels[0]?.length ?? 0) / frame);
  const levels = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (const channel of channels) for (let n = i * frame; n < (i + 1) * frame; n++) sum += sq(channel[n] ?? 0);
    levels[i] = Math.sqrt(sum / (frame * channels.length));
  }
  return levels;
}

/** Time (in frames, counted at frame centres) where the level first reaches `target` at or after `from`, interpolated between frames. */
function crossing(levels: Float64Array, from: number, to: number, target: number, rising: boolean): number | undefined {
  for (let i = from; i <= to; i++) {
    const v = levels[i] ?? 0;
    if (rising ? v < target : v > target) continue;
    const before = levels[i - 1];
    if (before === undefined) return i;
    return i - 1 + (target - before) / (v - before);
  }
  return undefined;
}

function envelopeReport(channels: readonly Float32Array[], sampleRate: number, notes: Record<string, string>): EnvelopeReport | null {
  const frame = Math.round(ENVELOPE_FRAME_SECONDS * sampleRate);
  const levels = frameLevels(channels, frame);
  if (levels.length < 2) {
    notes["envelope"] = `The window is shorter than two ${ENVELOPE_FRAME_SECONDS * 1000} ms frames: no envelope.`;
    return null;
  }
  let peakIndex = 0;
  levels.forEach((v, i) => {
    if (v > (levels[peakIndex] ?? 0)) peakIndex = i;
  });
  const peak = levels[peakIndex] ?? 0;
  if (peak === 0) {
    notes["envelope"] = "The window is silent: no envelope.";
    return null;
  }
  const seconds = (frames: number): number => roundSeconds(((frames - peakIndex) * frame) / sampleRate);
  const t = (frames: number): number => roundSeconds(((frames + 0.5) * frame) / sampleRate);
  const lo = crossing(levels, 0, peakIndex, 0.1 * peak, true);
  const hi = crossing(levels, 0, peakIndex, 0.9 * peak, true);
  let riseSeconds: number | null = null;
  if (lo === undefined || hi === undefined || (levels[0] ?? 0) >= 0.1 * peak) {
    notes["envelope.riseSeconds"] =
      `The level is already above 10 % of the peak in the window's first ${ENVELOPE_FRAME_SECONDS * 1000} ms frame, so the rise is not resolved. Start the window a little before the onset.`;
  } else riseSeconds = roundSeconds(((hi - lo) * frame) / sampleRate);
  const end = crossing(levels, peakIndex + 1, levels.length - 1, 0.1 * peak, false);
  let decay20DbSeconds: number | null = null;
  if (end === undefined) {
    const tail = 20 * dmath.log10(Math.max(levels[levels.length - 1] ?? 0, 1e-12) / peak);
    notes["envelope.decay20DbSeconds"] =
      `The decay is cut off by the window: at its end the level is only ${roundDb(-tail)} dB under the peak. Extend the window.`;
  } else decay20DbSeconds = seconds(end);
  return { frameSeconds: ENVELOPE_FRAME_SECONDS, peakTimeSeconds: t(peakIndex), peakFrameDbfs: roundDb(20 * dmath.log10(peak)), riseSeconds, decay20DbSeconds };
}

// ---- The report -------------------------------------------------------------------------------

/** PCM, a sample rate or an option that cannot be analyzed. */
export class PcmInputError extends Error {
  override readonly name = "PcmInputError";
}

/** Sensible PCM sample rates; far below this a frame can round to zero samples. */
export const MIN_SAMPLE_RATE = 8000;
export const MAX_SAMPLE_RATE = 192000;

/** Throws PcmInputError unless `channels` is one or two equal-length, non-empty Float32Arrays of finite samples at an integer `sampleRate` of 8000–192000 Hz. */
export function validatePcm(channels: readonly Float32Array[], sampleRate: number): void {
  if (typeof sampleRate !== "number" || !Number.isInteger(sampleRate) || sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) {
    throw new PcmInputError(`sampleRate must be an integer number of Hz from ${MIN_SAMPLE_RATE} to ${MAX_SAMPLE_RATE} (got ${String(sampleRate)}).`);
  }
  const raw: unknown = channels;
  if (!Array.isArray(raw)) throw new PcmInputError(`PCM must be an array of 1 or 2 channels (got ${typeof raw}).`);
  if (raw.length !== 1 && raw.length !== 2) throw new PcmInputError(`PCM must be an array of 1 or 2 channels (got ${raw.length} channels).`);
  const length = channels[0]?.length ?? 0;
  channels.forEach((channel, c) => {
    if (!(channel instanceof Float32Array)) throw new PcmInputError(`Channel ${c} must be a Float32Array.`);
    if (channel.length !== length)
      throw new PcmInputError(`Channels must have equal lengths (channel 0 has ${length} samples, channel ${c} has ${channel.length}).`);
    for (let i = 0; i < channel.length; i++) {
      if (!Number.isFinite(channel[i])) throw new PcmInputError(`Channel ${c} sample ${i} is not finite (${channel[i]}).`);
    }
  });
  if (length === 0) throw new PcmInputError("PCM holds no samples.");
}

/** Analyzes equal-length channels of PCM (one or two) at `sampleRate`; throws PcmInputError for malformed input. */
export function analyzePcm(channels: readonly Float32Array[], sampleRate: number, options: PcmAnalysisOptions = {}): PcmAnalysis {
  validatePcm(channels, sampleRate);
  const fundamentalHz = options.fundamentalHz;
  if (fundamentalHz !== undefined && !(typeof fundamentalHz === "number" && Number.isFinite(fundamentalHz) && fundamentalHz > 0)) {
    throw new PcmInputError(`fundamentalHz must be a positive frequency in Hz (got ${String(fundamentalHz)}).`);
  }
  const notes: Record<string, string> = {};
  const length = channels[0]?.length ?? 0;
  const level = levelReport(channels, sampleRate, notes);
  const silent = level.samplePeakDbfs === null;
  const size = fftSizeFor(length);
  let spectrumData: Spectrum | undefined;
  if (silent) notes["spectrum"] = "The window is silent: no spectrum.";
  else if (size === undefined) notes["spectrum"] = `The window is ${length} samples; the spectrum needs at least ${MIN_FFT_SIZE}. Analyze a longer window.`;
  else spectrumData = averagedSpectrum(channels, sampleRate, size);
  if (spectrumData !== undefined && spectrumData.binWidthHz > 25) {
    notes["spectrum.resolution"] =
      `Coarse: bins are ${roundHz(spectrumData.binWidthHz)} Hz wide (FFT size ${spectrumData.fftSize}); nearby low partials merge and band edges blur. Analyze a longer window for a finer one.`;
  }
  const harmonics =
    spectrumData !== undefined && options.fundamentalHz !== undefined ? harmonicReport(spectrumData, sampleRate, options.fundamentalHz, notes) : null;
  return {
    level,
    spectrum:
      spectrumData === undefined
        ? null
        : {
            window: "hann",
            fftSize: spectrumData.fftSize,
            hopSize: spectrumData.hop,
            segments: spectrumData.segments,
            binWidthHz: roundHz(spectrumData.binWidthHz),
            peaks: spectralPeaks(spectrumData),
          },
    bands: spectrumData === undefined ? null : bandReport(spectrumData, sampleRate, meanSquare(channels)),
    harmonics,
    envelope: envelopeReport(channels, sampleRate, notes),
    notes,
  };
}
