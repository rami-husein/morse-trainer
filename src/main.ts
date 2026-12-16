import "./style.css";
import { Sidetone } from "./audio/sidetone";
import { initChallenges } from "./challenges/ui";
import { attachInput } from "./input";
import { MorseDecoder } from "./morse/decoder";
import { KeyPlayer, buildWordSchedule } from "./morse/player";
import { DECODE, MORSE } from "./morse/table";
import { TelegraphKeyScene } from "./scene/key";

function must<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el as T;
}

const sceneContainer = must<HTMLDivElement>("scene");
const mastheadEl = must<HTMLElement>("masthead");
const decodedPanelEl = must<HTMLElement>("decoded-panel");
const decodedTextEl = must<HTMLSpanElement>("decoded-text");
const bufferStripEl = must<HTMLElement>("buffer-strip");
const bufferPatternEl = must<HTMLSpanElement>("buffer-pattern");
const bufferPreviewEl = must<HTMLSpanElement>("buffer-preview");
const challengePanelEl = must<HTMLElement>("challenge-panel");
const wpmInput = must<HTMLInputElement>("wpm");
const wpmValueEl = must<HTMLOutputElement>("wpm-value");
const gapWpmInput = must<HTMLInputElement>("gap-wpm");
const gapWpmValueEl = must<HTMLOutputElement>("gap-wpm-value");
const muteButton = must<HTMLButtonElement>("mute");
const backspaceButton = must<HTMLButtonElement>("backspace");
const clearButton = must<HTMLButtonElement>("clear");
const controlsPanelEl = must<HTMLElement>("controls");
const chartDetails = must<HTMLDetailsElement>("chart-details");
const chartGrid = must<HTMLDivElement>("morse-chart");
const freeModeButton = must<HTMLButtonElement>("mode-free");
const challengesModeButton = must<HTMLButtonElement>("mode-challenges");

const DEFAULT_WPM = 15;
const DEFAULT_GAP_WPM = 5;

type Mode = "free" | "challenges";
/** The app always starts in Free play; a saved challenge run is resumed on entering Challenges. */
let mode: Mode = "free";

const decoder = new MorseDecoder(DEFAULT_WPM, DEFAULT_GAP_WPM);
const sidetone = new Sidetone();
const telegraphKey = new TelegraphKeyScene(sceneContainer);

// --- Chart playback state + highlights ---
let userHeld = false;
let playingCell: HTMLButtonElement | null = null;
let playingSymbols: HTMLSpanElement[] = [];
let activeSymbolEl: HTMLSpanElement | null = null;

function clearActiveSymbol(): void {
  if (!activeSymbolEl) return;
  activeSymbolEl.classList.remove("active");
  activeSymbolEl = null;
}

function highlightSymbol(symbolIndex: number): void {
  clearActiveSymbol();
  const symbolEl = playingSymbols[symbolIndex];
  if (!symbolEl) return;
  symbolEl.classList.add("active");
  activeSymbolEl = symbolEl;
}

function clearHighlights(): void {
  clearActiveSymbol();
  if (playingCell) playingCell.classList.remove("playing");
  playingCell = null;
  playingSymbols = [];
}

/** Keep the decoder's symbol speed in step with the WPM slider. */
function syncDecoderWpm(): void {
  decoder.setWpm(Number(wpmInput.value));
}

// --- Chart player: playback feeds the decoder, sidetone, 3D key, and chart highlights ---
const player = new KeyPlayer({
  down(t, symbolIndex) {
    decoder.keyDown(t);
    sidetone.start();
    telegraphKey.setPressed(true);
    highlightSymbol(symbolIndex);
  },
  up(t) {
    decoder.keyUp(t);
    sidetone.stop();
    telegraphKey.setPressed(false);
    clearActiveSymbol();
  },
  done() {
    clearHighlights();
    // A WPM change made mid-playback takes effect for the decoder once the
    // letter that was already scheduled has finished.
    syncDecoderWpm();
  },
});

// --- Word player: decode-challenge Play button. Drives the sidetone and the
// 3D key only; it NEVER calls decoder.keyDown/keyUp. ---
const wordPlayer = new KeyPlayer({
  down() {
    sidetone.start();
    telegraphKey.setPressed(true);
  },
  up() {
    sidetone.stop();
    telegraphKey.setPressed(false);
  },
  done() {
    // No highlights or decoder state to clean up.
  },
});

function cancelWordPlayback(): void {
  if (!wordPlayer.active) return;
  wordPlayer.cancel();
  sidetone.stop();
  telegraphKey.setPressed(false);
}

/**
 * Abort any in-progress playback (chart playback or challenge word playback),
 * discard partial decoder symbols from chart playback, release the key
 * visually/audibly, and drop highlights. Does nothing when idle, so a pending
 * user-keyed buffer is never disturbed by Backspace/Clear in Free play.
 */
