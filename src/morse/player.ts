/**
 * Pure Morse keying playback. No DOM, no audio, no three.js, no clock reads:
 * every timestamp is passed in by the caller (milliseconds, same origin as
 * the decoder).
 *
 * Playback timing (ITU symbol timing at the current WPM unit):
 * - dot = key down 1 unit, dash = key down 3 units
 * - 1 unit of key-up silence between symbols of the same letter
 *
 * Events are delivered with their SCHEDULED timestamps (startTime + offset),
 * never the time of the tick that happens to fire them.
 */

import { MORSE } from "./table";

export interface PlayStep {
  symbolIndex: number;
  /** Index of the letter within a word schedule (absent from buildSchedule steps). */
  letterIndex?: number;
  downAt: number;
  upAt: number;
}

export interface KeyPlayerCallbacks {
  down(t: number, symbolIndex: number): void;
  up(t: number, symbolIndex: number): void;
  done(): void;
}

const DOT_UNITS = 1;
const DASH_UNITS = 3;
const SYMBOL_GAP_UNITS = 1;

/**
 * Build the key-down/key-up steps for a pattern at `unit` ms per unit.
 * Offsets are in ms from the start of playback. `symbolIndex` is the
 * character index in `pattern` (characters other than '.' and '-' are skipped).
 *
 * Example: buildSchedule("-", 80) → [{ symbolIndex: 0, downAt: 0, upAt: 240 }]
 *          buildSchedule("-." , 80) → [{ 0, 0, 240 }, { 1, 320, 400 }]
 */
export function buildSchedule(pattern: string, unit: number): PlayStep[] {
  const steps: PlayStep[] = [];
  let cursor = 0;

  for (let i = 0; i < pattern.length; i++) {
    const symbol = pattern[i];
    const lengthUnits = symbol === "." ? DOT_UNITS : symbol === "-" ? DASH_UNITS : 0;
    if (lengthUnits === 0) continue;

    const downAt = cursor;
    const upAt = cursor + lengthUnits * unit;
    steps.push({ symbolIndex: i, downAt, upAt });
    cursor = upAt + SYMBOL_GAP_UNITS * unit;
  }

  return steps;
}

/**
 * Build the key-down/key-up steps for a whole word (letters looked up in MORSE).
 * - Inside a letter: dot = down 1 unit, dash = down 3 units, 1 unit of silence
 *   between symbols (the same as buildSchedule).
 * - Between letters: 3 * gapUnit ms of silence (Farnsworth spacing, matching
 *   the decoder's letter gap).
 *
 * `symbolIndex` is the symbol's index within its own letter's pattern and
 * `letterIndex` is the letter's index in the word. Characters not in MORSE are
 * skipped (they do not consume a letter index).
 *
 * Example: buildWordSchedule("ET", 80, 240) →
 *   [{ symbolIndex: 0, letterIndex: 0, downAt: 0, upAt: 80 },
 *    { symbolIndex: 0, letterIndex: 1, downAt: 800, upAt: 1040 }]
 */
export function buildWordSchedule(word: string, unit: number, gapUnit: number): PlayStep[] {
  const steps: PlayStep[] = [];
  let cursor = 0;
  let letterIndex = -1;

  for (const raw of word.toUpperCase()) {
    const pattern = MORSE[raw];
    if (!pattern) continue;
    letterIndex++;

    // Letters after the first are separated from the previous letter by 3 gap units.
    if (steps.length > 0) cursor += 3 * gapUnit;

    const letterSteps = buildSchedule(pattern, unit);
    let lastUp = cursor;
    for (const step of letterSteps) {
      steps.push({
        symbolIndex: step.symbolIndex,
        letterIndex,
        downAt: cursor + step.downAt,
        upAt: cursor + step.upAt,
      });
      lastUp = cursor + step.upAt;
    }
    cursor = lastUp;
  }

  return steps;
}

interface ScheduledEvent {
  time: number;
  symbolIndex: number;
  kind: "down" | "up";
}

/**
 * Plays a Morse pattern as scheduled down/up callbacks. The caller is
 * responsible for decoder/audio/scene cleanup before calling play() or
 * cancel(); the player itself only manages its schedule and never calls back
 * when replaced or cancelled.
 */
export class KeyPlayer {
  private readonly callbacks: KeyPlayerCallbacks;
  private events: ScheduledEvent[] = [];
  private nextEvent = 0;
  private _active = false;
  private downSymbol: number | null = null;
  /** Bumped by play()/cancel() so a re-entrant callback cannot mix schedules. */
  private generation = 0;

  constructor(callbacks: KeyPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  /** True while a schedule still has events to fire (including awaiting done()). */
  get active(): boolean {
    return this._active;
  }

  /** True while a scheduled symbol is held down. */
  get isDown(): boolean {
    return this.downSymbol !== null;
  }

  /** `symbolIndex` of the symbol currently held down, or null. */
  get currentSymbol(): number | null {
    return this.downSymbol;
  }

  /** Schedule `pattern` starting at `startTime`; silently replaces any current schedule. */
  play(pattern: string, unit: number, startTime: number): void {
    this.playSchedule(buildSchedule(pattern, unit), startTime);
  }

  /**
   * Schedule arbitrary pre-built steps (e.g. from buildWordSchedule) starting
   * at `startTime`; silently replaces any current schedule without callbacks.
   */
  playSchedule(steps: PlayStep[], startTime: number): void {
    const events: ScheduledEvent[] = [];
    for (const step of steps) {
      events.push({ time: startTime + step.downAt, symbolIndex: step.symbolIndex, kind: "down" });
      events.push({ time: startTime + step.upAt, symbolIndex: step.symbolIndex, kind: "up" });
    }
    this.events = events;
    this.nextEvent = 0;
    this.downSymbol = null;
    this._active = events.length > 0;
    this.generation++;
  }

  /**
   * Fire every down/up event scheduled at or before `now`, in order, each
   * with its scheduled timestamp. After the last up, calls done() once.
   */
  tick(now: number): void {
    if (!this._active) return;
    const generation = this.generation;

    while (this.nextEvent < this.events.length) {
      const event = this.events[this.nextEvent]!;
      if (event.time > now) break;
      this.nextEvent++;

      if (event.kind === "down") {
        this.downSymbol = event.symbolIndex;
        this.callbacks.down(event.time, event.symbolIndex);
      } else {
        this.downSymbol = null;
        this.callbacks.up(event.time, event.symbolIndex);
      }

      // A callback replaced or cancelled the schedule: stop touching the new state.
      if (this.generation !== generation) return;
    }

    if (this.generation !== generation) return;
    // Still waiting on future events: the schedule is not finished yet.
    if (this.nextEvent < this.events.length) return;

    this._active = false;
    this.downSymbol = null;
    this.callbacks.done();
  }

  /** Stop silently: no further callbacks (not even done()) are fired. */
  cancel(): void {
    this.events = [];
    this.nextEvent = 0;
    this.downSymbol = null;
    this._active = false;
    this.generation++;
  }
}
