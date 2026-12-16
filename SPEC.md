# Morse Trainer — Spec

Local-only browser Morse code trainer/simulator: a procedural 3D straight telegraph key you can click, tap, or hold (pointer or Space) to send Morse, with live decoding text and a Web Audio sidetone. No backend, no network calls, no external assets.

## Stack

- Vite + vanilla TypeScript (no framework)
- three.js for the 3D key
- Vitest for decoder, player, and challenge-run tests
- Static build, deployed to GitHub Pages via Actions (`.github/workflows/deploy.yml`)

## Timing rules

Two speeds (Farnsworth-style spacing): **WPM** sets the symbol (dot/dash) speed, **Gap WPM** sets the spacing speed used for letter and word gaps.

- WPM is user-adjustable: 5–40, integer step 1, default 15.
- Gap WPM is user-adjustable: 2..WPM, integer step 1, default 5 (at default WPM 15). **Invariant: Gap WPM never exceeds WPM.** The decoder computes the effective gap WPM as `min(gapWpm, wpm)`, so a larger value is clamped rather than shortening gaps below the symbol speed.
- Symbol unit = `1200 / WPM` ms (at 15 WPM: 80 ms).
- Gap unit = `1200 / min(Gap WPM, WPM)` ms (at Gap 5: 240 ms).
- On key release, press duration `d`: `d < 2 symbol units` → dot `.`, otherwise dash `-` (exactly 2 symbol units is a dash). Dot/dash classification uses WPM only, never Gap WPM.
- Silence is measured from the most recent key release.
- Letter commit: with a non-empty letter buffer and silence ≥ 3 gap units (at Gap 5: 720 ms), look up the buffer in the Morse table and append the character to the text, or `?` if the pattern is unknown. Clear the buffer.
- Word space: silence ≥ 7 gap units (at Gap 5: 1680 ms) after a letter was committed appends one space ` `. Only once per gap. Never added if the text is empty or already ends with a space.
- Pressing the key again cancels any pending gap timing; the new press starts/continues a letter.
- Changing WPM or Gap WPM takes effect immediately for subsequent timing.

## Decoder API (`src/morse/decoder.ts`)

Pure logic: no DOM, no three.js, no clock reads (all timestamps passed in, in ms).

- `new MorseDecoder(wpm, gapWpm)`
- `setWpm(wpm)`
- `setGapWpm(gapWpm)`
- `keyDown(t)` — ignore if already down.
- `keyUp(t)` — ignore if not down; classifies the press and appends to the buffer.
- `tick(t)` — evaluates letter-commit and word-space gap rules; called every frame.
- `backspace()` — clears a non-empty buffer first, otherwise removes the last character of text.
- `clear()` — resets buffer, text, and pending gap state.
- `commitPending()` — if the buffer is non-empty, commit it immediately (append `DECODE[buffer] ?? '?'`, clear the buffer). The release timestamp is left alone so the normal word-space rule can still fire once after 7 gap units; an empty buffer is a no-op and the letter is never committed twice.
- `cancelPending()` — abort pending keying without producing anything: release the key, clear the buffer, set `releasedAt = null`, `gapHandled = false`. Text is untouched.
- Getters: `unit` (`1200 / wpm`), `gapUnit` (`1200 / min(gapWpm, wpm)`), `buffer` (e.g. `".-"`), `text`, `isDown`.

## Morse table (`src/morse/table.ts`)

- `MORSE: Record<string, string>` using `.` and `-`: A–Z, 0–9, and `. , ? / =` with standard ITU codes.
- `DECODE: Record<string, string>` — reverse map.

## Sidetone (`src/audio/sidetone.ts`)

- `Sidetone` with `start()`, `stop()`, `setMuted(b)`, `muted` getter.
- `AudioContext` created lazily on first `start()` (inside the user gesture); `resume()` if suspended.
- Persistent sine `OscillatorNode` at 600 Hz → `GainNode` → destination, started once.
- Gain ramps linearly to 0.2 over 5 ms on `start()`, and to 0 over 5 ms on `stop()`, cancelling scheduled values and anchoring at the current value first to avoid clicks.
- While muted, `start()` does nothing; `setMuted(true)` stops any current tone.

## 3D key (`src/scene/key.ts`)

