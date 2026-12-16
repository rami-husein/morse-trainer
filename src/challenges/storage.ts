/**
 * localStorage persistence for Challenges. Every access is wrapped in
 * try/catch so private mode, disabled storage, or a full quota never breaks
 * the app: persistence is simply skipped.
 */
import { deserialize, serialize, type RunState } from "./run";

export const RUN_STORAGE_KEY = "morse-trainer:challenge-run:v1";
export const BEST_STORAGE_KEY = "morse-trainer:challenge-best:v1";

function getStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** Load a valid saved in-progress run, or null if none/invalid/unavailable. */
export function loadRun(): RunState | null {
  try {
    const raw = getStorage()?.getItem(RUN_STORAGE_KEY);
    if (raw === null || raw === undefined) return null;
    return deserialize(raw);
  } catch {
    return null;
  }
}

export function saveRun(state: RunState): void {
  try {
    getStorage()?.setItem(RUN_STORAGE_KEY, serialize(state));
  } catch {
    // Storage unavailable or full: keep playing without persistence.
  }
}

/** Delete the in-progress run (used when a run completes). */
export function clearRun(): void {
  try {
    getStorage()?.removeItem(RUN_STORAGE_KEY);
  } catch {
    // Ignore: nothing to clean up if storage is unavailable.
  }
}

/** Load the saved best score, or null if none/invalid/unavailable. */
export function loadBest(): number | null {
  try {
    const raw = getStorage()?.getItem(BEST_STORAGE_KEY);
    if (raw === null || raw === undefined) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  } catch {
    return null;
  }
}

export function saveBest(best: number): void {
  try {
    getStorage()?.setItem(BEST_STORAGE_KEY, String(best));
  } catch {
    // Storage unavailable or full: best simply is not persisted.
  }
}
