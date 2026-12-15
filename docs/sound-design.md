# Sound design cookbook

How to invent an instrument with the engine as it is: build it from parts, hear each part alone,
change one thing and compare, and keep the result as an ordinary score. Everything runs offline
from JSON and a seed. The plan behind this page is [sound-design-plan.md](sound-design-plan.md).

The scores are in [`examples/sound-design/`](../examples/sound-design/). Render one with

```sh
npx -y jinglescript render examples/sound-design/kick.json -o out/kick.wav
```

Each score fixes its notes, velocities and `seed`, so a change in the audio comes from the one
thing you changed. `yarn test` checks that every score validates and renders to identical PCM
twice (`tests/sound-design.test.ts`).

## Which form for which job

| You want to…                                                           | Use                                                            | Because                                                                                                               |
| ---------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| shape one source's level over time (a click that stops, a ring)        | the source's own `env` (osc, noise) or `burst` / `decay`       | the envelope stays with that source; the others keep theirs                                                           |
| shape everything the same way (one fade, one pitch glide)              | a top-level `env` / `pitchEnv` block                           | it acts on the whole sound; sources with their own `env` ignore it                                                    |
| colour only the noise                                                  | the noise block's `filter`                                     | a top-level `filter` block would also filter the tones                                                                |
| colour or glide one tone but not another                               | put each in its own instrument and stack them as `layers`      | `filter`, `pitchEnv` and `lfo` blocks are per instrument, not per source (modes and oscillators follow `pitchEnv`)    |
| set the balance between parts that were designed together              | `level` on the blocks of one instrument                        | the whole instrument is balanced against the marimba once, so the relative levels you wrote survive                   |
| set the balance after the parts already sound right alone              | `gain` (dB) on each layer                                      | every layer's base is balanced separately first (a solo click is as loud as a solo body), then its `gain` is applied |
| mix the finished sound against other tracks                            | track `gain`                                                   | it moves the whole instrument and leaves its inside alone                                                             |

Two consequences to keep in mind when comparing renders:

- **Balancing hides level.** A custom instrument is balanced by loudness (by peak for very short
  sounds), so a part rendered solo comes out about as loud as the whole kick. Judge a part's
  contribution in the layered score, with `gain` set, never from its solo render's level.
- **Every render is normalised, as far as peaks allow.** The master stage brings each file to
  `master.loudness` (default -14 LUFS) with a few dB of limiting; a very peaky sound stops short
  of the target (the render reports `limitedByPeak`: the kick scores land near -15 to -16 LUFS and
  the solo click at about -28). Two files that differ only by a removed layer therefore also
  differ by a gain. Compare shape (spectrum, envelope, fractions) between files,
  or compare inside one file; do not read absolute level off two separate renders. The analysis
  API planned in phase 2 of the plan reports absolute numbers for one render.

## Recipes

Each recipe lists the build and the one change to make. Listen to the pair, in that order.

### Kick

Four layers on `A1` (55 Hz), each its own small instrument so its level can be set by layer `gain`:

| Layer   | Build                                                                       | Layer `gain` |
| ------- | --------------------------------------------------------------------------- | ------------ |
| `body`  | sine, `pitchEnv` falling 24 semitones to the note in 80 ms, `env` decay 0.5 | 0 dB         |
| `low`   | sine an octave below, `env` decay 0.35                                      | -6 dB        |
| `ring`  | sine at 3.5 × the note, `env` decay 0.1                                     | -14 dB       |
| `click` | white noise, 4 ms `burst`, band-pass 4 kHz                                  | -10 dB       |

Files:

- Solo: `kick-solo-body`, `kick-solo-low`, `kick-solo-ring`, `kick-solo-click`.
- Cumulative: `kick-cumulative-1` (body + low), `kick-cumulative-2` (+ ring), `kick` (+ click).
- Change one thing: `kick-no-click` removes the click layer. Compare the first 30 ms of `kick` and
  `kick-no-click`.
- In a mix: `kick-groove` and `kick-groove-no-click` put the kick over a sub-bass (`A1`, off the
  beat) with the same notes and seed.

The notes, velocities and seed are identical across these files. The layers are the only change.

### Sub-bass

`subbass`: a sine at the note, a second harmonic at level 0.1 and a third at 0.05, held with a
sustaining `env` (attack 10 ms, sustain 0.9, release 150 ms).

Change one thing: `subbass-h2-up` raises the second harmonic to 0.35. The second
harmonic sits at 110 Hz and the fundamental stays at 55 Hz. Check the second harmonic's level
relative to the fundamental with a spectrum rather than by ear.

### Metallic bell

`bell`: five `modes` at 1, 2.76, 5.4, 8.93 and 13.34 × the note (inharmonic) with decays that
shorten up the series (5, 3, 1.8, 1.1, 0.6 s) and a very short noise `burst` for the strike.

Change one thing: `bell-short-upper` scales the four upper decays to 30 %. Compare the early
spectrum (the first 100 ms) with the late one (after 1 s).

To have the upper modes swell or shimmer while the fundamental stays steady, build it today with
two layers: one instrument with the fundamental, one with the upper modes, an `lfo` tremolo on the
upper one and a `delay` on its layer to put the swell after the strike.

### Plucked keys

`keys`: four `modes` (a detuned pair at 1 and 1.004, then 2 and 3.01) and a 4 ms band-passed
noise `burst` for the hammer.

Change one thing: `keys-long-burst` makes the burst 30 ms. The pitch and the ringing modes do not
change, only how long the hammer is audible.

### Organic percussion

`percussion-identical`: a sine with a small downward glide plus band-passed noise, eight hits with
the same velocity. The noise is seeded and different on each hit; nothing else varies.

Change one thing: `percussion-varied` plays the same hits with an explicit table of `detune`
(cents) and `vel` per note: `[0, 0.85]`, `[-6, 0.7]`, `[5, 0.8]`, … Written out in the score, the
variation is the same on every render and every machine, and editing one number changes only
that hit. (`humanize` gives seeded random timing, also repeatable, but you cannot see which
hit moved.)

## Working loop

1. Write the whole sound in one score, with each part its own instrument.
2. Render each part solo and the cumulative stacks, with notes, velocities and seed unchanged.
3. Change one thing; render again with the same seed.
4. Listen to the pair at matching loudness: the files are normalised to the same loudness
   already, which is a rough match, so a quiet part will not mislead you, but a change of
   brightness will read as a change of level. Say what you heard; do not guess.
5. Keep the final instruments in the score under `instruments`: the score is the saved sound.

## What these files do not claim

- These scores validate and render deterministically. Whether they sound good has not been
  judged by ear; that is for a listener.
- Measurement of the changes (spectrum, band energy, envelope) needs the analysis API of phase 2.
  Until it lands, the comparison is by listening and by reading the scores.
