/**
 * Challenges mode UI: owns the challenge panel DOM, the in-progress run state,
 * scoring, and localStorage persistence. All run logic lives in ./run.ts and
 * all storage access in ./storage.ts.
 */
import { MORSE } from "../morse/table";
import type { Challenge } from "./data";
import { CHALLENGES } from "./data";
import {
  isComplete,
  MAX_SCORE,
  newRun,
  next,
  normalize,
  skip,
  submit,
  type RunState,
} from "./run";
import { clearRun, loadBest, loadRun, saveBest, saveRun } from "./storage";

export interface ChallengeDecoder {
  readonly text: string;
  readonly buffer: string;
  commitPending(): void;
  clear(): void;
}

export interface ChallengeCallbacks {
  decoder: ChallengeDecoder;
  /** Cancel any chart or word playback, release the key and stop the sidetone. */
  cancelPlayback(): void;
  /** Play a word on the key + sidetone only (never feeds the decoder). */
  playWord(word: string): void;
  /** Called whenever the panel's content or size changes so the scene can reframe. */
  onLayoutChange(): void;
}

export interface ChallengesController {
  enter(): void;
  exit(): void;
  isActive(): boolean;
}

const TYPE_LABELS: Record<Challenge["type"], string> = {
  encode: "Key this word",
  decode: "What does this say?",
};

/** Window in which the second "Sure? Restart" click must follow the first. */
const RESTART_ARM_MS = 3500;

const SYMBOLS: Record<string, string> = { ".": "·", "-": "−" };

function must<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el as T;
}

function morsePromptText(word: string): string {
  return [...word.toUpperCase()]
    .map((char) => MORSE[char])
    .filter((pattern): pattern is string => pattern !== undefined)
    .map((pattern) => [...pattern].map((symbol) => SYMBOLS[symbol] ?? symbol).join(" "))
    .join("   ");
}

