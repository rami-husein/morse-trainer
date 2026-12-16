import { describe, expect, it } from "vitest";
import { MORSE } from "../morse/table";
import { CHALLENGES } from "./data";
import {
  currentChallenge,
  deserialize,
  isComplete,
  MAX_SCORE,
  newRun,
  next,
  normalize,
  pointsFor,
  serialize,
  skip,
  submit,
  type RunState,
} from "./run";

const WORDS = CHALLENGES.map((c) => c.word);

/** Answer every remaining challenge correctly on the first try (or skip) to finish. */
function finishRun(start: RunState, opts: { skipFrom?: number } = {}): RunState {
  let state = start;
  const skipFrom = opts.skipFrom ?? CHALLENGES.length;
  let guard = 0;
  while (!isComplete(state)) {
    if (guard++ > 100) throw new Error("run did not complete");
    if (state.awaitingNext) {
      state = next(state);
      continue;
    }
    const challenge = CHALLENGES[state.index]!;
    if (state.index >= skipFrom) {
      state = skip(state);
    } else {
      const outcome = submit(state, challenge.word);
      expect(outcome.correct).toBe(true);
      state = next(outcome.state);
    }
  }
  return state;
}

describe("challenge data", () => {
  it("has exactly the 10 specified challenges, in order", () => {
    expect(CHALLENGES).toEqual([
      { id: "c01", type: "encode", word: "HI", points: 10 },
      { id: "c02", type: "decode", word: "SOS", points: 10 },
      { id: "c03", type: "encode", word: "SOS", points: 10 },
      { id: "c04", type: "decode", word: "CAT", points: 15 },
      { id: "c05", type: "encode", word: "TEA", points: 15 },
      { id: "c06", type: "decode", word: "DOG", points: 15 },
      { id: "c07", type: "encode", word: "MORSE", points: 20 },
      { id: "c08", type: "decode", word: "RADIO", points: 20 },
      { id: "c09", type: "encode", word: "QUIZ", points: 25 },
      { id: "c10", type: "decode", word: "SIGNAL", points: 30 },
    ]);
  });

  it("has 10 unique ids", () => {
    const ids = CHALLENGES.map((c) => c.id);
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
  });

  it("only uses characters that exist in the MORSE table", () => {
    for (const challenge of CHALLENGES) {
      for (const char of challenge.word) {
        expect(MORSE[char], `${challenge.id} uses ${char}`).toBeDefined();
      }
    }
  });

  it("has a maximum total of 170 points", () => {
    expect(MAX_SCORE).toBe(170);
    expect(CHALLENGES.reduce((sum, c) => sum + c.points, 0)).toBe(170);
  });
});

describe("normalize", () => {
  it("removes all whitespace and uppercases", () => {
    expect(normalize("c a t ")).toBe("CAT");
    expect(normalize("  s\to s\n")).toBe("SOS");
    expect(normalize("morse")).toBe("MORSE");
    expect(normalize("")).toBe("");
    expect(normalize("   ")).toBe("");
  });
});

describe("pointsFor", () => {
  it("gives full points on attempt 1, floor(points / 2) on attempt 2, 0 on attempt 3+", () => {
    expect(pointsFor(25, 1)).toBe(25);
    expect(pointsFor(25, 2)).toBe(12);
    expect(pointsFor(25, 3)).toBe(0);
    expect(pointsFor(25, 4)).toBe(0);
    expect(pointsFor(15, 1)).toBe(15);
    expect(pointsFor(15, 2)).toBe(7);
    expect(pointsFor(15, 3)).toBe(0);
    expect(pointsFor(30, 2)).toBe(15);
    expect(pointsFor(10, 2)).toBe(5);
  });
});

