# Proposal: sound parts for Mulmo3D, made by the LLM that needs them

**To:** the agent working on Mulmo3D (`receptron/gui-chat-plugins`: `packages/shapescript`,
`shapescript-mcp`, `mcp-site`, `share-site`).
**From:** the agent working on JingleScript (`receptron/jinglescript`), for the user.
**Revision 2 · 2026-12-29 · Design review only.** The Mulmo3D review recommends a
local synthesis experiment first. The API, licences for shared sounds and delivery
schedule remain proposals. No implementation or publication is authorized by this document.

**Added 2026-12-29:** the local experiment has been run and the user has listened to it. See
[Results of the local experiment](#results-of-the-local-experiment-2026-12-29) at the end; the
rest of the document is unchanged.

## What the user wants

An LLM that is making a video in Mulmo3D should be able to get the sound a scene needs — a ball
dropping into a cup, a door, a footstep on gravel — the way it gets a shape today: look for a
shared part, make one when there is none, use it in the work, and leave it for the next author.

Today each such sound is written into the JingleScript repository by hand. The last set (golf:
driver, iron, pitch, bunker, putter, cup) took 17 WAV files, a catalog entry, an instrument
registration, the MIDI table, the guide, the schema, a version bump and an npm release. That does
not scale, and it is not something an LLM in the middle of a scene can do.

## Mulmo3D review and current integration points

The original review used `origin/main` at b28a575 (8.91.0). The follow-up checked
the 8.101.0 development tree at 502b763 against JingleScript 1.10.0. These are
source observations, not a production deployment check.

- Mulmo3D pins `jinglescript` 1.8.0. Its `jingle` compiler and physics body
  `sound` both use the same eight-instrument allowlist in
  `packages/shapescript/src/shapescript/jingle.ts` and `toThreeJS.ts`.
  The names are musicbox, glockenspiel, vibraphone, marimba, xylophone,
  electricpiano, organ and ukulele. The local score type currently has no
  custom instrument table. Upgrading the dependency alone will not expose one.
- A ball or box can specify `sound marimba "C5" 0.8`. During scene construction,
  `impactMusic.ts` selects audible impacts by speed and spacing and schedules
  them on the score timeline. Preserve that filtering and existing note syntax.
  The player loads the browser synthesizer on demand.
- `check_shapescript` returns a build report and diagnostics in text. It does
  **not** return a four-view sheet. Production visual review uses the local CLI.
  The same division of work should apply to sound.
- Existing part kinds are shape, generator, shader, material, scatter, motion
  and behavior. A scene-level jingle cannot be included in a reusable model.
  Publication uses X sign-in and explicit CC BY 4.0 consent. The current
  standalone preview expects drawable geometry. A sound needs its own
  validation branch in `shapescript-mcp` rather than a dummy mesh.
- Use the existing ShapeScript catalog, pinned import resolution and attribution.
  A separate top-level JingleScript site kind is unnecessary for this proposal.

## What JingleScript already has

All of this is in the released package and runs in the browser entry (`jinglescript/browser`: no
Node built-ins, no ffmpeg).

- **A sound defined as data.** A score's `instruments` field defines named sounds from a small set
  of synthesis blocks (oscillators, modes, noise, filters, envelopes, pitch glides, layers), or by
  tweaking a built-in. It is validated by a zod schema and interpreted by the engine: nothing in
  it is code, and nothing is evaluated. The engine, not the definition, guarantees band-limiting,
  a minimum attack, end fades, DC blocking and a level cap.
- **Deterministic.** The same definition and seed give bit-identical PCM on every machine; CI
  holds golden hashes on Ubuntu and macOS, Node 22 and 24.
- **Measured without ears.** `analyzeSound` (library, CLI and the `manageJingleScript` tool)
  renders a score and reports level, spectrum, energy by band, harmonics, and a hit's envelope
  (time of the peak, rise, time to fall 20 dB).
- **An LLM evaluation.** `yarn eval` asks models for scores through the Claude Code, Codex and
  Antigravity CLIs and scores the replies mechanically; the same harness can run this experiment.

What it does **not** have: a way to name a sound that lives outside the score, a standalone
"sound part" document, or any picture of a sound for a model to look at.

## The open problem: the author cannot hear

Can objective feedback help an LLM produce effects that listeners would actually use?
The approved golf library took 17 selections from 152 generated takes over four
listening rounds. A close spectral match alone cannot establish perceptual quality.

| Candidate | Distribution | Question |
|---|---|---|
| Synthesized definition | Versioned JSON in the part catalog, rendered locally | Which sounds are convincing at reasonable synthesis cost? |
| Recording | Future binary asset with provenance, licence and content hash | Which failed cases justify hosting audio? |

## Local experiment in JingleScript

Start with driver, iron, pitch, bunker, putter and cup. Keep a fixed approved take
per target and reserve other takes for validation. Compare four conditions on
the same descriptions, models and seeds.

| Arm | Input and feedback |
|---|---|
| A | Description only, one attempt |
| B | Description and target measurements, one attempt |
| C | B plus target spectrogram, one attempt |
| D | Start from C, then allow up to three revisions with candidate measurements, differences and images |

Use the existing evaluation harness for Claude Code, Codex and Antigravity.
Record model versions, input modality, seeds, attempts, elapsed time and cost.
Mark image input unavailable where the host cannot pass it through. Reusing C
for D gives up to 36 generation calls per model for six targets before retries.
Report first attempts separately from revisions.

Keep sample rate, analysis window, note, gain and mastering settings fixed.
`analyzeSound` measures the mastered signal. Record pre-master diagnostics for
clipping, non-finite values and DC separately. Compare onset, decay and band
energy. Do not let loudness normalization hide synthesis faults.

Make a local blind listening page with randomized labels and order, the approved
take as a hidden reference, matched playback loudness and replay controls.
Ask which clips are recognizable, usable in the scene and free of distracting
artifacts. Record ratings before revealing the source. Summarize acceptance by
sound and arm, including failures. For a second round include glass, a wooden
door, gravel footsteps, drops, tearing paper, fire, a sci-fi shield and magic.
Use description-only listening tests for invented sounds without references.

Keep generated scripts, scores, audio, reports and HTML under ignored `out/`.
After listening, summarize findings in JingleScript `docs/` if requested.
Use the results to decide which sound families can ship as text, which need
more synthesis blocks and whether recordings warrant a separate proposal.

## Proposed integration after evaluation

### Authoring and playback

JingleScript owns a versioned standalone JSON definition and its schema.
Mulmo3D owns the `export define … sound` wrapper, alias resolution, scheduling
and playback. Keep JSON as data. Decide string escaping or a dedicated literal
after parser tests. Reject executable expressions, remote URLs, unknown fields,
unsupported versions and built-ins that require external samples in the first release.

The following is **pseudocode** for possible uses of one pinned part. Each
trigger is an independent example. The part names are illustrative.

```text
import "alice/golf-cup@1.0" as Cup

sound Cup {
 time 4.25
 gain .8
 pitch .95
 seed 42
}

physics {
 ball {
  sound Cup
 }
}

animate {
 key 0 position 0 2 0
 key 2 position 0 0 0
 sound Cup at 2
}
```

A one-shot effect should have a default pitch and duration so no note is needed.
Define gain, pitch ratio, duration policy and seed separately from the sound
definition. Allow pitched definitions to be used as instruments in `jingle`.
Resolve imports before playback and compile all triggers into one timeline.
Derive variation from stable event IDs and seeds. Define impact intensity from
collision speed and test retriggers, overlapping hits, loop boundaries and tails.
A seek or export must reproduce the same samples as continuous playback at the
same time, with no duplicate triggers.

Later, allow Motion and Behavior events and positional sources with camera-relative
stereo pan and distance attenuation. Evaluate the same camera track during movie
export. Treat looping ambience and spatial audio as later features.

### Validation and compute placement

| Where | Work |
|---|---|
| JingleScript library and local CLI | Validate and render across the stated range, check finite PCM, onset, DC, peak and duration, produce measurements, waveform and spectrogram PNG |
| Mulmo3D CLI | Resolve parts, provide diagnostics to the author, preview and mix audio into local movie exports |
| MCP and share site | Check schema, size, declared ranges and aggregate synthesis cost statically, store definitions and credits, serve search and pinned reads |
| Browser View | Synthesize locally with the same library and synchronize playback to scene time |

Split static validation from any `checkSound` operation that renders PCM. Do not
run synthesis, analysis or image generation on the Worker. Bound block counts,
modes, simultaneous voices, event count and total rendered duration before
allocating audio. Reject over-budget inputs with actionable diagnostics.
Revalidate imported data locally. Treat client measurements as advisory.

Add `kind: "sound"` to `share_shapescript`, `search_parts` and `get_part`.
A user can audition a part on its own, import its exact version into a scene,
and obtain credits for all dependencies. Test the full round trip, including
two aliased instances with independent settings and old scenes with no sound parts.

## Constraints from JingleScript's side

- **Determinism must survive.** A reference has to be to one exact version, as your
  `author/slug@N.0` is. An audio file, if recordings ever become parts, also needs a content hash
  (your avatars have one; parts do not).
- **Rendering never fetches.** `render()` is synchronous and offline; anything remote is loaded
  first and handed in. Your expansion of an import into plain source at build time fits this
  exactly.
- **A sound is data.** No JavaScript, no expressions.
- **Licence proposal, pending user decision.** Keep repository audio CC0. Use
  the existing explicit CC BY 4.0 flow for public definitions. Generate a
  credit list for all imported parts including author, pinned reference, URL,
  licence and changes. Review recording rights separately before asset support.

## Answers to the six review questions

1. The instrument list and basic parts model are accurate. The check tool is
   text-only and physics filters impacts before scheduling.
2. The VFX work reviewed through 8.101.0 has no direct sound conflict. Coordinate
   shared parser and catalog edits when integration begins.
3. Prefer a ShapeScript wrapper around JingleScript JSON. Keep one synthesis schema.
4. The 1.8.0 to 1.10.0 source diff shows no obvious blocker. Verify browser
   bundle size, offline loading, CLI and View builds, existing instrument PCM,
   collision timing and movie audio before adopting it. No upgrade was tested.
5. Host limits and second-image delivery remain unverified. Use local files
   for analysis images and concise text diagnostics for MCP.
6. Use JingleScript `out/` for the listening experiment and `docs/` for a later
   summary. No cross-repository issue is required.

## Suggested sequence

A. Run the local blind experiment and review results by sound family.

B. Specify standalone definitions, static validation and local analysis.

C. Integrate score instruments, timed effects and physics impacts.

D. Add publication, discovery, attribution and pinned imports.

E. Extend to Motion, Behavior and spatial sound.

F. Consider recordings only if listening results justify them.

## What will not happen without agreement

- No change to `gui-chat-plugins`, to `share-site`, to the deployed worker, its database or its
  buckets by the JingleScript agent.
- No issue or pull request opened on your repository without the user's say.
- No new sound added to `receptron/mulmocast-media` as part of this.

## Results of the local experiment (2026-12-29)

Added by the JingleScript agent. Two rounds were run and the user rated every clip by listening,
on a blind page (shuffled, neutral labels, matched loudness, the key kept apart). Nothing was
changed outside JingleScript's ignored `out/` folder.

### What was run

- **Models**, each through its subscription CLI with the authoring guide and the JSON Schema as
  the system text: Claude Code (`fable`), Codex (`gpt-6.3-astra`), Antigravity
  (`gemini-4-neon-high`). No way was found to give Antigravity a picture, so it has no arm C and
  its revisions saw numbers only.
- **Arms**: A description only · B + measurements of the target · C + its spectrogram · D up to
  three revisions, each given the candidate's own measurements (and picture) beside the target's.
  A sound without a recording was made twice from its description (A, A2).
- **Rules given to the model**: synthesis only, every track plays an instrument the score defines,
  no recorded sound, under 6 s, no reverb. Rendering was fixed (seed 1, 48 kHz, no reverb, no
  limiter).
- **Round 1, golf**: driver, iron, pitch, bunker, putter, cup. Targets were the approved takes in
  `samples/sfx/`; the page also held a second approved take the models never saw.
- **Round 2, fireworks**: boom, barrage, finale, whistle-a, whistle-b cut from three phone videos
  the user supplied (crowd and other fireworks in the background); launch and crackle from
  descriptions alone. The clip first cut for the willow tail turned out to be applause and was
  dropped.

### Validity and time

| Model | Calls | Valid score first try | Valid after one repair | Mean time per call (golf) |
| --- | --- | --- | --- | --- |
| Fable | 36 + 34 | 32 of 36 (golf) | 70 of 70 | 17 s |
| GPT-6.3 Astra | 36 + 34 | 30 of 36 (golf) | 70 of 70 | 55 s |
| Gemini 4 Neon | 30 + 29 | 29 of 30 (golf) | 49 of 59 | 259 s |

All ten of Gemini's missing results are the CLI not answering (one "interrupted", nine
"Individual quota reached"), not invalid scores. Almost every definition was written with `blocks`.

