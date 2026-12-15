import { DECODE } from "./table";

/**
 * Pure Morse decoder. No DOM, no three.js, no clock reads: every timestamp
 * is passed in by the caller (milliseconds, any monotonic origin).
 *
 * Timing rules (WPM = words per minute, one unit = 1200 / WPM ms):
 * - A press shorter than 2 units is a dot, otherwise a dash.
 * - Silence is measured from the most recent key release.
 * - 3 units of silence commits the current letter ('?' for unknown patterns).
 * - 7 units of silence after a commit appends one space.
 */
export class MorseDecoder {
  private wpm: number;
  private _buffer = "";
  private _text = "";
  private _isDown = false;
  private downAt = 0;
  /** Timestamp of the release that started the current silence, or null if none pending. */
  private releasedAt: number | null = null;
  /** True once the word-gap space for the current silence has been handled. */
  private gapHandled = false;

  constructor(wpm: number) {
    this.wpm = wpm;
  }

  /** One unit in milliseconds at the current WPM. */
  get unit(): number {
    return 1200 / this.wpm;
  }

  get buffer(): string {
    return this._buffer;
  }

  get text(): string {
    return this._text;
  }

  get isDown(): boolean {
    return this._isDown;
  }

  setWpm(wpm: number): void {
    this.wpm = wpm;
  }

  keyDown(t: number): void {
    if (this._isDown) return;
    this._isDown = true;
    this.downAt = t;
    // A new press cancels any pending letter/word gap timing.
    this.releasedAt = null;
    this.gapHandled = false;
  }

  keyUp(t: number): void {
    if (!this._isDown) return;
    this._isDown = false;
    const duration = t - this.downAt;
    this._buffer += duration < 2 * this.unit ? "." : "-";
    this.releasedAt = t;
    this.gapHandled = false;
  }

  tick(t: number): void {
    if (this._isDown || this.releasedAt === null) return;
    const silence = t - this.releasedAt;
    const unit = this.unit;

    if (this._buffer.length > 0 && silence >= 3 * unit) {
      this._text += DECODE[this._buffer] ?? "?";
      this._buffer = "";
    }

    if (!this.gapHandled && this._buffer.length === 0 && silence >= 7 * unit) {
      this.gapHandled = true;
      if (this._text.length > 0 && !this._text.endsWith(" ")) {
        this._text += " ";
      }
    }
  }

  backspace(): void {
    if (this._buffer.length > 0) {
      this._buffer = "";
      return;
    }
    this._text = this._text.slice(0, -1);
  }

  clear(): void {
    this._buffer = "";
    this._text = "";
    this.releasedAt = null;
    this.gapHandled = false;
  }
}