describe("newRun / serialize / deserialize", () => {
  it("starts at challenge 1 with zero score, no attempts, no results", () => {
    expect(newRun()).toEqual({ version: 1, index: 0, attempts: 0, score: 0, results: [], awaitingNext: false });
    expect(isComplete(newRun())).toBe(false);
    expect(currentChallenge(newRun())).toEqual(CHALLENGES[0]);
  });

  it("round-trips fresh, mid-run, awaitingNext, and skipped states through serialize/deserialize", () => {
    const fresh = newRun();
    expect(deserialize(serialize(fresh))).toEqual(fresh);

    // Mid-run with one wrong attempt.
    const wrong = submit(fresh, "nope").state;
    expect(deserialize(serialize(wrong))).toEqual(wrong);

    // After a correct answer (awaitingNext).
    const correct = submit(wrong, "hi").state;
    expect(correct.awaitingNext).toBe(true);
    expect(deserialize(serialize(correct))).toEqual(correct);

    // After Next and a skip.
    const afterSkip = skip(next(correct));
    expect(afterSkip.index).toBe(2);
    expect(afterSkip.results.map((r) => r.skipped)).toEqual([false, true]);
    expect(deserialize(serialize(afterSkip))).toEqual(afterSkip);

    // A later state (after several challenges) as well: c01 5 (2nd try), c02 skipped,
    // c03 10, c04 skipped, c05 7 (2nd try on 15), c06 15 (1st try) → score 37.
    const later = { ...afterSkip, index: 6, attempts: 2, score: 37, results: afterSkip.results.concat([
      { id: "c03", points: 10, skipped: false },
      { id: "c04", points: 0, skipped: true },
      { id: "c05", points: 7, skipped: false },
      { id: "c06", points: 15, skipped: false },
    ]) };
    expect(deserialize(serialize(later))).toEqual(later);
  });

  it("deserialize returns null on garbage", () => {
    for (const bad of [null, undefined, "", "not json", "{", "[]", "null", "42", '"hi"', "{}"]) {
      expect(deserialize(bad as string | null | undefined)).toBeNull();
    }
  });

  it("deserialize rejects an old or future version", () => {
    const valid = newRun();
    expect(deserialize(JSON.stringify({ ...valid, version: 0 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...valid, version: 2 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...valid, version: "1" }))).toBeNull();
    const { version: _drop, ...noVersion } = valid;
    expect(deserialize(JSON.stringify(noVersion))).toBeNull();
  });

  it("deserialize rejects an out-of-range index", () => {
    const valid = newRun();
    expect(deserialize(JSON.stringify({ ...valid, index: 10, results: [] }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...valid, index: 11, results: [] }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...valid, index: -1 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...valid, index: 1.5 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...valid, index: "0" }))).toBeNull();
  });

  it("deserialize rejects results length mismatches and inconsistent fields", () => {
    const valid = newRun();
    const at2 = { ...valid, index: 2, results: [
      { id: "c01", points: 10, skipped: false },
      { id: "c02", points: 10, skipped: false },
    ], score: 20 };

    // Valid baseline first.
    expect(deserialize(JSON.stringify(at2))).toEqual(at2);

    // index says 2 but only 1 result, or 3 results.
    expect(deserialize(JSON.stringify({ ...at2, results: at2.results.slice(0, 1) }))).toBeNull();
    expect(deserialize(JSON.stringify({
      ...at2,
      results: [...at2.results, { id: "c03", points: 10, skipped: false }],
      score: 30,
    }))).toBeNull();

    // awaitingNext requires the current challenge's result to be present and not skipped.
    const awaitingOneResult = {
      version: 1, index: 1, attempts: 0, score: 10, awaitingNext: true,
      results: [{ id: "c01", points: 10, skipped: false }],
    };
    expect(deserialize(JSON.stringify(awaitingOneResult))).toBeNull();
    const awaitingSkipped = {
      version: 1, index: 1, attempts: 0, score: 10, awaitingNext: true,
      results: [
        { id: "c01", points: 10, skipped: false },
        { id: "c02", points: 0, skipped: true },
      ],
    };
    expect(deserialize(JSON.stringify(awaitingSkipped))).toBeNull();
    const awaitingValid = {
      version: 1, index: 1, attempts: 1, score: 15, awaitingNext: true,
      results: [
        { id: "c01", points: 10, skipped: false },
        { id: "c02", points: 5, skipped: false },
      ],
    };
    expect(deserialize(JSON.stringify(awaitingValid))).toEqual(awaitingValid);

    // Score must equal the sum of results points.
    expect(deserialize(JSON.stringify({ ...at2, score: 15 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...at2, score: -1 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...at2, score: "20" }))).toBeNull();

    // attempts must be a non-negative integer.
    expect(deserialize(JSON.stringify({ ...at2, attempts: -1 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...at2, attempts: 0.5 }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...at2, attempts: "0" }))).toBeNull();

    // awaitingNext must be a boolean.
    expect(deserialize(JSON.stringify({ ...at2, awaitingNext: "no" }))).toBeNull();

    // Result entries: wrong id, bad points, skipped with points, non-scoring points.
    expect(deserialize(JSON.stringify({ ...at2, results: [{ id: "c02", points: 10, skipped: false }, at2.results[1]] }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...at2, results: [{ id: "c01", points: 10, skipped: false }, { id: "c02", points: 0, skipped: true }] }))).toBeNull(); // index 2 means not awaiting: results length 2 is fine but c02 skipped with score mismatch? score 20 vs sum 10 -> null
    expect(deserialize(JSON.stringify({
      version: 1, index: 2, attempts: 0, score: 13, awaitingNext: false,
      results: [
        { id: "c01", points: 10, skipped: false },
        { id: "c02", points: 3, skipped: false }, // 3 is not an allowed outcome
      ],
    }))).toBeNull();
    expect(deserialize(JSON.stringify({
      version: 1, index: 2, attempts: 0, score: 27, awaitingNext: false,
      results: [
        { id: "c01", points: 10, skipped: false },
        { id: "c02", points: 17, skipped: false }, // exceeds c02's 10 points
      ],
    }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...at2, results: [at2.results[0], { ...at2.results[1], skipped: "no" }] }))).toBeNull();
    expect(deserialize(JSON.stringify({ ...at2, results: [at2.results[0], null] }))).toBeNull();

    // Allowed skipped result with 0 points and matching score is valid.
    const withSkip = {
      version: 1, index: 2, attempts: 0, score: 10, awaitingNext: false,
      results: [
        { id: "c01", points: 10, skipped: false },
        { id: "c02", points: 0, skipped: true },
      ],
    };
    expect(deserialize(JSON.stringify(withSkip))).toEqual(withSkip);
  });
});

