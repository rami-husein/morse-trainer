import "./style.css";
import { Sidetone } from "./audio/sidetone";
import { attachInput } from "./input";
import { MorseDecoder } from "./morse/decoder";
import { KeyPlayer } from "./morse/player";
import { DECODE, MORSE } from "./morse/table";
import { TelegraphKeyScene } from "./scene/key";

function must<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el as T;
}

const sceneContainer = must<HTMLDivElement>("scene");
const decodedTextEl = must<HTMLSpanElement>("decoded-text");
const bufferPatternEl = must<HTMLSpanElement>("buffer-pattern");
const bufferPreviewEl = must<HTMLSpanElement>("buffer-preview");
const wpmInput = must<HTMLInputElement>("wpm");
const wpmValueEl = must<HTMLOutputElement>("wpm-value");
const gapWpmInput = must<HTMLInputElement>("gap-wpm");
const gapWpmValueEl = must<HTMLOutputElement>("gap-wpm-value");
const muteButton = must<HTMLButtonElement>("mute");
const backspaceButton = must<HTMLButtonElement>("backspace");
const clearButton = must<HTMLButtonElement>("clear");
const chartGrid = must<HTMLDivElement>("morse-chart");

const DEFAULT_WPM = 15;
const DEFAULT_GAP_WPM = 5;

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

// --- Playback player: drives decoder, sidetone, 3D key, and chart highlights ---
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

/**
 * Abort an in-progress chart playback: discard its partial symbols from the
 * decoder, release the key (visually and audibly), and drop highlights.
 * Does nothing when no playback is active, so a pending user-keyed buffer is
 * never disturbed by Backspace/Clear.
 */
function cancelPlayback(): void {
  if (!player.active) return;
  player.cancel();
  decoder.cancelPending();
  sidetone.stop();
  telegraphKey.setPressed(false);
  clearHighlights();
  syncDecoderWpm();
}

// --- Input -> decoder, sidetone, 3D key ---
attachInput(telegraphKey.domElement, {
  onDown(t) {
    userHeld = true;
    // A physical press during chart playback cancels it and starts fresh.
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
  // While a playback is running it keeps the schedule (and decoder symbol
  // speed) it started with; done()/cancelPlayback() sync the decoder after.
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

// Drop focus from any clicked control (including chart buttons) so Space
// always keys instead of re-triggering the control or nudging a range input.
document.addEventListener("click", (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const control = target?.closest("button, input, summary");
  if (control instanceof HTMLElement) control.blur();
});

// --- Morse chart (A-Z, 0-9): click a letter to play it on the key ---
const toSymbols = (pattern: string): string => pattern.replace(/\./g, "·").replace(/-/g, "−");

function playChartLetter(pattern: string, cell: HTMLButtonElement, symbols: HTMLSpanElement[]): void {
  // Chart clicks are ignored while the user is physically holding the key.
  if (userHeld) return;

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

function frame(now: number): void {
  const dt = (now - lastFrame) / 1000;
  lastFrame = now;

  const t = performance.now();
  // Fire scheduled playback key events first so the decoder sees them before
  // it evaluates gap timing for this frame.
  player.tick(t);
  decoder.tick(t);
  telegraphKey.update(dt);
  renderDecoded();

  requestAnimationFrame(frame);
}

renderDecoded();
requestAnimationFrame(frame);