- Procedural three.js scene in a container: `WebGLRenderer` (antialias, pixel ratio capped at 2), dark solid background, `PerspectiveCamera` at a fixed 3/4 view, no orbit controls.
- Primitives only, no external models or textures: brown box wooden base, brass lever (gold material, metalness ~0.8, roughness ~0.3) on a pivot `Group` near the back, black cylindrical knob at the front, two brass pivot posts, a spring, and a contact under the lever front.
- Hemisphere/ambient light plus directional light; contact emissive glows while pressed.
- `setPressed(pressed)`, `update(dtSeconds)` lerps pivot rotation toward −0.06 rad (front dips) or 0, settling within ~30–40 ms; handles window resize; exposes `domElement`.
- `setViewRect(rect | null)` tells the camera which viewport area (CSS px) is free of UI; the fixed-view camera then picks its distance and aim point so the whole key fits centered inside that rect (used to keep the key clear of the overlay panels in Free play, Challenges, the results screen, and the compact landscape layouts).

## Input (`src/input.ts`)

- One logical key, down while any source (pointer, Space) is held. `onDown` fires only on none-held → held; `onUp` only when the last source releases. Timestamps use `performance.now()`.
- Pointer events on the three.js canvas: primary button only, `setPointerCapture` on down, release on `pointerup` / `pointercancel` / `lostpointercapture`; `touch-action: none`; context menu suppressed.
- Space on window: `keydown` (ignore `e.repeat`) → down, `keyup` → up, `preventDefault()` on both.
- Exception: while a text input, textarea, or contenteditable element has focus (e.g. the decode challenge answer input), Space is ignored entirely — no keying, no `preventDefault()` — so typing spaces into the field works normally. Range inputs and buttons are not text entry.
- Window `blur` and `visibilitychange` (hidden) release all sources.

## Chart playback (`src/morse/player.ts`, wired in `src/main.ts`)

Clicking a letter or digit in the Morse chart makes the 3D key play that character's dots and dashes (key dips, sidetone beeps) and feeds the same events to the decoder, so the letter is typed into the decoded text exactly as if keyed by hand.

- Speed: current WPM slider at the time of the click. `unit = 1200 / WPM` ms. Dot = key down 1 unit; dash = key down 3 units; between symbols of the same letter = key up 1 unit of silence (standard ITU symbol timing).
- Decoder feed: `decoder.keyDown(t)` / `decoder.keyUp(t)` receive the EXACT scheduled timestamps (`startTime + offset`), not the frame time, so durations are exact (dot 1 unit < 2 → `.`, dash 3 units → `-`). After the last symbol the decoder's normal gap logic commits the letter after 3 gap units of silence and adds a word space after 7 gap units, same as human keying. Nothing is force-committed at the end.
- Cancel-and-replace:
  - Clicking a chart letter while another playback is in progress cancels the current playback (its partial symbols are discarded from the decoder buffer, the key is released visually, sidetone stops), then starts the new letter.
  - Clicking a chart letter when NOT mid-playback but the decoder buffer is non-empty (user-keyed, or a finished playback whose letter has not committed yet) commits that buffer immediately as a letter, then starts the new letter. Clicking A then B quickly after A's playback has ended therefore gives "AB".
  - A physical user press (pointer or Space) during playback cancels the playback (partial symbols discarded, released), then proceeds normally as a fresh `keyDown`.
  - Chart clicks while the user is physically holding the key are ignored.
  - Backspace or Clear during playback cancels the playback first (partial discarded), then does the normal backspace/clear.
  - Changing WPM mid-playback: the playing letter keeps the schedule (and decoder symbol speed) it started with; the next letter uses the new WPM.
- Mute is respected: the key still animates, but no tone plays.
- Player API (pure: no DOM, audio, three.js, or clock reads):
  - `PlayStep { symbolIndex, letterIndex?, downAt, upAt }` — offsets in ms from the start of playback (`letterIndex` is only set by word schedules).
  - `buildSchedule(pattern, unit): PlayStep[]` — e.g. `"-."` at unit 80 → `[{symbolIndex: 0, downAt: 0, upAt: 240}, {symbolIndex: 1, downAt: 320, upAt: 400}]`. Unchanged by the word-schedule addition.
  - `buildWordSchedule(word, unit, gapUnit): PlayStep[]` — looks letters up in `MORSE`; inside a letter dot = down 1 unit, dash = down 3 units, 1 unit of silence between symbols; between letters 3 × gapUnit of silence (Farnsworth spacing, matching the decoder). `symbolIndex` is the symbol's index within its own letter, `letterIndex` is the letter's index in the word. Example: `"ET"` at unit 80, gapUnit 240 → E down 0–80, T down 800–1040.
  - `KeyPlayer(callbacks { down(t, symbolIndex), up(t, symbolIndex), done() })` with `play(pattern, unit, startTime)` (replaces any current schedule without callbacks), `playSchedule(steps, startTime)` (same, for arbitrary pre-built steps such as word schedules), `tick(now)` (fires every down/up whose scheduled time is ≤ now, in order, passing the scheduled timestamp; one big-jump tick fires everything in order then `done()` once), `cancel()` (stops silently, no callbacks), and getters `active`, `isDown`, `currentSymbol`.
