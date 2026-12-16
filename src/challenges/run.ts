/**
 * Pure challenge-run logic: no DOM and no storage access. A run is a plain
 * immutable state value; every transition returns a new state.
 */
import { CHALLENGES, type Challenge } from "./data";

export interface ChallengeResult {
  id: string;
  points: number;
  skipped: boolean;
}

export interface RunState {
  version: 1;
  /** 0-based index of the current challenge; equals CHALLENGES.length when complete. */
  index: number;
  /** Wrong attempts on the current challenge so far. */
  attempts: number;
  score: number;
  /** Results for finished challenges, in challenge order. */
  results: ChallengeResult[];
  /** True after a correct answer (or while sitting on the results screen), until next(). */
  awaitingNext: boolean;
}

export interface SubmitOutcome {
  state: RunState;
  correct: boolean;
  earned: number;
}

export const RUN_VERSION = 1 as const;
export const MAX_SCORE = CHALLENGES.reduce((sum, challenge) => sum + challenge.points, 0);

export function newRun(): RunState {
  return { version: RUN_VERSION, index: 0, attempts: 0, score: 0, results: [], awaitingNext: false };
}

/** Answers are compared with ALL whitespace removed and uppercased. */
export function normalize(answer: string): string {
  return answer.replace(/\s+/g, "").toUpperCase();
}

/**
 * Points for a correct answer on a given 1-based attempt:
 * attempt 1 → full points, attempt 2 → floor(points / 2), attempt 3+ → 0.
 */
export function pointsFor(points: number, attempt: number): number {
  if (attempt <= 1) return points;
  if (attempt === 2) return Math.floor(points / 2);
  return 0;
}

export function isComplete(state: RunState): boolean {
  return state.index >= CHALLENGES.length && state.results.length === CHALLENGES.length;
}

export function currentChallenge(state: RunState): Challenge | undefined {
  return CHALLENGES[state.index];
}

/**
 * Submit an answer for the current challenge.
 * - Wrong: increments attempts, no points, no result recorded.
 * - Correct: records the result with points for the attempt number and sets
 *   awaitingNext (the caller still has to call next() to advance).
 * - Submitting while awaitingNext or after completion is a no-op.
 */
export function submit(state: RunState, answer: string): SubmitOutcome {
  const challenge = CHALLENGES[state.index];
  if (!challenge || state.awaitingNext || isComplete(state)) {
    return { state, correct: false, earned: 0 };
  }

  if (normalize(answer) !== normalize(challenge.word)) {
    return { state: { ...state, attempts: state.attempts + 1 }, correct: false, earned: 0 };
  }

  const earned = pointsFor(challenge.points, state.attempts + 1);
  return {
    state: {
      ...state,
      score: state.score + earned,
      results: [...state.results, { id: challenge.id, points: earned, skipped: false }],
      awaitingNext: true,
    },
    correct: true,
    earned,
  };
}

/**
 * Skip the current challenge: 0 points and advance immediately (no Next step).
 * Skipping the last challenge completes the run.
 */
export function skip(state: RunState): RunState {
  const challenge = CHALLENGES[state.index];
  if (!challenge || state.awaitingNext || isComplete(state)) return state;

  return {
    ...state,
    index: state.index + 1,
    attempts: 0,
    results: [...state.results, { id: challenge.id, points: 0, skipped: true }],
    awaitingNext: false,
  };
}

/** Advance after a correct answer. No-op unless awaitingNext. */
export function next(state: RunState): RunState {
  if (!state.awaitingNext || isComplete(state)) return state;
  return { ...state, index: state.index + 1, attempts: 0, awaitingNext: false };
}

export function serialize(state: RunState): string {
  return JSON.stringify(state);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * Parse and validate a saved in-progress run. Returns null on anything that is
 * not a well-formed, internally consistent v1 in-progress state (garbage, old
 * version, index out of range, results length mismatch, score mismatch, ...).
 */
export function deserialize(raw: string | null | undefined): RunState | null {
  if (typeof raw !== "string" || raw.length === 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;

  const obj = parsed as Record<string, unknown>;
  if (obj["version"] !== RUN_VERSION) return null;

  const { index, attempts, score, results, awaitingNext } = obj;
  if (!isNonNegativeInt(index) || index >= CHALLENGES.length) return null;
  if (typeof awaitingNext !== "boolean") return null;
  if (!isNonNegativeInt(attempts)) return null;
  if (!isNonNegativeInt(score)) return null;
  if (!Array.isArray(results)) return null;

  // Without awaitingNext, results holds exactly the challenges before `index`.
  // With awaitingNext, the current challenge is recorded too.
  const expectedResults = index + (awaitingNext ? 1 : 0);
  if (results.length !== expectedResults) return null;

  const cleanResults: ChallengeResult[] = [];
  let sum = 0;
  for (let i = 0; i < results.length; i++) {
    const entry: unknown = results[i];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;

    const result = entry as Record<string, unknown>;
    const challenge = CHALLENGES[i];
    if (!challenge || result["id"] !== challenge.id) return null;

    const points = result["points"];
    const skipped = result["skipped"];
    if (typeof skipped !== "boolean" || !isNonNegativeInt(points)) return null;
    if (skipped) {
      if (points !== 0) return null;
    } else {
      // A correct answer can only have earned one of the scoring outcomes.
      const allowed = [challenge.points, Math.floor(challenge.points / 2), 0];
      if (!allowed.includes(points)) return null;
    }

    // The current challenge can only be awaiting Next when it was answered correctly.
    const isCurrentChallenge = awaitingNext && i === results.length - 1;
    if (isCurrentChallenge && skipped) return null;

    sum += points;
    cleanResults.push({ id: challenge.id, points, skipped });
  }

  if (score !== sum) return null;

  return { version: RUN_VERSION, index, attempts, score, results: cleanResults, awaitingNext };
}
