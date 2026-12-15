import { describe, expect, it } from "vitest";
import { MorseDecoder } from "./decoder";
import { DECODE, MORSE } from "./table";

// At 15 WPM: unit = 1200 / 15 = 80 ms.
// Letter gap = 3 units = 240 ms, word gap = 7 units = 560 ms.
const UNIT = 80;

/** Press the key for `duration` ms starting at `start`, returning the release time. */
function press(dec: MorseDecoder, start: number, duration: number): number {
  dec.keyDown(start);
  const release = start + duration;
  dec.keyUp(release);
  return release;
}

/**
 * Key a pattern as dot (0.5 unit) and dash (3 unit) presses separated by
 * 2.5 units of silence (below the 3-unit letter gap). Returns the release
 * time of the last symbol.
 */
function keyPattern(dec: MorseDecoder, start: number, pattern: string): number {
  let t = start;
  let released = start;
  for (const symbol of pattern) {
    const duration = symbol === "." ? 0.5 * UNIT : 3 * UNIT;
    released = press(dec, t, duration);
    t += duration + 2.5 * UNIT;
  }
  return released;
}

describe("Morse table", () => {
  it("has the standard ITU codes and a consistent reverse map", () => {
    expect(MORSE.A).toBe(".-");
    expect(MORSE.E).toBe(".");
    expect(MORSE.T).toBe("-");
    expect(MORSE["0"]).toBe("-----");
    expect(MORSE["."]).toBe(".-.-.-");
    expect(MORSE["="]).toBe("-...-");
    expect(Object.keys(MORSE)).toHaveLength(26 + 10 + 5);
    for (const [char, pattern] of Object.entries(MORSE)) {
      expect(DECODE[pattern]).toBe(char);
    }
    expect(Object.keys(DECODE)).toHaveLength(Object.keys(MORSE).length);
  });
});

