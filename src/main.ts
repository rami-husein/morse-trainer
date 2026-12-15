import "./style.css";
import { Sidetone } from "./audio/sidetone";
import { attachInput } from "./input";
import { MorseDecoder } from "./morse/decoder";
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

// --- Input -> decoder, sidetone, 3D key ---
attachInput(telegraphKey.domElement, {
  onDown(t) {
    decoder.keyDown(t);
    sidetone.start();
    telegraphKey.setPressed(true);
  },
  onUp(t) {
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
  decoder.setWpm(wpm);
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
  decoder.backspace();
});

clearButton.addEventListener("click", () => {
  decoder.clear();
});

// Drop focus from any clicked control so Space always keys instead of
// re-triggering a button or nudging the range input.
document.addEventListener("click", (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const control = target?.closest("button, input, summary");
  if (control instanceof HTMLElement) control.blur();
});

// --- Morse chart (A-Z, 0-9) ---
const toSymbols = (pattern: string): string => pattern.replace(/\./g, "·").replace(/-/g, "−");

for (const char of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") {
  const pattern = MORSE[char];
  if (!pattern) continue;
  const cell = document.createElement("div");
  cell.className = "chart-cell";
  const charEl = document.createElement("span");
  charEl.className = "chart-char";
  charEl.textContent = char;
  const patternEl = document.createElement("span");
  patternEl.className = "chart-pattern";
  patternEl.textContent = toSymbols(pattern);
  cell.append(charEl, patternEl);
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

  decoder.tick(now);
  telegraphKey.update(dt);
  renderDecoded();

  requestAnimationFrame(frame);
}

renderDecoded();
requestAnimationFrame(frame);