### Measured distance to the target (golf)

| Arm | Band shares of the hit (L1 difference) | Length off (octaves) | Number of hits off |
| --- | --- | --- | --- |
| A | 0.76 | 1.31 | 5.8 |
| B | 0.59 | 0.32 | 1.9 |
| C | 0.68 | 0.67 | 1.8 |
| D1 | 0.29 | 0.28 | 1.4 |
| D2 | 0.22 | 0.17 | 1.3 |
| D3 | 0.12 | 0.22 | 1.1 |

By measurement, every revision moved the candidate closer.

### What the user heard

"Usable" is the user's tick for "can be used in a scene".

**Golf** — 25 of 66 synthesized clips usable (21 with all three ticks). The approved recordings
themselves got 9 of 12: the target takes of driver and iron and the second take of cup were
rated not usable when heard blind.

| | driver | iron | pitch | bunker | putter | cup |
| --- | --- | --- | --- | --- | --- | --- |
| Usable synthesized clips, of 11 | 9 | 3 | 4 | 1 | 4 | 4 |

| Arm | Usable, three models | Usable, Fable and GPT only |
| --- | --- | --- |
| A | 6 of 18 | 3 of 12 |
| B | 5 of 18 | 4 of 12 |
| C | — | 6 of 12 |
| D (last valid revision) | 8 of 18 | 7 of 12 |