- Chart DOM: each cell is a `<button type="button" class="chart-cell">` with an `aria-label` like "Play A: dot dash"; the pattern renders as one `<span class="chart-sym">` per symbol (`·` / `−`). While playing, the cell has class `playing` and the symbol currently held down gets class `active`; both are removed when playback finishes or is cancelled. After a click the button is blurred so Space keeps keying. Clicking a cell never keys the telegraph (the chart is not the canvas).

## Challenges

A shared header segmented toggle switches between **Free play** (the app described above, unchanged) and **Challenges**. The app always starts in Free play on load; a saved run is resumed only when entering Challenges. Everything is local (no leaderboard, no network).

### Mode switching

- Switching modes in either direction: cancel any playback, `decoder.clear()`, stop the sidetone.
- In Challenges mode the Morse chart `<details>` is hidden entirely (`display: none`) and chart playback is impossible (guard in the click handler). Free play is unchanged.
- The challenge panel sits near the top/centre of the overlay; the camera is reframed with `setViewRect` so the key stays fully visible and uncovered in the free area on desktop, tablet, phone portrait, and both compact short-landscape sizes.

### Challenge content (`src/challenges/data.ts`)

Ten fixed challenges, in this order; maximum total = 170 points.

| # | id | type | word | points |
|---|---|---|---|---|
| 1 | c01 | encode | HI | 10 |
| 2 | c02 | decode | SOS | 10 |
| 3 | c03 | encode | SOS | 10 |
| 4 | c04 | decode | CAT | 15 |
| 5 | c05 | encode | TEA | 15 |
| 6 | c06 | decode | DOG | 15 |
| 7 | c07 | encode | MORSE | 20 |
| 8 | c08 | decode | RADIO | 20 |
| 9 | c09 | encode | QUIZ | 25 |
| 10 | c10 | decode | SIGNAL | 30 |

### Types

- **encode — "Key this word"**: the prompt shows the word. The player keys it on the 3D telegraph key (pointer or Space, same decoder and timing as Free play); the decoded text and live buffer panels stay visible. Submit checks the answer:
  - First `decoder.commitPending()` (a not-yet-committed last letter counts).
  - Answer = `decoder.text` with all whitespace removed and uppercased; correct if it equals the target word.
  - Wrong: feedback "Not quite — you keyed: <answer or '(nothing)'>", attempts + 1, then `decoder.clear()` so the word is re-keyed from scratch.
  - Backspace and Clear keep working.
- **decode — "What does this say?"**: the prompt shows the word's Morse as `·` and `−` (same glyphs as the chart), letters separated by a wide gap, e.g. `· · ·   − − −   · · ·`. A Play button plays the whole word on the 3D key + sidetone only: it uses a second `KeyPlayer` whose callbacks never call `decoder.keyDown/keyUp`, so the decoded text is untouched. Playback uses the current WPM and Gap WPM (dot 1 symbol unit, dash 3 symbol units, 1 symbol unit between symbols of a letter, 3 gap units between letters). Clicking Play again restarts; a physical key press cancels it. The player types the answer into a labelled text input (`<label for="challenge-input">`) that auto-focuses when the challenge appears; Enter = Submit, or Next when awaiting Next. The answer is the input value with whitespace removed and uppercased; wrong shows "Not quite — try again", attempts + 1, and selects the input text. Space typed in the input enters a space and does not key (see Input).

### Scoring, skip, next, results

