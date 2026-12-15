import { describe, expect, it } from "vitest";
import { MorseDecoder } from "./decoder";
import { DECODE, MORSE } from "./table";

// Existing timing tests use gapWpm equal to wpm: at 15 WPM both units are 80 ms.
// Letter gap = 3 units = 240 ms, word gap = 7 units = 560 ms.
// Tests for a separate (slower) gapWpm live in their own describe block below.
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
    const dec = new MorseDecoder(15, 15);
    press(dec, 0, 60);
    expect(dec.buffer).toBe(".");
    press(dec, 1000, 250);
    expect(dec.buffer).toBe(".-");
  });

  it("treats exactly 2 units (160 ms) as a dash, and 159 ms as a dot", () => {
    const dec = new MorseDecoder(15, 15);
    press(dec, 0, 160);
    expect(dec.buffer).toBe("-");

    const dec2 = new MorseDecoder(15, 15);
    press(dec2, 0, 159);
    expect(dec2.buffer).toBe(".");
  });

  it("commits 'A' for '.-' after 3 units of silence", () => {
    const dec = new MorseDecoder(15, 15);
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
    const dec = new MorseDecoder(15, 15);
    press(dec, 0, 40);
    const released = press(dec, 200, 200);

    dec.tick(released + 2.9 * UNIT);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe(".-");
  });

  it("commits the letter and appends the word space when a single tick skips both thresholds", () => {
    const dec = new MorseDecoder(15, 15);
    const released = press(dec, 0, 40);
    dec.tick(released + 20 * UNIT);
    expect(dec.text).toBe("E ");
    expect(dec.buffer).toBe("");
  });

  it("adds one space after a 7-unit word gap, and only once", () => {
    const dec = new MorseDecoder(15, 15);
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
    const dec = new MorseDecoder(15, 15);
    dec.tick(0);
    dec.tick(10 * UNIT);
    expect(dec.text).toBe("");
  });

  it("decodes 'SOS' across word gaps into 'SOS' and keeps the trailing space single", () => {
    const dec = new MorseDecoder(15, 15);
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
    const dec = new MorseDecoder(15, 15);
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
    const dec = new MorseDecoder(15, 15);
    dec.keyDown(0);
    dec.tick(10 * UNIT);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe("");
    dec.keyUp(40);
    expect(dec.buffer).toBe(".");
  });

  it("ignores keyUp when not down and keyDown while already down", () => {
    const dec = new MorseDecoder(15, 15);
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
    const dec = new MorseDecoder(15, 15);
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
    const dec = new MorseDecoder(15, 15);
    keyPattern(dec, 0, MORSE["?"] ?? "");
    dec.tick(5000);
    expect(dec.text).toBe("? ");

    const dec2 = new MorseDecoder(15, 15);
    keyPattern(dec2, 0, MORSE["5"] ?? "");
    dec2.tick(10000);
    expect(dec2.text).toBe("5 ");
  });

  it("backspace clears the buffer first, then removes the last character of text", () => {
    const dec = new MorseDecoder(15, 15);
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
    const dec = new MorseDecoder(15, 15);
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
    const dec = new MorseDecoder(15, 15);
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

describe("MorseDecoder with a separate gap speed (Farnsworth spacing)", () => {
  it("decodes three 260 ms presses with 500 ms silences as 'O' (not 'TTT') at wpm 15, gapWpm 5", () => {
    const dec = new MorseDecoder(15, 5);
    expect(dec.unit).toBe(80); // symbol speed stays at 15 WPM
    expect(dec.gapUnit).toBe(240); // gap speed is 5 WPM

    let t = 0;
    let lastRelease = 0;
    for (let i = 0; i < 3; i++) {
      lastRelease = press(dec, t, 260); // 260 ms >= 2 * 80 ms -> dash
      // 500 ms of silence (well past the old 240 ms letter gap): must not commit.
      dec.tick(lastRelease + 500);
      expect(dec.text).toBe("");
      expect(dec.buffer).toBe("-".repeat(i + 1));
      t = lastRelease + 500;
    }
    // Letter gap at gapWpm 5 is 3 * 240 = 720 ms after the last release.
    dec.tick(lastRelease + 719);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe("---");

    dec.tick(lastRelease + 720);
    expect(dec.text).toBe("O");
    expect(dec.buffer).toBe("");
  });

  it("does not commit at 719 ms of silence and does commit at 720 ms at wpm 15, gapWpm 5", () => {
    const dec = new MorseDecoder(15, 5);
    const released = press(dec, 0, 260); // dash

    dec.tick(released + 719);
    expect(dec.buffer).toBe("-");
    expect(dec.text).toBe("");

    dec.tick(released + 720);
    expect(dec.buffer).toBe("");
    expect(dec.text).toBe("T");
  });

  it("adds the word space at 7 gapUnits (1680 ms at gapWpm 5), not at 1679 ms", () => {
    const dec = new MorseDecoder(15, 5);
    const released = press(dec, 0, 40); // dot: 40 ms < 2 * 80 ms

    // Letter commit at 3 gapUnits = 720 ms.
    dec.tick(released + 719);
    expect(dec.text).toBe("");
    dec.tick(released + 720);
    expect(dec.text).toBe("E");

    // Word space at 7 gapUnits = 1680 ms.
    dec.tick(released + 1679);
    expect(dec.text).toBe("E");
    dec.tick(released + 1680);
    expect(dec.text).toBe("E ");
    dec.tick(released + 5000);
    expect(dec.text).toBe("E ");
  });

  it("clamps gapWpm to wpm: new MorseDecoder(10, 20) uses gapWpm 10 and commits at 360 ms", () => {
    const dec = new MorseDecoder(10, 20);
    expect(dec.unit).toBe(120);
    expect(dec.gapUnit).toBe(120); // effective gap WPM = min(20, 10) = 10

    const released = press(dec, 0, 100); // 100 ms < 2 * 120 ms -> dot
    expect(dec.buffer).toBe(".");

    dec.tick(released + 359);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe(".");

    dec.tick(released + 360);
    expect(dec.text).toBe("E");
    expect(dec.buffer).toBe("");

    // Word gap at the clamped gapWpm 10: 7 * 120 = 840 ms.
    dec.tick(released + 839);
    expect(dec.text).toBe("E");
    dec.tick(released + 840);
    expect(dec.text).toBe("E ");
  });

  it("setGapWpm changes the gap thresholds immediately (and stays clamped above wpm)", () => {
    const dec = new MorseDecoder(15, 15);
    const r1 = press(dec, 0, 40); // dot, 15 WPM symbol speed

    dec.setGapWpm(5); // gapUnit becomes 240: letter gap 720, word gap 1680
    expect(dec.gapUnit).toBe(240);
    dec.tick(r1 + 719);
    expect(dec.buffer).toBe(".");
    expect(dec.text).toBe("");
    dec.tick(r1 + 720);
    expect(dec.text).toBe("E");
    expect(dec.buffer).toBe("");
    dec.tick(r1 + 1679);
    expect(dec.text).toBe("E");
    dec.tick(r1 + 1680);
    expect(dec.text).toBe("E ");

    // Speed the gaps back up: thresholds shrink immediately.
    dec.setGapWpm(15);
    expect(dec.gapUnit).toBe(80);
    const r2 = press(dec, 3000, 40);
    dec.tick(r2 + 239);
    expect(dec.buffer).toBe(".");
    expect(dec.text).toBe("E ");
    dec.tick(r2 + 240);
    expect(dec.text).toBe("E E");
    expect(dec.buffer).toBe("");
    dec.tick(r2 + 560 - 1);
    expect(dec.text).toBe("E E");
    dec.tick(r2 + 560);
    expect(dec.text).toBe("E E ");

    // A gapWpm above the current wpm is clamped instead of shortening gaps below symbol speed.
    dec.setGapWpm(40);
    expect(dec.gapUnit).toBe(80);
    const r3 = press(dec, 5000, 40);
    dec.tick(r3 + 239);
    expect(dec.buffer).toBe(".");
    dec.tick(r3 + 240);
    expect(dec.text).toBe("E E E");
  });
});

describe("commitPending and cancelPending", () => {
  it("commitPending commits once and the word space still follows after 7 gap units", () => {
    const dec = new MorseDecoder(15, 5);
    const released = press(dec, 0, 40); // dot

    // Well before the normal 720 ms letter gap.
    dec.tick(released + 100);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe(".");

    dec.commitPending();
    expect(dec.text).toBe("E");
    expect(dec.buffer).toBe("");

    // Calling it again must not commit a second time.
    dec.commitPending();
    expect(dec.text).toBe("E");
    expect(dec.buffer).toBe("");

    // No normal gap commit happens (buffer is empty); silence is unchanged.
    dec.tick(released + 719);
    expect(dec.text).toBe("E");
    dec.tick(released + 720);
    expect(dec.text).toBe("E");

    // Word space still appears at 7 gap units (1680 ms) after the last release, once.
    dec.tick(released + 1679);
    expect(dec.text).toBe("E");
    dec.tick(released + 1680);
    expect(dec.text).toBe("E ");
    dec.tick(released + 3000);
    dec.tick(released + 9000);
    expect(dec.text).toBe("E ");
  });

  it("commitPending decodes unknown patterns as '?' and works without a tick in between", () => {
    const dec = new MorseDecoder(15, 5);
    let last = 0;
    for (let i = 0; i < 7; i++) {
      last = press(dec, i * 120, 40);
    }
    expect(dec.buffer).toBe(".......");
    dec.commitPending();
    expect(dec.text).toBe("?");
    expect(dec.buffer).toBe("");
    // Word space still follows 7 gap units after the last release.
    dec.tick(last + 1680);
    expect(dec.text).toBe("? ");
  });

  it("commitPending on an empty buffer is a no-op", () => {
    const dec = new MorseDecoder(15, 5);
    dec.commitPending();
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe("");
    dec.tick(5000);
    expect(dec.text).toBe("");

    // After a normal commit, commitPending does nothing to existing text or the space rule.
    press(dec, 10000, 40);
    dec.tick(10000 + 40 + 720);
    expect(dec.text).toBe("E");
    dec.commitPending();
    expect(dec.text).toBe("E");
    dec.tick(10000 + 40 + 1680);
    expect(dec.text).toBe("E ");
    dec.commitPending();
    expect(dec.text).toBe("E ");
  });

  it("cancelPending mid-press discards the buffer, releases the key, and leaves text untouched", () => {
    const dec = new MorseDecoder(15, 5);
    press(dec, 0, 40);
    dec.tick(40 + 720);
    expect(dec.text).toBe("E");

    // A partial symbol, then hold the key down.
    press(dec, 1000, 40); // "."
    dec.keyDown(1200);
    expect(dec.isDown).toBe(true);
    expect(dec.buffer).toBe(".");

    dec.cancelPending();
    expect(dec.isDown).toBe(false);
    expect(dec.buffer).toBe("");
    expect(dec.text).toBe("E");

    // No stale release/gap timing: nothing commits or adds a space later.
    dec.tick(2000);
    dec.tick(5000);
    dec.tick(20000);
    expect(dec.text).toBe("E");
    expect(dec.buffer).toBe("");

    // The next keyDown/keyUp works normally.
    press(dec, 30000, 200); // dash
    expect(dec.buffer).toBe("-");
    dec.tick(30000 + 200 + 720);
    expect(dec.text).toBe("ET");
    expect(dec.buffer).toBe("");
  });

  it("cancelPending before any commit produces nothing at all", () => {
    const dec = new MorseDecoder(15, 5);
    dec.keyDown(0);
    dec.keyUp(40);
    expect(dec.buffer).toBe(".");

    dec.cancelPending();
    expect(dec.isDown).toBe(false);
    expect(dec.buffer).toBe("");
    expect(dec.text).toBe("");

    dec.tick(10000);
    expect(dec.text).toBe("");
    expect(dec.buffer).toBe("");
  });
});