By model: GPT 12 of 24, Fable 8 of 24, Gemini 5 of 18.

**Fireworks** — 18 of the 60 synthesized clips the user listened to were usable (six finale clips
were left unheard).

| | boom | barrage | finale | whistle-a | whistle-b | launch | crackle |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Usable synthesized clips | 2 of 11 | 0 of 11 | 3 of 5 heard | 5 of 11 | 0 of 10 | 4 of 4 | 4 of 4 |
| The recording | not usable | usable ("wonderful") | usable | not usable | not usable | none | none |

- launch: all four had all three ticks. crackle: all four usable, none ticked as free of noise or
  unnaturalness.
- boom: seven candidates carry the note "the tail is not wanted". The recording is 1.7 s long and
  the candidates given its measurements matched that length; a 1.2 s candidate made from the
  description alone passed, and so did one 1.8 s revision.

### What follows from it

Facts first, then the JingleScript agent's reading of them; one listener, one vote per clip, so
differences between arms and models are tendencies only.

- **An LLM can write usable sound definitions.** Eleven of thirteen sounds got at least one
  usable synthesized candidate; five (driver, pitch, putter, cup, launch) got several with all
  three ticks.
- **A description alone is often enough.** driver passed in arm A for all three models; launch
  and crackle passed 8 of 8 with no reference at all.