function cancelPlayback(): void {
  if (player.active) {
    player.cancel();
    decoder.cancelPending();
    sidetone.stop();
    telegraphKey.setPressed(false);
    clearHighlights();
    syncDecoderWpm();
  }
  cancelWordPlayback();
}

// --- Input -> decoder, sidetone, 3D key ---
attachInput(telegraphKey.domElement, {
  onDown(t) {
    userHeld = true;
    // A physical press during playback (chart or challenge word) cancels it
    // and starts fresh.
    cancelPlayback();
    decoder.keyDown(t);
    sidetone.start();
    telegraphKey.setPressed(true);
  },
  onUp(t) {
    userHeld = false;
    decoder.keyUp(t);
    sidetone.stop();
    telegraphKey.setPressed(false);
  },
});

// --- Controls ---
wpmInput.value = String(DEFAULT_WPM);
wpmValueEl.textContent = String(DEFAULT_WPM);
gapWpmInput.value = String(DEFAULT_GAP_WPM);
gapWpmValueEl.textContent = String(DEFAULT_GAP_WPM);
gapWpmInput.max = String(DEFAULT_WPM);

wpmInput.addEventListener("input", () => {
  const wpm = Number(wpmInput.value);
  // While a chart playback is running it keeps the schedule (and decoder
  // symbol speed) it started with; done()/cancelPlayback() sync the decoder.
  if (!player.active) decoder.setWpm(wpm);
  wpmValueEl.textContent = String(wpm);

  // Gap WPM can never exceed WPM: lower its ceiling and clamp the current
  // value (in the UI and in the decoder) when needed. Read the gap value
  // before lowering max, because assigning a smaller max auto-clamps the
  // range input's value in the DOM.
  const gapWpm = Number(gapWpmInput.value);
  gapWpmInput.max = String(wpm);
  if (gapWpm > wpm) {
    gapWpmInput.value = String(wpm);
    gapWpmValueEl.textContent = String(wpm);
    decoder.setGapWpm(wpm);
  }
});

gapWpmInput.addEventListener("input", () => {
  const gapWpm = Number(gapWpmInput.value);
  decoder.setGapWpm(gapWpm);
  gapWpmValueEl.textContent = String(gapWpm);
});

muteButton.addEventListener("click", () => {
  const muted = !sidetone.muted;
  sidetone.setMuted(muted);
  muteButton.textContent = muted ? "Sound: off" : "Sound: on";
  muteButton.setAttribute("aria-pressed", String(muted));
});

backspaceButton.addEventListener("click", () => {
  cancelPlayback();
  decoder.backspace();
});

clearButton.addEventListener("click", () => {
  cancelPlayback();
  decoder.clear();
});

// Drop focus from any clicked control so Space always keys instead of
// re-triggering a button or nudging a range input. Text inputs (the decode
// challenge answer field) are NOT blurred: they need to keep focus for typing.
document.addEventListener("click", (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const control = target?.closest("button, input[type='range'], summary");
  if (control instanceof HTMLElement) control.blur();
});

// --- Morse chart (A-Z, 0-9): click a letter to play it on the key ---
const toSymbols = (pattern: string): string => pattern.replace(/\./g, "·").replace(/-/g, "−");

function playChartLetter(pattern: string, cell: HTMLButtonElement, symbols: HTMLSpanElement[]): void {
  // Chart playback only exists in Free play, and is ignored while the user
  // is physically holding the key.
  if (mode !== "free" || userHeld) return;

  if (player.active) {
    // Cancel-and-replace: discard the in-progress letter's partial symbols.
    cancelPlayback();
  } else if (decoder.buffer.length > 0) {
    // Not mid-playback, but an uncommitted letter is waiting (user-keyed, or
    // a finished playback still inside its gap): commit it before appending.
    decoder.commitPending();
  }

  playingCell = cell;
  playingSymbols = symbols;
  cell.classList.add("playing");

  // Current WPM slider sets this letter's timing; later WPM changes only
  // affect the next letter.
  const unit = 1200 / Number(wpmInput.value);
  player.play(pattern, unit, performance.now());
}

for (const char of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") {
  const pattern = MORSE[char];
  if (!pattern) continue;

  const cell = document.createElement("button");
  cell.type = "button";
  cell.className = "chart-cell";
  const spoken = [...pattern].map((symbol) => (symbol === "." ? "dot" : "dash")).join(" ");
  cell.setAttribute("aria-label", `Play ${char}: ${spoken}`);

  const charEl = document.createElement("span");
  charEl.className = "chart-char";
  charEl.textContent = char;

  const patternEl = document.createElement("span");
  patternEl.className = "chart-pattern";
  const symbols: HTMLSpanElement[] = [];
  for (const symbol of pattern) {
    const symbolEl = document.createElement("span");
    symbolEl.className = "chart-sym";
    symbolEl.textContent = symbol === "." ? "·" : "−";
    symbols.push(symbolEl);
    patternEl.appendChild(symbolEl);
  }

  cell.append(charEl, patternEl);
  cell.addEventListener("click", () => playChartLetter(pattern, cell, symbols));
  chartGrid.appendChild(cell);
}

