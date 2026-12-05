# JustBuildLah demo plan

- **Date:** 2026-12-05
- **Status:** agreed with the user on 2026-12-05. Copied from `3D_explainer/docs/hackathon-demo.md` to start this repository.
- **Event:** [JustBuildLah with Gemini 4](https://justbuildlah-gemini4-507050402994.asia-southeast1.run.app/#schedule). Build 10:45–12:00 and 13:00–15:30 SGT. Submissions close at 16:00.
- **Submission:** a demo video up to 3 minutes, a public GitHub repository under an open-source licence, and a live Cloud Run project.

## Event rules that shape the build

- **Built from scratch today.** The earlier prototype in `prototype/` informs the build but isn't submitted. New code goes in a new repository.
- **Web app on Cloud Run.** No Mac app, Keychain or global shortcut. Keys stay on the server.
- **Avoid looking like a generic chatbot or simple image analyser.** The live 3D model and the voice set it apart.
- **Judged on:** use of Gemini, a hard part we got working and how we checked it, the full flow working on the deployed app, and a wow moment. Relevant special awards: Best use of Gemini Audio and Best use of Gemini 4.

## Pitch

"Learning something physical? Ask out loud, and within seconds you get a 3D model you can turn, click and question, with a tutor talking you through it."

**Wow moment:** a 3D model you can interact with appears within seconds and builds part by part.

## How it works

Gemini Live is the tutor's voice. Gemini Flash builds the model.

1. The learner holds to talk. Gemini Live hears "show me methane" and calls one tool, `build_model`.
2. A separate Gemini Flash call streams short drawing statements that call OpenClicky's helpers, such as `molecule(...)`, `mechanism(...)` or `figure(...)` with its parts. The statements run in the stage's no-network worker. The helpers are plain code: Gemini says what to build, and the code works out the geometry. Each part appears as its statement arrives. See [What to bring from the prototype](#what-to-bring-from-the-prototype).
3. Live starts talking right away. When the build finishes, Live gets back the list of parts and walks through them.
4. Clicking a part sends "learner clicked: <part>" into the Live session. Live answers aloud in a short reply, and the part lights up.
5. Typed questions are the backup for a loud room or a misheard mic.

Why the jobs are split: in the prototype, Gemini Live handled short spoken answers well but failed when it had to speak at length while calling drawing tools. Flash focuses on an accurate model, and Live only talks and calls one simple tool. The `molecule()` helper fixes the misaligned bonds seen in the prototype's methane model, because the code sets bond angles, not the model.

Narration won't line up with each part as it appears. It starts general and gets specific once the build finishes.

## Interaction

- Drag to rotate, scroll to zoom.
- Click a part to get a short spoken answer while that part lights up.
- Click a part and ask "what's inside?" or "what's it made of?" to build the next level down. Live calls `build_model` with the clicked part as context.

## Speed targets

| Moment | Target |
|---|---|
| Live's first words | About 2 s |
| First part visible | About 3 s |
| Full model built | About 10 s |

## Demo content

**Main flow: "Dive inside"** (chosen 2026-12-05). Zoom from the body down to a molecule by voice and clicks.

1. "Show me how blood moves through my body." `circulation()` builds the heart, lungs and body with blood flowing.
2. Click the left ventricle: "What's it made of?" `cell()` builds a cut-open cell. The voice says it's a simplified animal cell, not a true heart muscle cell.
3. Click the nucleus: "What's inside?" `dna()` builds a short piece of DNA, then `d.unzip()` shows how it copies.
4. Click a base: "What is that?" `molecule()` builds that base from its SMILES.

- **Second subject:** a working gear pair with `mechanism()`, to show it isn't only biology.
- **Stretch:** the seasons, with a new `sky()` helper.
- **Facts to check:** the gear pair has sources in [prototype-decisions.md](../reference/docs/prototype-decisions.md#3d-phase-sources). Biology sources still need gathering, for example OpenStax Biology 2e and Anatomy and Physiology 2e. Check the circulation route, organelle roles, base pairing and each base's structure.

### How the helpers looked (checked 2026-12-05 in the prototype card)

| Helper | Result | Watch out for |
|---|---|---|
| `circulation()` | Lungs, four chambers and the body loop, with blood moving and changing from blue to red. It labels all 10 parts itself. | Labels vanish on a dark background, so put a light page behind the card. Labelling a part again makes a duplicate. |
| `cell()` | Builds organelle by organelle over about 8 s, cut open, then labels its parts | Turning it too far shows the closed back |
| `dna()` | `d.unzip()` is clean and pairs bases correctly | The twisted helix looks cluttered at 12–16 bases. Use a short sequence or the ladder form. |
| `mitosis()` | Plays phase by phase with labels | The spindle fibres cross messily |
| Clicking | Clicking the cell sent `figurePart` with "nucleolus". Drag to rotate works. | |

## Video outline (3 minutes)

| Time | On screen |
|---|---|
| 0:00–0:10 | The pitch line, with a finished model already turning |
| 0:10–1:30 | Dive inside: body and heart, click into a cell, click into DNA and unzip it, click a base to get its molecule |
| 1:30–2:00 | A gear pair, to show it works beyond biology |
| 2:00–2:40 | How it works: Live as the voice, Flash as the builder, code-built geometry from the helpers, and how answers were checked against sources |
| 2:40–3:00 | Close: what a learner can now do that they couldn't before |

## Live demo safety

- Use rehearsed questions.
- Keep a saved copy of the main model in case Gemini returns a 503 on stage.
- Take an audience suggestion only if things are going well.

## Build order

| Time | Phase | Done when |
|---|---|---|
| 10:45–11:15 | **Phase 1 (Done):** Server with the worker security headers, Studio Canvas page with caption-to-part pointer, and the copied stage running one sample `circulation()` statement. Ready for Cloud Run deploy. | The live URL shows a model you can rotate (verified locally; Cloud Run deploy commands ready) |
| 11:15–12:00 | Flash builder streams helper statements into the stage | A typed "methane" builds part by part on Cloud Run |
| 13:00–13:45 | Live voice: hold to talk, the `build_model` tool, narration. The key stays on the server through a short-lived token or a proxy. | A spoken question gets a model and narration |
| 13:45–14:20 | Click a part, Live answers aloud and the part lights up. "What's inside?" builds the next level. Typed backup. | The full Dive inside flow works on the live URL |
| 14:20–14:45 | Rehearse, check facts against sources, save the backup models | Dive inside and the gear pair run cleanly 3 times in a row |
| 14:45–15:30 | Record the video, write the README and licence, final deploy | All three submission items are ready before 15:30 |

## Fallbacks and stretch goals

- **If Live isn't working by 14:00:** Flash writes the narration lines and Gemini TTS reads them aloud. It's slower, but voice stays in the core.
- **Stretch, only if ahead at 14:20:** the seasons with a new `sky()` helper. Animation already comes with `circulation()`, `dna()`, `mitosis()` and `mechanism()`.
- **Out of scope:** screenshot input.

## Budget

$50 of Google Cloud credits. These are estimates using the paid prices recorded in `prototype/core/cost.mjs` (checked 2026-12-04, per 1M tokens) and roughly 32 tokens per second of audio. Replace them with measured token counts after the first real runs.

| Model | Input | Output |
|---|---|---|
| `gemini-4-live` | text $0.75, audio $3, image $1 | text $4.50, audio $12 |
| `gemini-3.8-flash` | $0.75 | $3.75 |
| `gemini-3.8-flash-tts` (fallback only) | $0.50 | $9 |

**One full demo run**, meaning a spoken question, a build, narration and two part clicks:

| Piece | Estimate |
|---|---|
| Live: about 10 s of speech in, about 60 s of speech out, and context billed again each turn | $0.03–0.08 |
| Flash build: about 4k prompt tokens, 1–2.5k output tokens including thinking | about $0.01–0.02 |
| **Total per run** | **about $0.05–0.10** |

The prototype measured $0.009–0.09 per Live run, which fits.

**Day plan**

| Use | Runs | Estimate |
|---|---|---|
| Building and testing | about 150 | $8–15 |
| Rehearsal | about 30 | $2–3 |
| Judges, live demo and anyone else with the URL | about 100, capped | $5–10 |
| Cloud Run with one warm instance from 14:00 to 18:30, plus builds | | about $1–2 |
| **Planned total** | | **about $16–30** |
| Reserve | | $20 or more |

**Controls**
- When claiming credits at 10:35, put the Gemini API key's project on the billing account that holds the credits, and check the credits cover Gemini API usage. The free tier is what gave us 503s, so use the paid tier on demo day.
- Set Cloud Billing budget alerts at $10, $25 and $40. Alerts don't stop spending.
- The server enforces a hard cap: it counts tokens from each response's usage report and refuses new sessions past a daily dollar limit. It also limits each Live session to about 3 minutes, limits sessions at once, and limits each visitor's rate, because the Cloud Run URL is public.
- Log token counts per request (never the learner's words) and check the Billing report at lunch.

**OpenAI as a backup:** not recommended for the deployed app. The event requires building with Gemini, and judges score use of Gemini. On these numbers, $50 covers roughly 500 runs. If spending gets close to the limit, cut testing runs and tighten the cap first.

## What to bring from the prototype

Reviewed on 2026-12-05. Paths below are from the old project root, `/Users/nguyenminhtriet/Documents/3D_explainer/`. Local copies of the reference docs, prompts and code files are in `reference/` (git-ignored, never committed): `reference/docs/`, `reference/prompts/` and `reference/code/`. Copy the OpenClicky stage from the original path `/Users/nguyenminhtriet/Documents/3D_explainer/prototype/public/draw-stage/`. Our own pre-event code is rewritten today using these files as references. Only the third-party MIT library is copied, if a mentor agrees.

### Use OpenClicky's helpers (approved on 2026-12-05)

OpenClicky's stage already does most of the 3D work. Instead of Flash writing JSON for a renderer we write ourselves, Flash writes short drawing statements that call the stage's high-level helpers. The helpers are plain code with no AI inside:

- `molecule(x, y, w, h, {name} | {atoms, bonds})` builds a ball-and-stick model with its shape worked out from chemistry (VSEPR). Bond angles come from the helper, not the model. This is the fix for the misaligned methane bonds, which came from the model placing raw cylinders by hand.
- `mechanism(x, y, w, h, {parts, speed})` builds working gears, pulleys and belts that mesh and turn at the right speeds. This covers the gear-pair reserve, with animation included.
- `figure(...)` with `f.sphere`, `f.cyl`, `f.box`, `f.torus` and more, plus `part.label`, `part.spin` and `part.orbit`, for anything else, such as Earth, its axis and the sun.
- Built in already: drag to rotate, wheel to zoom, a part lights up under the pointer, and clicking sends the part's name to the page as a `figurePart` message.

The cost: AI-written statements run in the stage's worker, so the worker's no-network security header has to come along (see `server.mjs` below). The 2026-12-04 lesson stands: the header is what makes the sandbox safe.

### Copy as a library (ask a mentor first)

| Path | What it gives us |
|---|---|
| `prototype/public/draw-stage/` | OpenClicky's stage (MIT) with three.js r172 (MIT): `stage.js`, `stage-worker.js` (helpers above), `figure3d.js` (3D rendering, labels, motions, hover, click), `stage-pen.js`, `stage-sound.js`, `stage.css`, `vendor/three/`. Keep `LICENSE` and `NOTICE.md`. |

### Rewrite today, using these as references

| Path | What to take from it |
|---|---|
| `prototype/core/gemini-live.mjs` | Opening a Live session with the `@google/genai` 3.6.1 SDK on a `v1beta` client, tool declarations, sending all replies to one tool-call message together, the settle timer before an answer counts as done, `outputAudioTranscription` for captions, voice choice. New today: one `build_model` tool instead of `draw` and `run_example`, and microphone input (the prototype only sent text and a screenshot). |
| `docs/voice-rematch-plan.md`, phase V2 | Not built, but researched. `BLOCKING` tools only work at `MINIMAL` thinking. Make `build_model` `NON_BLOCKING` so Live keeps talking while Flash builds. Finish on `interactionStatus: IDLE`. Handle `interrupted` by flushing audio, plus `toolCallCancellation` and `goAway`. |
| `prototype/public/live-audio.js` | Plays Live's 24 kHz PCM audio back to back, unlocks audio on the first click, reports gaps and resets on interrupt. Small enough to rewrite in minutes. |
| `prototype/core/gemini-writer.mjs` | Streaming Flash with `generateContentStream`. `gemini-3.8-flash` rejects `MINIMAL`, so `LOW` is the fastest setting. |
| `prototype/core/gemini-tts.mjs` | The Option A fallback: one sentence to streamed 24 kHz audio, with Gemini TTS on `v1beta`. |
| `prototype/public/stage-host.js` | Pretends to be the WebView2 host so the copied stage runs unedited in a browser. This is how `figurePart` clicks reach the page. |
| `prototype/public/card.html` | The markup the stage expects (`#board`, `#stage`, `#figures`, `#labels3d`) and the script load order. |
| `prototype/server.mjs` | Security headers for the page, card and worker (`WORKER_CSP`: eval only, no network), the 20-second `WRITER_WAIT` limit, NDJSON streaming, body size limits, and logs that hold no learner words. Drop the `127.0.0.1`-only host check and the Keychain. On Cloud Run the key comes from an environment variable or Secret Manager. |
| `prototype/prompts/explain-live.md` | The teaching voice rules, quick-answer length and the named colours. Split into two prompts: the tutor for Live and the builder for Flash. The builder prompt should point to the helpers above. |
| `prototype/prompts/explain.md` | How the A1 writer streamed statements line by line for the worker. |

### Decisions and knowledge to carry over

| Path | What it settles |
|---|---|
| `CONTEXT.md` | Terms: quick answer, teaching voice, 3D exploration, part |
| `PRD.md` | Rules that make the pitch credible: written live and never premade, the smallest example, accuracy first, saying when it simplifies. Speed targets. |
| `docs/prototype-decisions.md`, Lessons | Gemini Live and TTS only work on `v1beta`. A model can skip a tool the prompt makes compulsory. The worker's security header is the real sandbox. |
| `docs/prototype-decisions.md`, 3D phase sources | Trusted sources to check methane, the seasons and gears for the video's "how we checked it" section. Includes the 23.44° tilt, measured from the perpendicular, and the gear-slide discrepancy. |
| `docs/prototype-decisions.md`, methane review and voice test 2c | What went wrong before: misaligned bonds, a too-broad 90° claim, Live sending drawings without speaking, first sound at 3–22 s, and 503s under load |
| `/Users/nguyenminhtriet/Documents/ChatGPT/Dictation tool/` (Philos) | Interaction rules: hold to talk, release to send, hold again to interrupt, captions show only the AI's words, errors appear inline and keep the draft |
| `docs/3d-phase/methane-a1.png` | The earlier methane result, for a before-and-after in the video |

### Leave behind

`prototype/core/keychain.mjs`, `prototype/core/cost.mjs`, the sandbox canary and check page, `prototype/public/voice-test.*`, the 2D style work (`card-style.*`, `public/design/`) and `run_example`. The helpers compute 3D geometry and gear speeds themselves.

## Open questions

- Whether a third-party MIT library or copied code counts as "from scratch". Ask a mentor if we reuse anything beyond normal libraries such as three.js.
- Which track the project is submitted to.
- Whether a Gemini 4 model other than `gemini-4-live` is available today, which would matter for Best use of Gemini 4.