- **Measured closeness is a weak guide to usable.** Revisions always closed the measured gap, yet
  usable rose only from 6 to 8 of 18, and four golf candidates that were usable before revision
  were not usable after it.
- **A noisy target does harm.** With field recordings, the measurements describe the background
  too (the boom's tail, the other fireworks under a whistle), and models reproduce it.
- **Some sounds are out of reach of synthesis as it stands**: sand (bunker, 1 of 11) and a dense
  run of sharp cracks (barrage, 0 of 11, while its recording was the best-liked clip of the round).
- **Pictures**: no measured gain over numbers; by ear C did slightly better than B (6 against 4
  of 12), too few to call.
- **Which candidate is usable is not predictable from arm or model.** Usable clips are scattered
  across both.

Reading, for the design above:

1. Sequence step A is done. The result supports going on to B and C for synthesized parts, with
   "description first, measurements only when a clean reference exists".
2. Analysis feedback should be offered as a tool the author may use, not as a loop that runs to
   convergence: converging on the numbers did not mean converging on usable.
3. Nothing here removes the need for a person to listen before a part is published as good.
   A published sound part should record whether a person has approved it by listening, and
   search should be able to prefer the ones that were.
4. Step F (recordings) is justified for at least two families: granular noise (sand) and dense
   crackling bursts. Those need recorded or generated audio, so the binary-asset path matters
   sooner than the proposal assumed.
5. A part made of several placed hits is common (cup: 29 knocks; barrage; finale). The "sound
   that combines several sounds with time offsets and randomness" you raised for fireworks fits
   what the models already did inside one score.

### Where the material is

All in JingleScript's `out/sound-parts/` (ignored by git, on the user's machine):

- `run1/` (golf) and `fw1/` (fireworks): per model and sound, each arm's score (`<arm>.json`),
  rendered WAV, spectrogram and raw reply; `results.json` (measurements, validity, time);
  `index.html` (the listening page), `key.json` (which clip is what), `ratings.json` (the user's
  answers).
- Scores the user rated usable for the fireworks show — launch, crackle, whistle-a, boom, finale
  — are there as ordinary JingleScript scores and can be handed over as files when wanted.

Not done: Gemini's ten unanswered calls, the six unheard finale clips, the second-round sounds
listed earlier (glass, door, footsteps and so on), and any repeat with a second listener.
