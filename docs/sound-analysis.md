# Sound analysis

`analyzeSound` renders a score and measures a time window of the finished audio, so a change to a
sound can be checked with numbers as well as by ear. It is an action of `manageJingleScript` (MCP
and the GUI plugin) and a library function:

```ts
import { analyzeSound, parseScore } from "jinglescript";
const report = await analyzeSound(parseScore(score), { start: 0.49, end: 0.53, fundamentalHz: 55 });
```

Tool input: `score` (or `path`), `windowStart`, `windowEnd` (seconds), `fundamentalHz`. The
report is separate from the timing map. Nothing is written and nothing is played.

## What is measured

The audio is the master output: mixed, reverb, loudness-normalised, limited and faded, before any
encoding. To study one instrument, analyze a one-note score with `"master": { "reverb": "none" }`.
The window defaults to the whole audio (at most 30 s from `windowStart`); an end past the audio is
clamped, and the report says the window it used (`window`, `sampleRate`, `stage`).

| Field      | Contents                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `level`    | `truePeakDbtp`, `samplePeakDbfs`, `rmsDbfs` (mean square over both channels), `crestDb` (sample peak − RMS), `integratedLufs` (BS.1770; needs at least 0.4 s)                         |
| `spectrum` | Up to eight local peaks: `frequencyHz` (parabolic interpolation) and `relativeDb` to the strongest; `fftSize`, `hopSize`, `segments`, `binWidthHz`                                   |
| `bands`    | Energy `fraction` and absolute `levelDbfs` (window mean-square level × fraction) in sub 0–80, low 80–250, mid 250–2000, high 2000–8000 and air 8000–Nyquist Hz; the edges are returned |
| `harmonics`| With `fundamentalHz`: the first eight harmonics, `relativeDb` to the first; `above-nyquist` ones are null                                                                             |
| `envelope` | 5 ms RMS frames: `peakTimeSeconds`, `peakFrameDbfs`, `riseSeconds` (10–90 %), `decay20DbSeconds` (peak to −20 dB)                                                                    |
| `notes`    | Why a measurement is `null`, and resolution caveats, keyed by measurement                                                                                                            |

## Method

- Spectrum: Welch average of periodic Hann-windowed FFTs of 4096 samples (fewer in a short
  window, down to 256; below that there is no spectrum), 50 % overlap, plus one segment aligned to
  the end when the last does not reach it. Each channel is transformed alone and the **powers** are
  averaged, so opposite-polarity channels do not cancel. Bin powers add up to the Hann-weighted
  mean square of the segments (close to, not exactly, the window's mean square); band fractions
  come from them and band levels are placed on the window's plain mean square.
- A kick's 55 Hz fundamental needs bins at most 27 Hz wide, so a 30 ms window (FFT size 1024,
  46.9 Hz bins) reports `harmonics: null` with the reason; use a longer window for harmonics.
- Rise and decay are read at frame centres with linear interpolation, so they are good to about
  one frame (5 ms). A window that starts inside the attack has no rise (start slightly before the
  onset). A decay still above −20 dB at the window's end is `null`, with how far down it got.
- Rounding: Hz and dB to 0.1, fractions to 0.000001, seconds to 0.0001 (the reported window's times
  to 0.000001, so a one-sample window never reads as 0 s).
- Ranges are rejected before rendering: negative or non-finite times, an end not after the start,
  a window over 30 s, a non-positive `fundamentalHz`. A start past the end of the audio can only be
  known once the audio exists, so it is rejected after rendering. `analyzePcm` and `analyzeRendered`
  also reject PCM that is not one or two equal-length, non-empty `Float32Array`s of finite samples,
  and a sample rate that is not an integer from 8000 to 192000 Hz.

## Comparing two versions

Every render is scaled as a whole to the loudness target (or by its peak when it is peak-limited),
so adding a layer can change the level of the parts that did not change. Compare **fractions** and
shapes between renders, and read absolute band levels with that in mind: raising a kick's click by
6 dB lowered the same render's low-end level by about 1 dB in the test fixture. The comparison in
`tests/analyze-sound.test.ts` asserts the low end does not rise, not that it is identical.