describe("submit / skip / next", () => {
  it("wrong answers increment attempts without scoring or recording a result", () => {
    const start = newRun();
    const first = submit(start, "HX");
    expect(first.correct).toBe(false);
    expect(first.earned).toBe(0);
    expect(first.state.attempts).toBe(1);
    expect(first.state.score).toBe(0);
    expect(first.state.results).toEqual([]);
    expect(first.state.index).toBe(0);
    expect(first.state.awaitingNext).toBe(false);
    // Original state is not mutated.
    expect(start.attempts).toBe(0);

    const second = submit(first.state, "");
    expect(second.correct).toBe(false);
    expect(second.state.attempts).toBe(2);
  });

  it("scores attempt 1 at full points, attempt 2 at floor(points / 2), attempt 3+ at 0, normalizing answers", () => {
    // c09 QUIZ is worth 25 points (encode). Walk there quickly by skipping, then test directly.
    const c09 = { ...newRun(), index: 8, results: [
      { id: "c01", points: 0, skipped: true },
      { id: "c02", points: 0, skipped: true },
      { id: "c03", points: 0, skipped: true },
      { id: "c04", points: 0, skipped: true },
      { id: "c05", points: 0, skipped: true },
      { id: "c06", points: 0, skipped: true },
      { id: "c07", points: 0, skipped: true },
      { id: "c08", points: 0, skipped: true },
    ] };

    // 1st attempt correct → 25.
    const first = submit(c09, "q u i z ");
    expect(first.correct).toBe(true);
    expect(first.earned).toBe(25);
    expect(first.state.score).toBe(25);
    expect(first.state.awaitingNext).toBe(true);
    expect(first.state.results[8]).toEqual({ id: "c09", points: 25, skipped: false });

    // 2nd attempt correct → 12.
    const wrong1 = submit(c09, "QUIZZ").state;
    const second = submit(wrong1, " Quiz ");
    expect(second.correct).toBe(true);
    expect(second.earned).toBe(12);
    expect(second.state.score).toBe(12);
    expect(second.state.attempts).toBe(1);

    // 3rd attempt correct → 0 points but still advances.
    const wrong2 = submit(wrong1, "QU").state;
    const third = submit(wrong2, "QUIZ");
    expect(third.correct).toBe(true);
    expect(third.earned).toBe(0);
    expect(third.state.score).toBe(0);
    expect(third.state.awaitingNext).toBe(true);
    expect(third.state.results[8]).toEqual({ id: "c09", points: 0, skipped: false });
    const advanced = next(third.state);
    expect(advanced.index).toBe(9);
    expect(advanced.attempts).toBe(0);
    expect(advanced.awaitingNext).toBe(false);
  });

  it("does not record a second result or score again while awaitingNext", () => {
    const correct = submit(newRun(), "HI").state;
    const again = submit(correct, "HI");
    expect(again.correct).toBe(false);
    expect(again.earned).toBe(0);
    expect(again.state).toBe(correct);
    expect(again.state.results).toHaveLength(1);
    expect(again.state.score).toBe(10);
  });

  it("next() advances only when awaitingNext and resets attempts", () => {
    const fresh = newRun();
    expect(next(fresh)).toBe(fresh);

    const wrong = submit(fresh, "HX").state;
    expect(next(wrong)).toBe(wrong);

    const correct = submit(wrong, "HI").state; // second attempt: floor(10 / 2) = 5
    const advanced = next(correct);
    expect(advanced.index).toBe(1);
    expect(advanced.attempts).toBe(0);
    expect(advanced.awaitingNext).toBe(false);
    expect(advanced.score).toBe(5);
    expect(advanced.results).toEqual([{ id: "c01", points: 5, skipped: false }]);
    expect(currentChallenge(advanced)?.id).toBe("c02");
  });

  it("skip records a skipped 0-point result and advances immediately", () => {
    // Move to c04 (decode CAT, 15 points) with some score/attempts in flight.
    let state = submit(newRun(), "HI").state; // c01 +10
    state = next(state);
    state = skip(state); // skip c02 (decode SOS)
    expect(state.index).toBe(2);
    expect(state.attempts).toBe(0);
    expect(state.score).toBe(10);
    expect(state.results).toEqual([
      { id: "c01", points: 10, skipped: false },
      { id: "c02", points: 0, skipped: true },
    ]);
    expect(state.awaitingNext).toBe(false);
    state = submit(state, "SOS").state; // c03 +10
    state = next(state);
    expect(state.index).toBe(3);

    // Wrong on c04 then skip.
    state = submit(state, "DOG").state;
    expect(state.attempts).toBe(1);
    const skipped = skip(state);
    expect(skipped.index).toBe(4);
    expect(skipped.attempts).toBe(0);
    expect(skipped.score).toBe(20);
    expect(skipped.results[3]).toEqual({ id: "c04", points: 0, skipped: true });
    expect(skipped.awaitingNext).toBe(false);
  });

  it("skip is a no-op while awaitingNext and skipping the 10th challenge completes the run", () => {
    const correct = submit(newRun(), "HI").state;
    expect(skip(correct)).toBe(correct);

    // Skip nine, answer the 10th correctly with a first-try answer.
    let state = newRun();
    for (let i = 0; i < 9; i++) state = skip(state);
    expect(state.index).toBe(9);
    expect(state.score).toBe(0);
    expect(isComplete(state)).toBe(false);
    const doneCorrect = submit(state, "signal");
    expect(doneCorrect.correct).toBe(true);
    expect(doneCorrect.earned).toBe(30);
    const completed = next(doneCorrect.state);
    expect(isComplete(completed)).toBe(true);
    expect(completed.score).toBe(30);

    // Skip the 10th directly → complete right away.
    const skippedLast = skip(state);
    expect(isComplete(skippedLast)).toBe(true);
    expect(skippedLast.index).toBe(10);
    expect(skippedLast.score).toBe(0);
    expect(skippedLast.results).toHaveLength(10);
    expect(skippedLast.results[9]).toEqual({ id: "c10", points: 0, skipped: true });
    expect(currentChallenge(skippedLast)).toBeUndefined();
  });
});