export function initChallenges(callbacks: ChallengeCallbacks): ChallengesController {
  const uiEl = must<HTMLDivElement>("ui");
  const panelEl = must<HTMLElement>("challenge-panel");
  const headEl = must<HTMLDivElement>("challenge-head");
  const progressEl = must<HTMLSpanElement>("challenge-progress");
  const restartEl = must<HTMLButtonElement>("challenge-restart");
  const bodyEl = must<HTMLDivElement>("challenge-body");
  const typeEl = must<HTMLDivElement>("challenge-type");
  const wordEl = must<HTMLDivElement>("challenge-word");
  const morseEl = must<HTMLDivElement>("challenge-morse");
  const playEl = must<HTMLButtonElement>("challenge-play");
  const inputEl = must<HTMLInputElement>("challenge-input");
  const submitEl = must<HTMLButtonElement>("challenge-submit");
  const skipEl = must<HTMLButtonElement>("challenge-skip");
  const nextEl = must<HTMLButtonElement>("challenge-next");
  const feedbackEl = must<HTMLDivElement>("challenge-feedback");
  const resultsEl = must<HTMLDivElement>("challenge-results");

  let active = false;
  let run: RunState = newRun();
  let feedbackText = "";
  let feedbackKind: "" | "ok" | "bad" = "";
  let restartArmed = false;
  let restartTimer: number | null = null;
  /** True when the next render should move keyboard focus into the decode input. */
  let focusPending = false;
  let results: { best: number; newBest: boolean } | null = null;

  function setFeedback(text: string, kind: "" | "ok" | "bad"): void {
    feedbackText = text;
    feedbackKind = kind;
    feedbackEl.textContent = text;
    feedbackEl.classList.toggle("ok", kind === "ok");
    feedbackEl.classList.toggle("bad", kind === "bad");
  }

  function disarmRestart(): void {
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
    restartArmed = false;
    updateRestartLabel();
  }

  function updateRestartLabel(): void {
    restartEl.textContent = restartArmed ? "Sure? Restart" : "Restart run";
    restartEl.classList.toggle("armed", restartArmed);
  }

  function renderMorsePrompt(word: string): void {
    morseEl.textContent = "";
    const letters = [...word.toUpperCase()]
      .map((char) => MORSE[char])
      .filter((pattern): pattern is string => pattern !== undefined);

    letters.forEach((pattern, index) => {
      // Plain spaces between letters keep the text content readable
      // ("· · ·   − − −"); the flex gap provides the visual wide gap.
      if (index > 0) morseEl.appendChild(document.createTextNode("   "));
      const letterEl = document.createElement("span");
      letterEl.className = "challenge-morse-letter";
      letterEl.textContent = [...pattern].map((symbol) => SYMBOLS[symbol] ?? symbol).join(" ");
      morseEl.appendChild(letterEl);
    });
  }

  function renderChallenge(): void {
    const challenge = CHALLENGES[run.index];
    if (!challenge) return;
    const isDecode = challenge.type === "decode";

    typeEl.textContent = TYPE_LABELS[challenge.type];

    wordEl.hidden = isDecode;
    wordEl.textContent = isDecode ? "" : challenge.word;

    morseEl.hidden = !isDecode;
    if (isDecode) renderMorsePrompt(challenge.word);
    else morseEl.textContent = "";

    playEl.hidden = !isDecode || run.awaitingNext;
    inputEl.hidden = !isDecode;
    inputEl.readOnly = run.awaitingNext;
    submitEl.hidden = run.awaitingNext;
    skipEl.hidden = run.awaitingNext;
    nextEl.hidden = !run.awaitingNext;

    if (run.awaitingNext) {
      const last = run.results[run.results.length - 1];
      setFeedback(`Correct! +${last ? last.points : 0}`, "ok");
      focusPending = false;
    } else {
      setFeedback(feedbackText, feedbackKind);
      if (isDecode && focusPending) {
        focusPending = false;
        inputEl.focus({ preventScroll: true });
      }
    }
    if (!isDecode) focusPending = false;
  }

  function renderResults(): void {
    if (!results) return;
    resultsEl.textContent = "";

    const title = document.createElement("div");
    title.className = "results-title";
    title.textContent = `Run complete: ${run.score} / ${MAX_SCORE}`;

    const bestEl = document.createElement("div");
    bestEl.className = "results-best";
    bestEl.append(document.createTextNode(`Best: ${results.best}`));
    if (results.newBest) {
      const badge = document.createElement("span");
      badge.className = "new-best";
      badge.textContent = "New best!";
      bestEl.append(" ", badge);
    }

    const list = document.createElement("ul");
    list.className = "results-list";
    CHALLENGES.forEach((challenge, index) => {
      const result = run.results[index];
      const item = document.createElement("li");

      const main = document.createElement("span");
      main.className = "result-main";
      const word = document.createElement("span");
      word.className = "result-word";
      word.textContent = challenge.word;
      const type = document.createElement("span");
      type.className = "result-type";
      type.textContent = TYPE_LABELS[challenge.type];
      main.append(word, " ", type);

      const points = document.createElement("span");
      const wasSkipped = result?.skipped === true;
      points.className = wasSkipped ? "result-points skipped" : "result-points";
      points.textContent = wasSkipped ? "skipped" : `+${result?.points ?? 0}`;

      item.append(main, points);
      list.appendChild(item);
    });

    const again = document.createElement("button");
    again.type = "button";
    again.className = "btn-accent results-again";
    again.textContent = "Play again";
    again.addEventListener("click", () => playAgain());

    resultsEl.append(title, bestEl, list, again);
  }

  function render(): void {
    uiEl.classList.toggle("challenges", active);
    uiEl.classList.toggle("showing-results", active && results !== null);
    panelEl.hidden = !active;
    if (!active) return;

    const showingResults = results !== null;
    headEl.hidden = showingResults;
    bodyEl.hidden = showingResults;
    resultsEl.hidden = !showingResults;

    if (showingResults) {
      renderResults();
    } else {
      updateRestartLabel();
      const best = loadBest();
      progressEl.textContent =
        `Challenge ${run.index + 1} / ${CHALLENGES.length} · Score ${run.score} · Best ${best === null ? "—" : best}`;
      renderChallenge();
    }

    callbacks.onLayoutChange();
  }

  function beginChallengeView(): void {
    feedbackText = "";
    feedbackKind = "";
    inputEl.value = "";
    focusPending = true;
    render();
  }

  function completeRun(): void {
    disarmRestart();
    const previousBest = loadBest();
    let best: number;
    let newBest: boolean;
    if (previousBest === null || run.score > previousBest) {
      best = run.score;
      newBest = true;
      saveBest(best);
    } else {
      best = previousBest;
      newBest = false;
    }
    clearRun(); // completed runs are not resumable
    results = { best, newBest };
    focusPending = false;
    feedbackText = "";
    feedbackKind = "";
    render();
  }

  function playAgain(): void {
    if (!active) return;
    disarmRestart();
    callbacks.cancelPlayback();
    callbacks.decoder.clear();
    run = newRun();
    results = null;
    saveRun(run);
    beginChallengeView();
  }

  function handleNext(): void {
    if (!active || results !== null || !run.awaitingNext) return;
    disarmRestart();
    // Don't let a decode word's playback bleed into the next challenge.
    callbacks.cancelPlayback();
    const advanced = next(run);
    if (isComplete(advanced)) {
      run = advanced;
      completeRun();
      return;
    }
    run = advanced;
    saveRun(run);
    callbacks.decoder.clear();
    beginChallengeView();
  }

  function handleSkip(): void {
    if (!active || results !== null || run.awaitingNext) return;
    disarmRestart();
    callbacks.cancelPlayback();
    const skipped = skip(run);
    if (isComplete(skipped)) {
      run = skipped;
      completeRun();
      return;
    }
    run = skipped;
    saveRun(run);
    callbacks.decoder.clear();
    beginChallengeView();
  }

  function handleEncodeSubmit(challenge: Challenge): void {
    // A not-yet-committed last letter counts as part of the answer.
    callbacks.decoder.commitPending();
    const rawAnswer = callbacks.decoder.text;
    const answer = normalize(rawAnswer);
    const outcome = submit(run, rawAnswer);
    run = outcome.state;

    if (outcome.correct) {
      saveRun(run);
      render();
      return;
    }

    // Wrong: clear so the player re-keys the word from scratch.
    callbacks.decoder.clear();
    feedbackText = `Not quite — you keyed: ${answer.length > 0 ? answer : "(nothing)"}`;
    feedbackKind = "bad";
    saveRun(run);
    render();
  }

  function handleDecodeSubmit(challenge: Challenge): void {
    const outcome = submit(run, inputEl.value);
    run = outcome.state;

    if (outcome.correct) {
      saveRun(run);
      render();
      return;
    }

    feedbackText = "Not quite — try again";
    feedbackKind = "bad";
    saveRun(run);
    render();
    // Keep the player typing: focus the input and select the wrong answer.
    inputEl.focus({ preventScroll: true });
    inputEl.select();
  }

  function handleSubmit(): void {
    if (!active || results !== null || run.awaitingNext) return;
    const challenge = CHALLENGES[run.index];
    if (!challenge) return;
    disarmRestart();
    if (challenge.type === "encode") handleEncodeSubmit(challenge);
    else handleDecodeSubmit(challenge);
  }

  function onRestartClick(): void {
    if (!active || results !== null) return;
    if (!restartArmed) {
      // First click arms; a second click within RESTART_ARM_MS confirms.
      restartArmed = true;
      updateRestartLabel();
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(() => {
        restartTimer = null;
        restartArmed = false;
        updateRestartLabel();
      }, RESTART_ARM_MS);
      return;
    }
    playAgain();
  }

  function onPlayClick(): void {
    if (!active || results !== null || run.awaitingNext) return;
    const challenge = CHALLENGES[run.index];
    if (!challenge || challenge.type !== "decode") return;
    disarmRestart();
    callbacks.playWord(challenge.word);
  }

  // --- Wiring ---
  restartEl.addEventListener("click", onRestartClick);
  playEl.addEventListener("click", onPlayClick);
  submitEl.addEventListener("click", handleSubmit);
  skipEl.addEventListener("click", handleSkip);
  nextEl.addEventListener("click", handleNext);

  inputEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (e.repeat) return;
    if (!active || results !== null) return;
    if (run.awaitingNext) handleNext();
    else handleSubmit();
  });

  function enter(): void {
    active = true;
    disarmRestart();
    results = null;
    const saved = loadRun();
    if (saved) {
      run = saved;
    } else {
      run = newRun();
      saveRun(run);
    }
    feedbackText = "";
    feedbackKind = "";
    inputEl.value = "";
    focusPending = !run.awaitingNext;
    render();
  }

  function exit(): void {
    active = false;
    disarmRestart();
    results = null;
    focusPending = false;
    feedbackText = "";
    feedbackKind = "";
    if (document.activeElement === inputEl) inputEl.blur();
    render();
  }

  return {
    enter,
    exit,
    isActive: () => active,
  };
}