describe("MorseDecoder at 15 WPM (unit 80 ms)", () => {
  it("classifies a short press (60 ms) as a dot and a long press (250 ms) as a dash", () => {
    const dec = new MorseDecoder(15);
    press(dec, 0, 60);
    expect(dec.buffer).toBe(".");
    press(dec, 1000, 250);
    expect(dec.buffer).toBe(".-");
  });

  it("treats exactly 2 units (160 ms) as a dash, and 159 ms as a dot", () => {
    const dec = new MorseDecoder(15);
    press(dec, 0, 160);
    expect(dec.buffer).toBe("-");

    const dec2 = new MorseDecoder(15);
    press(dec2, 0, 159);
    expect(dec2.buffer).toBe(".");
  });

  it("commits 'A' for '.-' after 3 units of silence", () => {
    const dec = new MorseDecoder(15);
    press(dec, 0, 40);
    const released = press(dec, 200, 200);
    expect(dec.buffer).toBe(".-");

    dec.tick(released + 3 * UNIT - 1);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe(".-");

    dec.tick(released + 3 * UNIT);
    expect(dec.text).toBe("A");
    expect(dec.buffer).toBe("");
  });

  it("does not commit at 2.9 units of silence", () => {
    const dec = new MorseDecoder(15);
    press(dec, 0, 40);
    const released = press(dec, 200, 200);

    dec.tick(released + 2.9 * UNIT);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe(".-");
  });

  it("commits the letter and appends the word space when a single tick skips both thresholds", () => {
    const dec = new MorseDecoder(15);
    const released = press(dec, 0, 40);
    dec.tick(released + 20 * UNIT);
    expect(dec.text).toBe("E ");
    expect(dec.buffer).toBe("");
  });

  it("adds one space after a 7-unit word gap, and only once", () => {
    const dec = new MorseDecoder(15);
    const releasedE = press(dec, 0, 40);
    dec.tick(releasedE + 3 * UNIT);
    expect(dec.text).toBe("E");

    dec.tick(releasedE + 7 * UNIT - 1);
    expect(dec.text).toBe("E");

    dec.tick(releasedE + 7 * UNIT);
    expect(dec.text).toBe("E ");

    for (let t = releasedE + 7 * UNIT + 10; t < releasedE + 40 * UNIT; t += 40) {
      dec.tick(t);
    }
    expect(dec.text).toBe("E ");

    // Now key T (a dash).
    dec.keyDown(4000);
    dec.keyUp(4240);
    expect(dec.buffer).toBe("-");
    dec.tick(4240 + 3 * UNIT);
    expect(dec.text).toBe("E T");
    expect(dec.buffer).toBe("");
  });

  it("never adds a leading space when the text is empty", () => {
    const dec = new MorseDecoder(15);
    dec.tick(0);
    dec.tick(10 * UNIT);
    expect(dec.text).toBe("");
  });

  it("decodes 'SOS' across word gaps into 'SOS' and keeps the trailing space single", () => {
    const dec = new MorseDecoder(15);
    // S = ... at 0..; O = ---; S = ...
    let t = 0;
    let lastRelease = 0;
    for (const ch of "SOS") {
      lastRelease = keyPattern(dec, t, MORSE[ch] ?? "");
      dec.tick(lastRelease + 3 * UNIT); // letter commit
      t = lastRelease + 4 * UNIT; // next letter inside the same word (< 7 units)
    }
    dec.tick(lastRelease + 7 * UNIT - 1);
    expect(dec.text).toBe("SOS");
    dec.tick(lastRelease + 7 * UNIT);
    expect(dec.text).toBe("SOS ");
    dec.tick(lastRelease + 20 * UNIT);
    expect(dec.text).toBe("SOS ");
  });

  it("cancels pending gap timing when the key is pressed again before the letter commits", () => {
    const dec = new MorseDecoder(15);
    const released = press(dec, 0, 40); // E
    dec.tick(released + 2 * UNIT); // 2 units and 1 tick: not yet committed
    expect(dec.buffer).toBe(".");

    // Press again inside the would-be gap window: buffer continues.
    dec.keyDown(released + 2 * UNIT + 1);
    dec.keyUp(released + 2 * UNIT + 41); // +40 ms dot
    expect(dec.buffer).toBe("..");
    const released2 = released + 2 * UNIT + 41;
    // Ticking past the old release's 3-unit mark must not commit using the
    // stale release time, and the new release's 3-unit mark is not reached yet.
    dec.tick(released + 3 * UNIT + 1);
    dec.tick(released2 + 3 * UNIT - 1);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe("..");

    dec.tick(released2 + 3 * UNIT);
    expect(dec.text).toBe("I");
    expect(dec.buffer).toBe("");
  });

  it("does not commit or add spaces while the key is held", () => {
    const dec = new MorseDecoder(15);
    dec.keyDown(0);
    dec.tick(10 * UNIT);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe("");
    dec.keyUp(40);
    expect(dec.buffer).toBe(".");
  });

  it("ignores keyUp when not down and keyDown while already down", () => {
    const dec = new MorseDecoder(15);
    dec.keyUp(100);
    expect(dec.buffer).toBe("");

    dec.keyDown(0);
    dec.keyDown(100); // ignored: must not reset the press start
    expect(dec.isDown).toBe(true);
    dec.keyUp(160);
    expect(dec.isDown).toBe(false);
    expect(dec.buffer).toBe("-"); // 160 ms from the first keyDown = 2 units
  });

  it("marks an unknown pattern (7 dots) as '?'", () => {
    const dec = new MorseDecoder(15);
    let last = 0;
    for (let i = 0; i < 7; i++) {
      const start = i * 120;
      last = press(dec, start, 40);
    }
    expect(dec.buffer).toBe(".......");
    dec.tick(last + 3 * UNIT);
    expect(dec.text).toBe("?");
    expect(dec.buffer).toBe("");
  });

  it("decodes punctuation and digits from the table", () => {
    const dec = new MorseDecoder(15);
    keyPattern(dec, 0, MORSE["?"] ?? "");
    dec.tick(5000);
    expect(dec.text).toBe("? ");

    const dec2 = new MorseDecoder(15);
    keyPattern(dec2, 0, MORSE["5"] ?? "");
    dec2.tick(10000);
    expect(dec2.text).toBe("5 ");
  });

  it("backspace clears the buffer first, then removes the last character of text", () => {
    const dec = new MorseDecoder(15);
    press(dec, 0, 40); // E
    dec.keyUp(40);
    dec.tick(300);
    expect(dec.text).toBe("E");

    press(dec, 400, 40); // dot in buffer
    press(dec, 600, 200); // dash in buffer
    expect(dec.buffer).toBe(".-");
    expect(dec.text).toBe("E");

    dec.backspace();
    expect(dec.buffer).toBe("");
    expect(dec.text).toBe("E");

    dec.backspace();
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe("");

    dec.backspace(); // empty: stays empty
    expect(dec.text).toBe("");
  });

  it("clear() resets buffer, text, and pending gap state", () => {
    const dec = new MorseDecoder(15);
    const released = press(dec, 0, 40);
    dec.tick(released + 3 * UNIT);
    press(dec, 400, 40);
    expect(dec.text).toBe("E");
    expect(dec.buffer).toBe(".");

    dec.clear();
    expect(dec.buffer).toBe("");
    expect(dec.text).toBe("");
    expect(dec.isDown).toBe(false);

    // A stale release from before clear() must not commit or add a space.
    dec.tick(released + 20 * UNIT);
    expect(dec.text).toBe("");

    // Decoder still works normally afterwards.
    const released2 = press(dec, 5000, 200);
    dec.tick(released2 + 3 * UNIT);
    expect(dec.text).toBe("T");
  });

  it("setWpm changes thresholds: at 5 WPM (unit 240 ms) a 300 ms press is a dot", () => {
    const dec = new MorseDecoder(15);
    press(dec, 0, 300);
    expect(dec.buffer).toBe("-");

    dec.clear();
    dec.setWpm(5); // unit = 240 ms, 2 units = 480 ms
    const released = press(dec, 1000, 300);
    expect(dec.buffer).toBe(".");

    // Letter gap at 5 WPM is 720 ms.
    dec.tick(released + 719);
    expect(dec.text).toBe("");
    dec.tick(released + 720);
    expect(dec.text).toBe("E");

    // Word gap at 5 WPM is 1680 ms.
    dec.tick(released + 1680);
    expect(dec.text).toBe("E ");

    // A press of exactly 480 ms at 5 WPM is a dash.
    dec.keyDown(5000);
    dec.keyUp(5480);
    expect(dec.buffer).toBe("-");
  });
});