- Attempt 1 correct → full points; attempt 2 correct → `Math.floor(points / 2)`; attempt 3+ correct → 0 points (still advances). Unlimited attempts.
- Skip → 0 points and advances immediately (recorded as skipped; skipping the 10th goes straight to results).
- After a correct answer: feedback "Correct! +N" (or "Correct! +0") and a Next button (Enter in the decode input also works as Next). Next advances; after the 10th, Next shows the results screen.
- Challenge panel header while running: `Challenge N / 10 · Score S · Best B` (Best shows "—" when there is no best yet), plus a small "Restart run" button using a two-click arm pattern ("Restart run" → "Sure? Restart", reverting after a few seconds; never `window.confirm`). A second click discards the run and starts fresh at c01 with score 0.
- Results screen: "Run complete: X / 170", the per-challenge list (word, type, points earned, or "skipped"), "Best: Y" with a "New best!" badge when the best was beaten, and a "Play again" button (starts a fresh run at c01). The decoded/buffer panels are hidden on the results screen to give the list and key more room.

### Pure run logic (`src/challenges/run.ts`)

No DOM, no storage access, immutable transitions:

- State: `{ version: 1, index, attempts, score, results: Array<{ id, points, skipped }>, awaitingNext }`. `index` is the 0-based current challenge (equals 10 when complete); `results` holds finished challenges in order (length = `index` normally, `index + 1` while `awaitingNext`).
- `newRun()`, `submit(state, answer) → { state, correct, earned }`, `skip(state)`, `next(state)`, `isComplete(state)`, `pointsFor(points, attempt)`, `normalize(answer)`, `currentChallenge(state)`, `MAX_SCORE` (170), `serialize(state)`, `deserialize(raw)`.
- `deserialize` validates shape and version and returns `null` on anything invalid: garbage/JSON errors, wrong/missing version, non-integer or out-of-range index, results length mismatch (including `awaitingNext` consistency), wrong result ids, score not equal to the sum of result points, points that are not a valid scoring outcome, skipped results with non-zero points, bad types.

### Storage (`src/challenges/storage.ts`)

- localStorage keys: `morse-trainer:challenge-run:v1` (in-progress run as serialized JSON) and `morse-trainer:challenge-best:v1` (best score as a number string).
- All access is wrapped in try/catch: private mode, disabled storage, or quota errors never break the app, they just skip persistence.
- The run is saved after every state change. On completing a run: the best is updated when higher (a first completion always sets it) and the in-progress key is deleted.
- Resume: entering Challenges with a valid saved run continues at the saved challenge with its saved attempts and score; an invalid saved run is ignored (and replaced by a fresh run). Exiting to Free play leaves the saved run intact. If a run was completed and the user returns to Free play without pressing "Play again", the saved run is gone, so entering Challenges again starts a fresh run.

## UI

- Full-window 3D canvas behind an overlay (`pointer-events: none`; `auto` only on controls, chart, challenge panel, and the text panel).
- Top: title "Morse Trainer", hint "Click / tap / hold the key, or hold Space", and the segmented mode toggle "Free play" | "Challenges" (active segment filled with the brass/amber accent).
- Decoded text panel: large monospace text with a blinking caret, wrapping long text.
- Live buffer: current letter with `.` → `·` and `-` → `−`, plus faint preview (e.g. `→ A`) or `→ ?` when invalid.
- Controls: WPM slider (5–40, default 15) with numeric value; Gap WPM slider (min 2, max = current WPM, step 1, default 5) with numeric value and tooltip "Slower = longer pause allowed between symbols before a letter ends"; Sound toggle ("Sound: on" / "Sound: off"); Backspace; Clear. Moving the WPM slider updates the Gap WPM slider's max, and if Gap WPM is now above WPM it is lowered to equal WPM in both the slider and the decoder. Clicked buttons and range inputs blur so Space always keys; the decode answer text input is exempt (it keeps focus so typing works).
- Reference chart: collapsed `<details><summary>Morse chart</summary>` with an A–Z and 0–9 grid of click-to-play buttons (see Chart playback). Hidden in Challenges mode.
- Challenge panel (see Challenges) lives in `src/challenges/ui.ts`; all its controls are real `<button>` elements and the answer input has a label.
- Style: dark, vintage telegraph feel (brass/amber on near-black), system fonts only.
- Frame loop: `requestAnimationFrame` → `player.tick(now)` and `wordPlayer.tick(now)` (before the decoder so scheduled key events land first), `decoder.tick(now)`, `scene.update(dt)`, render, and update text/buffer DOM only when values change.
