import { describe, expect, it } from "vitest";
import { MorseDecoder } from "./decoder";
import { buildSchedule, buildWordSchedule, KeyPlayer } from "./player";

// At unit 80 ms (15 WPM): dot = 80 ms, dash = 240 ms, symbol gap = 80 ms.
const UNIT = 80;

type LogEntry = ["down" | "up", number, number] | ["done"];

function makePlayer(): { player: KeyPlayer; log: LogEntry[] } {
  const log: LogEntry[] = [];
  const player = new KeyPlayer({
    down: (t, symbolIndex) => log.push(["down", t, symbolIndex]),
    up: (t, symbolIndex) => log.push(["up", t, symbolIndex]),
    done: () => log.push(["done"]),
  });
  return { player, log };
}

describe("buildSchedule", () => {
  it("builds a single dot (1 unit) at unit 80", () => {
    expect(buildSchedule(".", UNIT)).toEqual([{ symbolIndex: 0, downAt: 0, upAt: 80 }]);
  });

  it("builds a single dash (3 units) at unit 80", () => {
    expect(buildSchedule("-", UNIT)).toEqual([{ symbolIndex: 0, downAt: 0, upAt: 240 }]);
  });

  it("builds '.-' with a 1-unit gap between symbols", () => {
    expect(buildSchedule(".-", UNIT)).toEqual([
      { symbolIndex: 0, downAt: 0, upAt: 80 },
      { symbolIndex: 1, downAt: 160, upAt: 400 },
    ]);
  });

  it("builds '-.' as in the spec example", () => {
    expect(buildSchedule("-.", UNIT)).toEqual([
      { symbolIndex: 0, downAt: 0, upAt: 240 },
      { symbolIndex: 1, downAt: 320, upAt: 400 },
    ]);
  });

  it("builds '---' with 1-unit gaps", () => {
    expect(buildSchedule("---", UNIT)).toEqual([
      { symbolIndex: 0, downAt: 0, upAt: 240 },
      { symbolIndex: 1, downAt: 320, upAt: 560 },
      { symbolIndex: 2, downAt: 640, upAt: 880 },
    ]);
  });

  it("scales with the unit (e.g. 5 WPM → 240 ms per unit)", () => {
    expect(buildSchedule("-.", 240)).toEqual([
      { symbolIndex: 0, downAt: 0, upAt: 720 },
      { symbolIndex: 1, downAt: 960, upAt: 1200 },
    ]);
  });
});

