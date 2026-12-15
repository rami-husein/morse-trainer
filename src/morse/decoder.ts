import { DECODE } from "./table";

/**
 * Pure Morse decoder. No DOM, no three.js, no clock reads: every timestamp
 * is passed in by the caller (milliseconds, any monotonic origin).
 *
 * Two speeds (Farnsworth-style spacing):
 * - wpm sets the symbol speed: unit = 1200 / wpm ms. A press shorter than
 *   2 units is a dot, otherwise a dash.
 * - gapWpm sets the spacing speed: gapUnit = 1200 / min(gapWpm, wpm) ms.
 *   gapWpm never exceeds wpm, so the gaps are never shorter than symbol speed.
 *
 * Timing rules:
 * - Silence is measured from the most recent key release.
 * - 3 gapUnits of silence commits the current letter ('?' for unknown patterns).
 * - 7 gapUnits of silence after a commit appends one space (once per gap).
 * - Pressing the key again cancels any pending gap timing.
 */
export class MorseDecoder {
  private wpm: number;
  private gapWpm: number;
  private _buffer = "";
  private _text = "";
  private _isDown = false;
  private downAt = 0;
  /** Timestamp of the release that started the current silence, or null if none pending. */
  private releasedAt: number | null = null;
  /** True once the word-gap space for the current silence has been handled. */
  private gapHandled = false;

  constructor(wpm: number, gapWpm: number) {
    this.wpm = wpm;
    this.gapWpm = gapWpm;
  }

  /** One symbol unit in milliseconds at the current WPM. */
  get unit(): number {
    return 1200 / this.wpm;
  }

  /** One gap unit in milliseconds; gapWpm is clamped to at most wpm. */
  get gapUnit(): number {
    return 1200 / Math.min(this.gapWpm, this.wpm);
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

  setGapWpm(gapWpm: number): void {
    this.gapWpm = gapWpm;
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
    const gapUnit = this.gapUnit;

    if (this._buffer.length > 0 && silence >= 3 * gapUnit) {
      this._text += DECODE[this._buffer] ?? "?";
      this._buffer = "";
    }

    if (!this.gapHandled && this._buffer.length === 0 && silence >= 7 * gapUnit) {
      this.gapHandled = true;
      if (this._text.length > 0 && !this._text.endsWith(" ")) {
        this._text += " ";
      }
    }
  }

  /**
   * Commit the current letter buffer immediately, as if the letter gap had
   * elapsed: appends DECODE[buffer] ?? '?' and clears the buffer. The release
   * timestamp is left in place so the normal word-space rule can still fire
   * once after 7 gapUnits of silence; clearing the buffer prevents a second
   * commit. An empty buffer is a no-op.
   */
  commitPending(): void {
    if (this._buffer.length === 0) return;
    this._text += DECODE[this._buffer] ?? "?";
    this._buffer = "";
  }

  /**
   * Abort pending keying without producing any output: release the key,
   * discard the letter buffer, and clear all pending gap timing. Text is
   * untouched.
   */
  cancelPending(): void {
    this._isDown = false;
    this._buffer = "";
    this.releasedAt = null;
    this.gapHandled = false;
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