describe("full run", () => {
  it("completing all 10 with first-try answers yields 170 / 170", () => {
    let state = newRun();
    for (let i = 0; i < 10; i++) {
      const challenge = CHALLENGES[i]!;
      expect(state.index).toBe(i);
      expect(state.awaitingNext).toBe(false);
      const outcome = submit(state, challenge.word.toLowerCase());
      expect(outcome.correct).toBe(true);
      expect(outcome.earned).toBe(challenge.points);
      state = next(outcome.state);
    }
    expect(isComplete(state)).toBe(true);
    expect(state.index).toBe(10);
    expect(state.score).toBe(170);
    expect(state.results).toHaveLength(10);
    expect(state.results.every((r) => !r.skipped)).toBe(true);
    expect(deserialize(serialize(state))).toBeNull(); // completed runs are not resumable in-progress states
  });

  it("mixed run: wrong attempts, retries, skips, and a zero-point third-try finish add up correctly", () => {
    // c01 HI (10): wrong once, then correct → +5
    // c02 SOS (10): skip → 0
    // c03 SOS (10): wrong twice, then correct → +0
    // c04 CAT (15): correct first try → +15
    // c05 TEA (15): correct second try → +7
    // c06 DOG (15): skip → 0
    // c07 MORSE (20): correct first try → +20
    // c08 RADIO (20): skip → 0
    // c09 QUIZ (25): correct first try → +25
    // c10 SIGNAL (30): correct second try → +15
    let state = newRun();
    state = submit(state, "H").state;
    state = submit(state, "hi").state; // +5
    state = next(state);
    state = skip(state); // c02
    state = submit(state, "S").state;
    state = submit(state, "SO").state;
    state = submit(state, "SOS").state; // +0, correct on 3rd attempt
    expect(state.score).toBe(5);
    state = next(state);
    state = submit(state, "CAT").state; // +15
    state = next(state);
    state = submit(state, "TEE").state;
    state = submit(state, "TEA").state; // +7
    state = next(state);
    state = skip(state); // c06
    state = submit(state, "MORSE").state; // +20
    state = next(state);
    state = skip(state); // c08
    state = submit(state, "QUIZ").state; // +25
    state = next(state);
    state = submit(state, "SINGAL").state;
    state = submit(state, "signal").state; // +15
    expect(state.awaitingNext).toBe(true);
    state = next(state);

    expect(isComplete(state)).toBe(true);
    expect(state.results.map((r) => r.points)).toEqual([5, 0, 0, 15, 7, 0, 20, 0, 25, 15]);
    expect(state.results.map((r) => r.skipped)).toEqual([false, true, false, false, false, true, false, true, false, false]);
    expect(state.score).toBe(87);
    expect(state.score).toBe(state.results.reduce((sum, r) => sum + r.points, 0));

    // Completed runs ignore further submit/skip/next.
    expect(submit(state, "HI").state).toBe(state);
    expect(skip(state)).toBe(state);
    expect(next(state)).toBe(state);
    expect(submit(state, "HI").correct).toBe(false);
  });

  it("finishRun helper reaches completion with partial skips", () => {
    const done = finishRun(newRun(), { skipFrom: 7 });
    expect(isComplete(done)).toBe(true);
    expect(done.score).toBe(95); // c01..c07 = 10+10+10+15+15+15+20
    expect(done.results.slice(7).every((r) => r.skipped)).toBe(true);
    expect(done.results[6]?.skipped).toBe(false);
  });

  it("answers match case-insensitively and ignore whitespace", () => {
    let state = newRun();
    for (const word of WORDS) {
      const spaced = word.toLowerCase().split("").join(" ");
      const outcome = submit(state, `  ${spaced}  `);
      expect(outcome.correct).toBe(true);
      state = next(outcome.state);
    }
    expect(state.score).toBe(170);
  });
});
