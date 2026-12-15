# Sound design in JingleScript

**Proposed work.** Give an LLM a repeatable way to invent an instrument, hear its parts in isolation, measure a change, and save the result as an ordinary JingleScript score. All examples run offline from JSON and a seed. They require no recordings, downloads, or generative audio services.

The [can-strike demonstration](https://x.com/matsutouya_/status/2132402949913715084) suggests a useful teaching sequence. Separate the initial impact from the sustained tone, build up the sound one component at a time, then compare the result in a mix. Start with a synthetic kick so the same example can exercise the guide, renderer, and analysis API.

## 1. Publish a cookbook using the current engine

Start in `examples/` and link the runnable scores from `src/guide.ts` and the JingleScript skill. Keep a short decision table in the authoring guide and put the full walkthroughs in `docs/sound-design.md`. Explain when to use a source envelope, when to put a filter on a separate layer, and how to adjust layer gain after automatic instrument balancing.

| Recipe | Build | Change one thing and compare |
| --- | --- | --- |
| Kick | Descending sine, short higher ring, filtered noise click, low body | Mute the click and compare the first 30 ms |
| Sub-bass | Sine fundamental with quiet second and third harmonics | Raise the second harmonic and check its level relative to the fundamental |
| Metallic bell | Inharmonic modes with progressively shorter decays | Shorten the upper modes and compare early and late spectra |
| Plucked keys | Detuned resonances with a brief hammer burst | Hold the pitch fixed and vary the burst duration |
| Organic percussion | Seeded noise and small, explicit variations in tuning and level | Compare identical repetitions with a fixed sequence of variations |

For the kick, render each component solo, the cumulative layers, and a short original groove with the bass. Keep note timing, velocity, and seed fixed. Use a common gain for measurement and level-matched copies for listening. Document any changes in gain introduced by balancing or mastering.

**Exit check.** Every score validates and renders offline twice with identical PCM. Save listening examples outside the source tree. Record first-try validation rates on a fixed set of authoring prompts with and without the cookbook. Track whether the requested changes move the measured feature in the intended direction once phase 2 lands.

## 2. Expose a small, deterministic analysis report

Implement a pure PCM analyzer in `src/dsp/` using the existing `fft`, `integratedLoudness`, `truePeak`, and deterministic math helpers. Wrap it in a library function and an `analyzeSound` action on `manageJingleScript` in `src/manage.ts`. Update the MCP input schema, action descriptions, and tests together.

For the first release, accept an inline score and an optional time window in seconds. Analyze the final rendered PCM before encoding. Return the actual window, sample rate, and processing stage. Use a one-note score with effects disabled to study a single instrument. Keep the report separate from the timing map. No file input or audio output is needed.

| Measurement | Proposed contract |
| --- | --- |
| Level and dynamics | True peak in dBTP, RMS in dBFS, crest factor in dB, integrated LUFS where defined |
| Spectrum | Up to eight local peaks in Hz and relative dB, with FFT bin width. Average channel powers to avoid stereo cancellation |
| Energy distribution | Fractions in bands split at 80, 250, 2000, and 8000 Hz, bounded by Nyquist. Include the actual band edges |
| Harmonics | With an optional positive `fundamentalHz`, report levels for the first eight harmonics relative to the first. Flag unresolved bins or a missing fundamental |
| Envelope | For an isolated hit, use a 5 ms RMS envelope. Measure 10–90% rise time and time from peak to a 20 dB drop. Return seconds |

Use Hann windows and document FFT size, overlap, and rounding. Report insufficient resolution for short windows. Return `null` and a reason for undefined measurements such as loudness on silence or a decay cut off by the window. Reject invalid ranges before analysis. Bound work using existing render limits and keep the response compact.

**Exit check.** Test silence, a bin-centered sine, a known harmonic mixture, an exponential decay, opposite-polarity stereo, and a truncated hit. Check peak frequency within one bin and envelope timing within one analysis window. Verify repeatable JSON, finite values, and unchanged render hashes. Run the kick comparison through MCP and confirm that removing the click reduces the high-frequency energy fraction during the attack.

## 3. Extend individual partials where recipes need more control

Today each entry in `modes` has `ratio`, `level`, and `decay`. Whole-instrument modulation affects all partials together. Use a bell whose upper ring swells and shimmers while its fundamental stays steady as the test case. First build a baseline with separate layers and compare the complexity of the two scores.

Proposed entry for one upper partial in `src/custom/schema.ts`:

```json
{
  "ratio": 2.76,
  "level": 0.3,
  "decay": 0.8,
  "attack": 0.025,
  "tremolo": { "rate": 5, "depth": 0.15 }
}
```

- Add optional attack first. Ramp linearly from zero to the specified level over 0–1 seconds, then apply the existing decay. Include attack in duration calculations before applying the existing note cap. Keep pitch-dependent decay scaling confined to decay.
- Add optional amplitude modulation in a separate change. Reuse the existing tremolo rate and depth conventions. Apply it to just that partial before summing, leaving global modulation intact. Defer per-partial vibrato until a recipe needs it.
- Keep the existing rendering path for unchanged modes in `src/custom/engine.ts`. Preserve deterministic math, frequency limits, and end fades. Regenerate the published schema and update guide examples.

**Exit check.** Existing golden PCM hashes stay identical. Test zero attack, delayed peak, independent modulation, high notes near Nyquist, maximum duration, and invalid values. Benchmark a 32-mode patch and compare the layered baseline with the new form in the authoring evaluation.

## End-to-end demonstration

Give the LLM the prompt “Make the kick easier to hear over the bass without making its low end louder.” Have it render a baseline, inspect the first 30 ms and the following 150 ms separately, change one layer, and repeat with the same seed. Compare absolute low-band energy as well as the high-band fraction. Derive absolute band power from mean-square level and the corresponding energy fraction over the same window.

Deliver both scores, before-and-after reports, and level-matched listening clips in isolation and in the groove. Record the listener's preference separately from the measurements. The measurements explain what changed. The listening comparison establishes whether it helped.

For implementation changes, run the repository's format, lint, typecheck, and test commands, plus the packaging smoke test if the public package or CLI changes.