describe("buildWordSchedule", () => {
  it("builds 'ET' at unit 80, gapUnit 240: E 0–80, T at 80 + 720 = 800–1040", () => {
    expect(buildWordSchedule("ET", 80, 240)).toEqual([
      { symbolIndex: 0, letterIndex: 0, downAt: 0, upAt: 80 },
      { symbolIndex: 0, letterIndex: 1, downAt: 800, upAt: 1040 },
    ]);
  });

  it("uses symbol unit gaps inside a letter and 3 * gapUnit between letters", () => {
    // "A" = ".-": dot 0–80, 1 unit gap (80), dash 160–400.
    expect(buildWordSchedule("A", 80, 240)).toEqual([
      { symbolIndex: 0, letterIndex: 0, downAt: 0, upAt: 80 },
      { symbolIndex: 1, letterIndex: 0, downAt: 160, upAt: 400 },
    ]);

    // "HI" = ".... ..": H 0–80, 160–240, 320–400, 480–560; gap 720 → I 1280–1360, 1440–1520.
    expect(buildWordSchedule("HI", 80, 240)).toEqual([
      { symbolIndex: 0, letterIndex: 0, downAt: 0, upAt: 80 },
      { symbolIndex: 1, letterIndex: 0, downAt: 160, upAt: 240 },
      { symbolIndex: 2, letterIndex: 0, downAt: 320, upAt: 400 },
      { symbolIndex: 3, letterIndex: 0, downAt: 480, upAt: 560 },
      { symbolIndex: 0, letterIndex: 1, downAt: 1280, upAt: 1360 },
      { symbolIndex: 1, letterIndex: 1, downAt: 1440, upAt: 1520 },
    ]);
  });

  it("matches a manual concatenation with symbol gaps at the symbol unit and letter gaps at 3 gapUnits", () => {
    // At WPM 40 (unit 30) and gapWpm 5 (gapUnit 240): C = "-.-." then A = ".-".
    // C: dash 0–90, dot 120–150, dash 180–270, dot 300–330; gap 720 → A starts at 1050:
    // dot 1050–1080, dash 1110–1200.
    expect(buildWordSchedule("CA", 30, 240)).toEqual([
      { symbolIndex: 0, letterIndex: 0, downAt: 0, upAt: 90 },
      { symbolIndex: 1, letterIndex: 0, downAt: 120, upAt: 150 },
      { symbolIndex: 2, letterIndex: 0, downAt: 180, upAt: 270 },
      { symbolIndex: 3, letterIndex: 0, downAt: 300, upAt: 330 },
      { symbolIndex: 0, letterIndex: 1, downAt: 1050, upAt: 1080 },
      { symbolIndex: 1, letterIndex: 1, downAt: 1110, upAt: 1200 },
    ]);
  });

  it("upper/lower case give the same schedule, unknown characters are skipped, empty word gives []", () => {
    expect(buildWordSchedule("et", 80, 240)).toEqual(buildWordSchedule("ET", 80, 240));
    expect(buildWordSchedule("E T", 80, 240)).toEqual(buildWordSchedule("ET", 80, 240));
    expect(buildWordSchedule("", 80, 240)).toEqual([]);
    expect(buildWordSchedule("E!", 80, 240)).toEqual(buildWordSchedule("E", 80, 240));
  });

  it("feeds KeyPlayer.playSchedule: events fire in order with scheduled timestamps, done once", () => {
    const { player, log } = makePlayer();
    player.playSchedule(buildWordSchedule("ET", 80, 240), 1000);

    player.tick(5000);
    expect(log).toEqual([
      ["down", 1000, 0],
      ["up", 1080, 0],
      ["down", 1800, 0], // T at 1000 + 800
      ["up", 2040, 0],
      ["done"],
    ]);
    expect(player.active).toBe(false);
    player.tick(6000);
    expect(log).toHaveLength(5);
  });

  it("playSchedule replaces an active schedule without callbacks and play() still works", () => {
    const { player, log } = makePlayer();
    player.playSchedule(buildWordSchedule("E", 80, 240), 0);
    player.tick(0);
    expect(log).toEqual([["down", 0, 0]]);

    player.play("-", 80, 500); // existing play API (pattern "-" = dash) still works and replaces
    expect(log).toEqual([["down", 0, 0]]);
    player.tick(740);
    expect(log).toEqual([
      ["down", 0, 0],
      ["down", 500, 0],
      ["up", 740, 0],
      ["done"],
    ]);
  });
});

