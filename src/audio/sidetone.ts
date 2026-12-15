/**
 * Web Audio CW sidetone: one persistent 600 Hz sine oscillator -> gain -> out.
 * The AudioContext is created lazily on the first start() (a user gesture) and
 * the tone is keyed by ramping the gain to avoid clicks.
 */
export class Sidetone {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private _muted = false;

  private static readonly FREQUENCY = 600;
  private static readonly LEVEL = 0.2;
  private static readonly RAMP_SECONDS = 0.005;

  get muted(): boolean {
    return this._muted;
  }

  private ensure(): { ctx: AudioContext; gain: GainNode } {
    if (!this.ctx || !this.gain) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error("Web Audio API is not available");

      const ctx = new Ctor();
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = Sidetone.FREQUENCY;

      const gain = ctx.createGain();
      gain.gain.value = 0;

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();

      this.ctx = ctx;
      this.gain = gain;
    }
    return { ctx: this.ctx, gain: this.gain };
  }

  start(): void {
    if (this._muted) return;
    const { ctx, gain } = this.ensure();
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(Sidetone.LEVEL, now + Sidetone.RAMP_SECONDS);
  }

  stop(): void {
    if (!this.ctx || !this.gain) return;
    const now = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(this.gain.gain.value, now);
    this.gain.gain.linearRampToValueAtTime(0, now + Sidetone.RAMP_SECONDS);
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    if (muted) this.stop();
  }
}