// --- Challenges mode ---
/** Play a decode-challenge word on the key + sidetone only (never the decoder). */
function playWord(word: string): void {
  // Clicking Play again (or while something else plays) restarts cleanly.
  cancelPlayback();
  const wpm = Number(wpmInput.value);
  const gapWpm = Math.min(Number(gapWpmInput.value), wpm);
  const unit = 1200 / wpm;
  const gapUnit = 1200 / gapWpm;
  wordPlayer.playSchedule(buildWordSchedule(word, unit, gapUnit), performance.now());
}

const challenges = initChallenges({
  decoder,
  cancelPlayback,
  playWord,
  onLayoutChange: () => updateSceneRect(),
});

/**
 * Frame the 3D key inside the viewport area that is free of UI panels for the
 * current mode/layout. Called on startup, resize, mode switches, and whenever
 * the challenge panel changes size.
 */
function updateSceneRect(): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (vw === 0 || vh === 0) return;

  const margin = 8;
  const shortLandscape = vh <= 560 && vw >= vh;
  const mastheadBottom = mastheadEl.getBoundingClientRect().bottom;
  const bufferRect = bufferStripEl.getBoundingClientRect();
  const challengeRect = challengePanelEl.hidden ? null : challengePanelEl.getBoundingClientRect();
  const controlsRect = controlsPanelEl.getBoundingClientRect();

  let top = mastheadBottom;
  if (bufferRect.height > 0) top = Math.max(top, bufferRect.bottom);

  if (shortLandscape) {
    let right = vw - margin;
    if (challengeRect && challengeRect.left > vw * 0.45) {
      // Challenges layout: the challenge panel sits in the right column below
      // the controls, so the key gets the left column below the top panels.
      right = Math.min(controlsRect.left, challengeRect.left) - margin;
    }
    telegraphKey.setViewRect({ left: margin, top: top + margin, right, bottom: vh - margin });
    return;
  }

  if (challengeRect) top = Math.max(top, challengeRect.bottom);
  telegraphKey.setViewRect({ left: margin, top: top + margin, right: vw - margin, bottom: controlsRect.top - margin });
}

function setMode(nextMode: Mode): void {
  if (nextMode === mode) return;

  // Switching modes in either direction: cancel any playback, clear the
  // decoder, and make sure the sidetone is stopped.
  cancelPlayback();
  decoder.clear();
  sidetone.stop();
  telegraphKey.setPressed(false);
  clearHighlights();
  mode = nextMode;

  const inChallenges = nextMode === "challenges";
  freeModeButton.setAttribute("aria-pressed", String(!inChallenges));
  challengesModeButton.setAttribute("aria-pressed", String(inChallenges));
  chartDetails.hidden = inChallenges; // no chart (and no chart playback) in Challenges

  if (inChallenges) challenges.enter();
  else challenges.exit();

  updateSceneRect();
}

freeModeButton.addEventListener("click", () => setMode("free"));
challengesModeButton.addEventListener("click", () => setMode("challenges"));

// --- DOM rendering (only touched when decoded values change) ---
let shownText: string | null = null;
let shownBuffer: string | null = null;

function renderDecoded(): void {
  const text = decoder.text;
  if (text !== shownText) {
    shownText = text;
    decodedTextEl.textContent = text;
  }

  const buffer = decoder.buffer;
  if (buffer !== shownBuffer) {
    shownBuffer = buffer;
    bufferPatternEl.textContent = toSymbols(buffer);
    if (buffer.length === 0) {
      bufferPreviewEl.textContent = "";
      bufferPreviewEl.classList.remove("invalid");
    } else {
      const decoded = DECODE[buffer];
      bufferPreviewEl.textContent = decoded ? `→ ${decoded}` : "→ ?";
      bufferPreviewEl.classList.toggle("invalid", !decoded);
    }
  }
}

// --- Frame loop ---
let lastFrame = performance.now();
let rectInitialized = false;

function frame(now: number): void {
  const dt = (now - lastFrame) / 1000;
  lastFrame = now;

  const t = performance.now();
  // Fire scheduled playback key events first so the decoder sees them before
  // it evaluates gap timing for this frame. The word player never touches the
  // decoder.
  player.tick(t);
  wordPlayer.tick(t);
  decoder.tick(t);
  telegraphKey.update(dt);
  renderDecoded();

  if (!rectInitialized) {
    rectInitialized = true;
    updateSceneRect();
  }

  requestAnimationFrame(frame);
}

window.addEventListener("resize", updateSceneRect);
window.addEventListener("load", updateSceneRect);

renderDecoded();
updateSceneRect();
requestAnimationFrame(frame);