describe("KeyPlayer", () => {
  it("fires down/up events in order and passes the SCHEDULED timestamps, not the tick time", () => {
    const { player, log } = makePlayer();
    player.play(".-", UNIT, 1000);

    expect(player.active).toBe(true);
    expect(player.isDown).toBe(false);
    expect(player.currentSymbol).toBeNull();

    // One late tick jumps over the dot and lands while the dash is held.
    player.tick(1250);
    expect(log).toEqual([
      ["down", 1000, 0], // scheduled start, not 1250
      ["up", 1080, 0],
      ["down", 1160, 1],
    ]);
    expect(player.active).toBe(true);
    expect(player.isDown).toBe(true);
    expect(player.currentSymbol).toBe(1);

    // A later tick (5000) must still report the scheduled up time (1400).
    player.tick(5000);
    expect(log).toEqual([
      ["down", 1000, 0],
      ["up", 1080, 0],
      ["down", 1160, 1],
      ["up", 1400, 1],
      ["done"],
    ]);
    expect(player.active).toBe(false);
    expect(player.isDown).toBe(false);
    expect(player.currentSymbol).toBeNull();

    // Nothing more fires afterwards.
    player.tick(9000);
    expect(log).toHaveLength(5);
  });

  it("fires each event only when its scheduled time is reached", () => {
    const { player, log } = makePlayer();
    player.play(".", UNIT, 500);

    player.tick(499);
    expect(log).toEqual([]);
    expect(player.active).toBe(true);

    player.tick(500); // down at exactly 500
    expect(log).toEqual([["down", 500, 0]]);
    expect(player.isDown).toBe(true);
    expect(player.currentSymbol).toBe(0);

    player.tick(579);
    expect(log).toEqual([["down", 500, 0]]);
    expect(player.isDown).toBe(true);

    player.tick(580); // up at exactly 580, then done
    expect(log).toEqual([
      ["down", 500, 0],
      ["up", 580, 0],
      ["done"],
    ]);
    expect(player.active).toBe(false);
    expect(player.isDown).toBe(false);
  });

  it("handles a big-jump tick: all events in order, then done() exactly once", () => {
    const { player, log } = makePlayer();
    player.play("---", UNIT, 0);

    player.tick(10000);
    expect(log).toEqual([
      ["down", 0, 0],
      ["up", 240, 0],
      ["down", 320, 1],
      ["up", 560, 1],
      ["down", 640, 2],
      ["up", 880, 2],
      ["done"],
    ]);
    expect(log.filter((e) => e[0] === "done")).toHaveLength(1);

    // Extra ticks never fire done() again.
    player.tick(10010);
    player.tick(20000);
    expect(log).toHaveLength(7);
    expect(log.filter((e) => e[0] === "done")).toHaveLength(1);
    expect(player.active).toBe(false);
  });

  it("tracks isDown and currentSymbol through the schedule", () => {
    const { player } = makePlayer();
    player.play("-.", UNIT, 0);

    player.tick(0);
    expect(player.isDown).toBe(true);
    expect(player.currentSymbol).toBe(0);

    player.tick(239);
    expect(player.isDown).toBe(true);
    expect(player.currentSymbol).toBe(0);

    player.tick(240); // first dash released, gap until 320
    expect(player.isDown).toBe(false);
    expect(player.currentSymbol).toBeNull();
    expect(player.active).toBe(true);

    player.tick(320);
    expect(player.isDown).toBe(true);
    expect(player.currentSymbol).toBe(1);

    player.tick(400);
    expect(player.isDown).toBe(false);
    expect(player.currentSymbol).toBeNull();
    expect(player.active).toBe(false);
  });

  it("cancel() stops silently: no up, no done, and the player can be reused", () => {
    const { player, log } = makePlayer();
    player.play("-", UNIT, 0);

    player.tick(0);
    expect(log).toEqual([["down", 0, 0]]);
    expect(player.isDown).toBe(true);

    player.cancel();
    expect(player.active).toBe(false);
    expect(player.isDown).toBe(false);
    expect(player.currentSymbol).toBeNull();

    player.tick(240);
    player.tick(1000);
    expect(log).toEqual([["down", 0, 0]]); // no up, no done

    // Reusable after cancel.
    player.play(".", UNIT, 2000);
    player.tick(2080);
    expect(log).toEqual([
      ["down", 0, 0],
      ["down", 2000, 0],
      ["up", 2080, 0],
      ["done"],
    ]);
  });

  it("play() while active replaces the schedule without callbacks for the old one", () => {
    const { player, log } = makePlayer();
    player.play("-", UNIT, 0);
    player.tick(0);
    expect(log).toEqual([["down", 0, 0]]);

    // Replace mid-press. The player itself fires nothing for the old schedule.
    player.play("..", UNIT, 500);
    expect(log).toEqual([["down", 0, 0]]);
    expect(player.active).toBe(true);
    expect(player.isDown).toBe(false);
    expect(player.currentSymbol).toBeNull();

    player.tick(660);
    expect(log).toEqual([
      ["down", 0, 0],
      ["down", 500, 0],
      ["up", 580, 0],
      ["down", 660, 1],
    ]);

    player.tick(740);
    expect(log).toEqual([
      ["down", 0, 0],
      ["down", 500, 0],
      ["up", 580, 0],
      ["down", 660, 1],
      ["up", 740, 1],
      ["done"],
    ]);

    // Old schedule's 240 ms timestamp never appears.
    expect(log.some((e) => e[0] !== "done" && e[1] === 240)).toBe(false);
  });

  it("done() fires exactly once per completed schedule across multiple plays", () => {
    const { player, log } = makePlayer();
    player.play(".", UNIT, 0);
    player.tick(1000);
    player.play(".", UNIT, 2000);
    player.tick(3000);
    player.tick(4000);
    expect(log.filter((e) => e[0] === "done")).toHaveLength(2);
  });

  it("does not fire done() if a callback cancels or replaces the schedule", () => {
    const log: LogEntry[] = [];
    let player: KeyPlayer;
    player = new KeyPlayer({
      down: (t, symbolIndex) => {
        log.push(["down", t, symbolIndex]);
        player.cancel();
      },
      up: (t, symbolIndex) => log.push(["up", t, symbolIndex]),
      done: () => log.push(["done"]),
    });
    player.play(".-", UNIT, 0);
    player.tick(1000);
    expect(log).toEqual([["down", 0, 0]]);
    expect(player.active).toBe(false);
  });
});

