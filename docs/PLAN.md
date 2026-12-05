# JustBuildLah demo plan: Dive inside

- **Date:** 2026-12-05. Revised during the event so each model is built step by step while the tutor explains each step, with the page (not Gemini Live) deciding when each step draws.
- **Status:** Phases 1–4 done and deployed on Cloud Run (`https://dive-inside-1067203627165.asia-southeast1.run.app`). Ready for Phase 5–6 rehearsal, final docs, and 3-minute demo video.
- **Event:** [JustBuildLah with Gemini 4](https://justbuildlah-gemini4-507050402994.asia-southeast1.run.app/#schedule). Build 10:45–12:00 and 13:00–15:30 SGT. Submissions close at 16:00 SGT.
- **Submission:** a demo video up to 3 minutes, a public GitHub repository under an open-source licence, and a live Cloud Run project.

## Event rules that shape the build

- **Built from scratch today.** The earlier prototype in `reference/` informs the build but isn't submitted. New code goes in this repository.
- **Web app on Cloud Run.** No Mac app, Keychain or global shortcut. Keys stay on the server.
- **Avoid looking like a generic chatbot or a one-shot 3D generator.** Mesh generators hand back a finished model with nothing to explain, and one-shot 3D widgets already exist. This app builds the model in front of you while a voice tutor explains each part, and then you can click, question and dive into it.
- **Judged on:** use of Gemini, a hard part we got working and how we checked it, the full flow working on the deployed app, and a wow moment. Relevant special awards: Best use of Gemini Audio and Best use of Gemini 4.

## Pitch and positioning

> "Ask how something works and watch it get built in 3D, one part at a time, while a voice tutor explains why each part is there. Click any part to ask about it, or dive inside."

Why step by step beats "make any 3D object on the fly":

- **One idea per step.** A finished model shows 20 parts at once. Each lesson here adds one or two parts per step, and the tutor says why a part is needed as it appears.
- **A narrow, honest scope.** How physical systems work in biology, chemistry and mechanics. Gemini says what to build and the stage's code works out the geometry. Bond angles in `molecule()` and gear meshing in `mechanism()` are computed, so those are the accuracy claims. `circulation()` is a flat textbook-style diagram and `cell()` is a simplified animal cell, and the tutor says so.
- **The wow moment.** You ask out loud and the first step starts drawing in about 3 to 4 seconds. Each step draws while the tutor explains it, and a curved pointer joins the spoken part name to that part on screen. Click a part to ask about it or dive inside: body, then cell, then DNA, then molecule.

In the video, describe other tools ("a static 3D model") without naming products.

## How it works

Gemini Live is the tutor's voice. Gemini Flash writes the lesson. The page decides when each step draws.

Nothing in the pipeline knows about any topic. Flash writes the steps for whatever the learner asks, and the page and stage only ever see `step()`, `say()` and drawing statements. The topics under [Demo content](#demo-content) are rehearsed examples with saved backups, not special cases in code.

Why the jobs are split this way: in the prototype, Live handled short spoken answers well but failed when it had to speak at length while calling drawing tools. So Live calls a tool only to start a build, never in the middle of narration.

1. **Ask.** The learner holds to talk ("Show me how blood moves through my body", "How do gears trade speed for torque?") or types. Live replies at once and calls one `NON_BLOCKING` tool, `build_model(topic, context)`.
2. **Flash writes one program in 3 to 5 steps.** `gemini-3.8-flash` with thinking `LOW` streams a program in the stage's own drawing language. Each step starts with `step(n)` and a short title comment, then one `say()` line, then the statements that draw that step:

   ```js
   step(1); // The pump
   say('The heart is a pump with four chambers, two on each side.');
   const c = circulation(80, 40, 1120, 720, { labels: false });
   c.part('lungs').hide(); c.part('vena cava').hide(); c.part('aorta').hide(); // ...every vessel and both bloods
   c.label('left ventricle', 'left ventricle');
   step(2); // Return trip
   say('Used blood comes back from the body and the right side pumps it to the lungs.');
   c.part('vena cava').show(); c.part('pulmonary artery').show(); c.part('oxygen-poor blood').show();
   ```

   - Why a program and not JSON beats: the stage runs each statement as soon as it is complete, so step 1 starts drawing before Flash has finished writing it, and nobody has to escape JavaScript inside JSON strings. The worker keeps top-level declarations, so `c` carries from step to step.
   - Flash uses OpenClicky's helpers (`circulation`, `cell`, `dna`, `molecule`, `mechanism`, `mitosis`, `figure`) and the step controls already in `stage-worker.js`: `.part(name).hide()`, `.show()` and `.change({ opacity, color })`; `{ labels: false }` followed by `.label()` and `.point()` as parts come in; `f.view({ tilt, turn, zoom })` and `f.tempo(k)` for the camera and slow motion.
   - `prompts/builder.md` holds rules that apply to any topic:
     - Add one or two new parts per step, and say why each is needed.
     - Build with labels off and label each part in the step that reveals it.
     - Anything that travels along a path (blood, current, a belt, a moving ball) appears only in the step where everything it travels through is showing.
     - Use a helper when one fits. Otherwise build from `figure()` shapes.
     - The quirks for each helper (see the table under Demo content) go in the prompt next to that helper.
   - The server streams the program text to the page. The page feeds it to the stage and also splits it at each `step()`, keeping the pieces for the timeline and rewind. The `build_model` response tells Live each step's title and line.
3. **The page keeps voice and drawing in sync.** The page starts the stage with `{type: 'beginStream', w, h, pace: 'speech'}`. In speech pace the stage asks for each line with `lineDue {k, text}`, only once the line before has ended, and spreads that step's drawing over the time the line is spoken. On each `lineDue`:
   - The page sends Live a short text turn: "Step k. Say this in your own words, in one or two sentences: <text>". If Live is still talking, the page waits for its `turnComplete` first.
   - The first audio chunk of Live's reply sends `lineStarted {k}` to the stage. Live's `turnComplete` sends `lineEnded {k}`.
   - The pointer moves to the part the step names and the timeline lights step k.

   Live calls no tools while narrating. Next skips ahead and Pause holds the next line.
4. **Rewind.** Clicking an earlier step k sends `clear`, then feeds steps 1 to k again with their `say()` lines removed and `reduceMotion: true`, so they appear at once and silently. Next carries on from step k + 1 with `continueStream`, which keeps the drawing and its names.
5. **Click, checkpoint and dive inside.**
   - Clicking a part sends `figurePart` ("learner clicked: <part>") into Live. Live gives a short spoken answer while the pointer locks onto that part.
   - After the last step, Live asks one click question per lesson, such as "Click the chamber that pushes oxygen-rich blood out to your whole body." The learner turns the model and clicks a part, and Live confirms or nudges.
   - Clicking a part and asking "What's inside?" (or pressing Dive inside) calls `build_model` with the clicked part as context, which starts a new 3 to 5 step program one scale down.
6. **Fallback if Live isn't working by 14:00.** The same loop with Gemini TTS (`gemini-3.8-flash-tts`, `v1beta`) as the voice. On `lineDue k` the server reads that step's `say()` text aloud. Playback start sends `lineStarted` and playback end sends `lineEnded`. Clicks get a short Flash answer read by TTS, and questions are typed. The step-by-step sync is unchanged because the page was driving it all along.

## Interaction and UI

- **3D stage.** Drag to rotate, scroll to zoom, hover to see part names, click to select a part.
- **Build timeline.** Small step chips above the caption pill, labelled from each step's title comment (`1 The pump` · `2 Return trip` · `3 Oxygen pickup`). They show progress, and clicking one rewinds to it. Next and Pause sit at the end.
- **Curved pointer (built in Phase 1).** A curved SVG line from the part name in the caption to that part's live screen position, following it as the model turns.
- **Voice with typed backup.** Hold to talk (`Space` or the mic button), release to send, hold again to interrupt. Typed input stays available for a loud room or misheard speech, and keeps the draft text on error.
- **Part card.** Clicking a part opens a small card with a Dive inside button.

## Speed targets

| Moment | Target |
| :--- | :--- |
| Live's first words | About 2 s |
| Step 1 starts drawing | About 3–4 s |
| Whole program written | About 6–10 s |
| Next step | Starts as the tutor starts its line. No model call in between. |
| Rewind to an earlier step | Under 0.5 s (check in Phase 2) |

## Demo content

### Main flow: Dive inside

Body, then cell, then DNA, then molecule, each built step by step.

Diving is general, not scripted for this path. The page sends only the clicked part and the current model (`What's inside the <part>?`), and the builder prompt's "Diving inside a clicked part" rules pick the real next scale for any part of any model: organ, vessel or tissue goes to a cell, a DNA-holding part to DNA, a base or substance to a molecule, anything else to a `figure()` close-up. The path below is the rehearsed one.

1. **"How does blood run through my vessels?"** (`circulation()`)
   - This is the builder's general "things that travel come last" rule applied to circulation. Blood cells in `circulation()` run the whole loop on one path, so a colour of blood can only show once every vessel it travels through is showing, or cells float through empty space. Both bloods are named parts (`oxygen-poor blood`, `oxygen-rich blood`), so they can be hidden and shown like the vessels.
   - *Step 1, the pump.* Body and the four chambers with the septum. No vessels, no blood.
   - *Step 2, return trip.* Show the vena cava, body capillaries, pulmonary artery, lungs, lung capillaries and the oxygen-poor blood. Blue cells come back from the body, go through the right heart to the lungs, and fade out in the lungs.
   - *Step 3, high-pressure pump.* Show the pulmonary veins, aorta and the oxygen-rich blood. The full loop runs and blood turns from blue to red in the lungs.
   - *Checkpoint.* "Click the tiny vessels where blood hands its oxygen to your body." The learner clicks `body capillaries`, the tutor confirms, and the learner asks "What's inside?"
2. **Inside a body capillary** (`cell()`)
   - *Step 1, cut-open shell.* Membrane and cytoplasm of one cell from the capillary wall. The tutor says a capillary wall is only one cell thick, so oxygen passes straight through it, and that this is drawn as a simplified animal cell.
   - *Step 2, control.* `nucleus` and `nucleolus`.
   - *Step 3, power.* `mitochondria` (the cell's energy makers) and the rest of the organelles.
   - The learner clicks `nucleus` and asks "What's inside?"
3. **Inside the nucleus** (`dna()`)
   - *Step 1, a short piece.* An 8-base double helix, kept short so it doesn't clutter.
   - *Step 2, unzip.* `d.unzip()` separates the two strands to show the bases.
   - *Step 3, copy.* `d.copy()` pairs complementary bases (A–T, G–C) into new strands.
   - The learner clicks a base and asks "What is that?"
4. **Inside a base** (`molecule()`)
   - *Step 1, structure.* `molecule()` builds the base from a verified SMILES string with VSEPR bond angles.
   - *Step 2, the bonding edge.* `m.label(...)` and `m.view(...)` turn to the nitrogen and oxygen atoms that form hydrogen bonds across the helix.

### Second subject: a gear pair (`mechanism()`)

- *Step 1, the problem.* One small driver gear spinning fast: high speed, little turning force.
- *Step 2, the fix.* A larger meshing gear with 3× the teeth turns 3× slower with 3× the torque.
- *Step 3, close look.* The program itself calls `f.tempo(0.35)` and `f.view(...)` to slow the gears and zoom in on the teeth meshing and turning in opposite directions.

### Stretch (only if ahead at 14:25): Earth's seasons (`figure()`)

- Built from plain shapes (`f.sphere`, `f.cyl`, `part.spin`, `part.orbit`) in 3 steps: the Sun, Earth spinning, then the 23.44° axial tilt and the orbit. It shows the step-by-step builder working without a dedicated helper.

### Facts to check before recording

- Gear ratio and rotation direction: sources already in [prototype-decisions.md](../reference/docs/prototype-decisions.md#3d-phase-sources), along with the 23.44° tilt.
- Biology, against OpenStax *Biology 2e* and *Anatomy and Physiology 2e*: the order of chambers and vessels, the simplified-cell disclaimer, A–T and G–C pairing, and each base's SMILES string.

### Helper quirks already verified (2026-12-05)

| Helper | Behaviour | Watch out for |
| :--- | :--- | :--- |
| `circulation()` | Lungs, four chambers, body loop, blood shifting blue to red. Supports `{ labels: false }`, `.part(name).hide()/.show()`, `.label()`, `.point()`. | Light background behind the stage or 3D labels vanish. Don't label again unless `labels: false`. Blood cells follow the full loop, so show each blood only with all its vessels. |
| `cell()` | Cut-open animal, plant or bacterial cell. Supports `{ show: [...] }` or `.part(name).hide()/.show()`, `.label()`, `.point()`. | Turning too far shows the closed back. |
| `dna()` | `d.unzip()`, `d.copy()`, `d.transcribe()` animate cleanly. | Keep the sequence to 6–10 bases or the helix looks cluttered. |
| `mechanism()` | Meshing gears, pulleys, belts, racks and pistons computed in code. | Check gear centre spacing and labels. `f.tempo(...)` slows it for explanation. |
| `molecule()` | VSEPR geometry from `{ name }` or `{ smiles }`, plus `m.label()` and `m.view()`. | Pass a verified SMILES string for bases without a preset. |
| `mitosis()` | Phase by phase with `m.next()` or `m.to('anaphase')`. | Spindle fibres cross messily. Keep it out of the main demo. |

Checked in Phase 2: in the vendored `stage-pen.js` (`PACE.tightest = 0.2`), large multi-part helpers like `circulation()` briefly show hidden parts while setup marks run; passing `cells: 6` cuts setup marks by ~40%. Smaller helpers (`mechanism()`, `figure()`, `molecule()`, `dna()`) reveal and rewind in < 0.5 s.

## Video outline (3 minutes)

| Time | On screen |
| :--- | :--- |
| 0:00–0:15 | The hook. A static 3D model shows everything at once. Dive inside builds how a system works, one part at a time, while a voice tutor explains why each part is there. |
| 0:15–1:35 | Main flow. Ask about blood flow, watch the 3 steps draw with the voice and pointer, answer the checkpoint by clicking `body capillaries`, dive into a capillary wall cell (organelle by organelle), into DNA (`unzip`, `copy`), then click a base for its molecule. Rewind one step on the timeline to show it. |
| 1:35–2:05 | Beyond biology. Ask how gears trade speed for torque: the small fast gear, the large gear meshing in, then the slow-motion close-up. |
| 2:05–2:40 | How it works and how we checked it. Live is the voice and only starts builds, Flash writes the step program, the page syncs each step to speech, the worker runs model code with no network, and geometry is computed (the prototype's misaligned methane next to the VSEPR version). OpenStax fact checks. |
| 2:40–3:00 | Close. Learning a physical system by watching it get built and asking about any part. |

## Live demo safety

- Use rehearsed prompts for the recording and the live stage.
- Keep saved step programs (circulation, cell, DNA, base molecule, gear pair) to feed the stage if Gemini returns `503` on stage.
- Take an audience suggestion only if the core demo finishes smoothly.

## Build order and phase checklist

- [x] **Phase 1 (10:45–11:15). App shell, CSP sandbox and vendored stage.** Done in `0f37881`.
  - Node server (`server.mjs`) with per-target CSP headers (`PAGE_CSP`, `CARD_CSP`, `WORKER_CSP`), `/healthz`, and `GEMINI_API_KEY` from the environment.
  - Studio Canvas UI (`index.html`, `app.css`, `app.js`), `card.html`, `stage-host.js`, light background, curved pointer, vendored OpenClicky stage (`public/draw-stage/` with `LICENSE` and `NOTICE.md`).
  - `package.json`, `Dockerfile`, `LICENSE`, `README.md`.
  - Still to do: deploy to Cloud Run once credits are claimed.

- [x] **Phase 2 (11:15–12:00). Flash step builder and timeline.** Done.
  - Added `@google/genai` and `core/flash-builder.mjs` (`gemini-3.8-flash`, thinking `LOW`) with `prompts/builder.md`: writes 3 to 5 steps as `step(n); // title`, one `say()` line, then that step's statements, revealing parts with `hide()`/`show()`, `labels: false` plus `label()`, `view()`, `tempo()`, `unzip()`, `copy()`.
  - Added `POST /api/build`, streaming the program as plain text with privacy-safe timing/token logging.
  - Updated `public/index.html`, `public/app.css`, and `public/app.js`: clean Direction A welcome state with 4 starter chips, streamed timeline chips, Pause/Play, Next, Rewind (`reduceMotion: true` + `continueStream`), curved pointer tracking, and draft preservation on error.
  - Verified live `gemini-3.8-flash` builds, unit/server tests, and browser visual checks.

- [x] **Phase 3 (13:00–13:45). Gemini Live tutor, synced by the page.** Done.
  - Added `ws`, server-side WebSocket relay `/api/live` in `server.mjs`, `core/gemini-live.mjs` (`gemini-4-live`, `v1beta`, `prompts/tutor-live.md`), `core/guardrails.mjs`, and browser audio (`public/live-audio.js`, `public/pcm-worklet.js`).
  - Wired `NON_BLOCKING` `build_model(topic, context)` tool streaming Flash chunks to the stage and returning step summaries (`WHEN_IDLE`), synced via `pace: 'speech'` (`lineDue` → Live text turn → first audio chunk `lineStarted` → `turnComplete` + audio idle `lineEnded`).
  - Verified live `gemini-4-live` connection (~746 ms), voice barge-in, guardrails, and automated relay tests.

- [x] **Phase 4 (13:45–14:25). Clicks, checkpoint and dive inside.** Done and deployed to Cloud Run (`dive-inside-00004-vgs`, `https://dive-inside-1067203627165.asia-southeast1.run.app`).
  - Added clickable 4-scale depth trail (`Dive inside › Body › Cell › DNA › Adenine`), safe `partClick` server-side guard (blocks accidental `build_model` on plain clicks and mid-narration), explicit `dive` ("What's inside?") across all 4 scales, end-of-lesson "next to explore" suggestions, caption turn-reset fix, silent Live reconnect handoff, Flash 1-retry + verified `core/backups.mjs`, and 10-minute production Live session cap (`--timeout=660`, `--min-instances=1`).
  - Verified **22/22** automated tests and live Cloud Run `GET /`, `WORKER_CSP`, and `POST /api/build`.

- [ ] **Phase 5 (14:25–14:50). Fact checks, backups and rehearsal.**
  - Check the circulation route, organelle descriptions, base pairing, base SMILES and the gear ratio against OpenStax and other trusted sources. Log sources in `docs/SOURCES.md` or the README.
  - Save checked step programs as `503` backups (`public/backups/` or on the server).
  - Rehearse Dive inside and the gear pair 3 times in a row on Cloud Run. Record real latency and token costs.
  - **Acceptance check:** 3 clean runs in a row on Cloud Run, with accuracy notes ready for the video.

- [ ] **Phase 6 (14:50–15:35). Demo video, final docs and submission.**
  - Record the demo video, 3 minutes at most, following the outline above.
  - Finish `README.md` (architecture summary, sandbox isolation, local and Cloud Run instructions, licences and notices). Check that no secrets or `reference/` files are committed. Final Cloud Run deploy and smoke test.
  - **Acceptance check:** public GitHub repository, live Cloud Run URL and the video ready by 15:35 SGT, 25 minutes before the 16:00 close.

## Fallbacks and stretch goals

- **If Live isn't working cleanly by 14:00:** switch the voice to Gemini TTS (`gemini-3.8-flash-tts`, `v1beta`), reading each step's `say()` line as the stage asks for it. Conversation is slower, but the voice and the step-by-step drawing stay in sync.
- **Stretch (only if ahead at 14:25):** changing the current model by voice ("hide the lungs", "slow it down"). That means a second Live tool, `modify_model(instruction)`, and a short Flash follow-up starting with `keep()`, sent with `continueStream`.
- **Stretch (only if ahead at 14:25):** Earth's 23.44° tilt and the seasons, step by step with `figure()`.
- **Out of scope:** screenshot input, photorealistic meshes, user accounts.

## Budget

$50 of Google Cloud credits. Estimates use the paid rates recorded in `reference/docs/` (per 1M tokens) and about 32 audio tokens a second. Replace them with measured counts after the Phase 2 and 3 test runs.

| Model | Input | Output |
| :--- | :--- | :--- |
| `gemini-4-live` | text $0.75, audio $3, image $1 | text $4.50, audio $12 |
| `gemini-3.8-flash` | $0.75 | $3.75 |
| `gemini-3.8-flash-tts` (fallback only) | $0.50 | $9 |

**One full demo run** (spoken question, a 3 to 5 step Flash build, Live narrating each step, 2 part clicks):

| Piece | Estimate |
| :--- | :--- |
| Live (about 10 s of speech in, 60 s out, one text turn per step) | $0.03–0.08 |
| Flash step program (about 4k in, 1.5–2.5k out including thinking) | $0.01–0.02 |
| **Total per run** | **about $0.05–0.10** |

**Day plan:** building and testing (about 150 runs, $8–15), rehearsal (about 30 runs, $2–3), judges and the public URL (about 100 capped runs, $5–10), and Cloud Run (1 warm instance 14:00–18:30, $1–2). About $16–30 in all, leaving $20 or more in reserve.

**Controls:**

- Put the Gemini API key's project on the credited billing account. The paid tier avoids free-tier `503`s.
- Cloud Billing budget alerts at $10, $25 and $40.
- Hard server-side caps: a daily dollar limit from usage metadata, a 3-minute Live session limit, a concurrent session cap and a per-IP rate limit. Log token counts and timings only, never learner words or audio.

## What to reuse and what to rewrite (from `reference/`)

- **Vendored library (already in `public/draw-stage/`):** OpenClicky's drawing stage (MIT) and three.js r172 (MIT), with `LICENSE` and `NOTICE.md`. Confirm with a mentor that this counts as a library.
- **Rewrite today, using `reference/` as a guide:**
  - `reference/code/gemini-writer.mjs` becomes `core/flash-builder.mjs`, writing step programs.
  - `reference/code/gemini-live.mjs` becomes `core/gemini-live.mjs` (`v1beta`, `NON_BLOCKING` `build_model`, per-step text turns, `interactionStatus: IDLE`, flushing audio on `interrupted`, `toolCallCancellation`, `goAway`).
  - `reference/code/live-audio.js` becomes `public/live-audio.js` (24 kHz PCM playback and mic capture).
  - `reference/code/gemini-tts.mjs`, only if Live slips past 14:00.
  - `reference/prompts/explain.md` and `explain-live.md` become `prompts/builder.md` (step program rules and OpenClicky helpers) and `prompts/tutor-live.md` (teaching voice, one or two sentences per step, wait for each step's turn, one click checkpoint, honest about simplifications).
- **Leave behind:** `keychain.mjs`, `cost.mjs`, the sandbox canary page, `voice-test.*`, 2D card styles, `run_example`.

## Open questions to check at the event

- Confirm with a mentor that vendoring OpenClicky's MIT drawing stage counts as a third-party library alongside three.js.
- Confirm the submission track and whether any Gemini 4 model besides Live is available today, for Best use of Gemini 4.
