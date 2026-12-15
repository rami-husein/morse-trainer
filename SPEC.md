# Morse Trainer — Spec

Local-only browser Morse code trainer/simulator: a procedural 3D straight telegraph key you can click, tap, or hold (pointer or Space) to send Morse, with live decoding text and a Web Audio sidetone. No backend, no network calls, no external assets.

## Stack

- Vite + vanilla TypeScript (no framework)
- three.js for the 3D key
- Vitest for decoder tests
- Local git only (no remote)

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

## Input (`src/input.ts`)

- One logical key, down while any source (pointer, Space) is held. `onDown` fires only on none-held → held; `onUp` only when the last source releases. Timestamps use `performance.now()`.
- Pointer events on the three.js canvas: primary button only, `setPointerCapture` on down, release on `pointerup` / `pointercancel` / `lostpointercapture`; `touch-action: none`; context menu suppressed.
- Space on window: `keydown` (ignore `e.repeat`) → down, `keyup` → up, `preventDefault()` on both.
- Window `blur` and `visibilitychange` (hidden) release all sources.

## UI

- Full-window 3D canvas behind an overlay (`pointer-events: none`; `auto` only on controls, chart, and the text panel).
- Top: title "Morse Trainer" and hint "Click / tap / hold the key, or hold Space".
- Decoded text panel: large monospace text with a blinking caret, wrapping long text.
- Live buffer: current letter with `.` → `·` and `-` → `−`, plus faint preview (e.g. `→ A`) or `→ ?` when invalid.
- Controls: WPM slider (5–40, default 15) with numeric value; Gap WPM slider (min 2, max = current WPM, step 1, default 5) with numeric value and tooltip "Slower = longer pause allowed between symbols before a letter ends"; Sound toggle ("Sound: on" / "Sound: off"); Backspace; Clear. Moving the WPM slider updates the Gap WPM slider's max, and if Gap WPM is now above WPM it is lowered to equal WPM in both the slider and the decoder. Clicked buttons/inputs blur so Space always keys.
- Reference chart: collapsed `<details><summary>Morse chart</summary>` with an A–Z and 0–9 grid.
- Style: dark, vintage telegraph feel (brass/amber on near-black), system fonts only.
- Frame loop: `requestAnimationFrame` → `decoder.tick(now)`, `scene.update(dt)`, render, and update text/buffer DOM only when values change.