describe("KeyPlayer + MorseDecoder integration", () => {
  function wire(decoder: MorseDecoder): { player: KeyPlayer; doneCount: () => number } {
    let done = 0;
    const player = new KeyPlayer({
      down: (t) => decoder.keyDown(t),
      up: (t) => decoder.keyUp(t),
      done: () => {
        done++;
      },
    });
    return { player, doneCount: () => done };
  }

  it("playing '-.-.' at 15 WPM / Gap 5 tracks and decodes to 'C' after 3 gap units", () => {
    const decoder = new MorseDecoder(15, 5);
    const { player, doneCount } = wire(decoder);

    player.play("-.-.", UNIT, 1000);

    // Step frame-by-frame (16 ms) from the start to past the word gap.
    // Schedule: dash 1000-1240, dot 1320-1400, dash 1480-1720, dot 1800-1880.
    // Letter gap = 3 * 240 = 720 ms after 1880 -> 2600 ms.
    for (let t = 1000; t <= 2592; t += 16) {
      player.tick(t);
      decoder.tick(t);
    }
    expect(decoder.text).toBe("");
    expect(decoder.buffer).toBe("-.-.");
    expect(doneCount()).toBe(1);
    expect(player.active).toBe(false);

    player.tick(2600);
    decoder.tick(2600);
    expect(decoder.text).toBe("C");
    expect(decoder.buffer).toBe("");

    // Word gap at 7 gap units = 1680 ms after 1880 -> 3560 ms.
    player.tick(3559);
    decoder.tick(3559);
    expect(decoder.text).toBe("C");
    player.tick(3560);
    decoder.tick(3560);
    expect(decoder.text).toBe("C ");
  });

  it("passes exact scheduled timestamps so a dot is shorter than 2 units and a dash is not", () => {
    const decoder = new MorseDecoder(15, 5);
    const { player } = wire(decoder);

    player.play(".-", UNIT, 0);
    // A single very late tick fires all events with their scheduled times.
    player.tick(10000);
    expect(decoder.buffer).toBe(".-"); // not "--" from a late "now"
    expect(decoder.isDown).toBe(false);
    expect(player.active).toBe(false);
  });

  it("playing '...', then commitPending + playing '---' gives 'SO'", () => {
    const decoder = new MorseDecoder(15, 5);
    const { player, doneCount } = wire(decoder);

    // S = "..." at t = 0: dots 0-80, 160-240, 320-400.
    player.play("...", UNIT, 0);
    player.tick(400);
    decoder.tick(400);
    expect(decoder.buffer).toBe("...");
    expect(decoder.text).toBe("");
    expect(doneCount()).toBe(1);

    // Chart click before the gap commits S immediately.
    decoder.commitPending();
    expect(decoder.text).toBe("S");
    expect(decoder.buffer).toBe("");

    // O = "---" starts at t = 400: dashes 400-640, 720-960, 1040-1280.
    player.play("---", UNIT, 400);
    for (let t = 400; t <= 1280; t += 16) {
      player.tick(t);
      decoder.tick(t);
    }
    expect(decoder.buffer).toBe("---");
    expect(decoder.text).toBe("S");
    expect(doneCount()).toBe(2);

    // Letter gap commits O at 1280 + 720 = 2000 ms.
    player.tick(1999);
    decoder.tick(1999);
    expect(decoder.text).toBe("S");
    player.tick(2000);
    decoder.tick(2000);
    expect(decoder.text).toBe("SO");
    expect(decoder.buffer).toBe("");

    // Word space follows at 1280 + 1680 = 2960 ms.
    player.tick(2959);
    decoder.tick(2959);
    expect(decoder.text).toBe("SO");
    player.tick(2960);
    decoder.tick(2960);
    expect(decoder.text).toBe("SO ");
  });
});
