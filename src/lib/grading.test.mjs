import assert from "node:assert/strict";
import { bandFor } from "./grading.ts";
import { scoreToLevel } from "./karli.ts";

const cases = [
  [90, "EE1"],
  [89.5, "EE2"],
  [74.6, "ME1"],
  [64.5, "ME2"],
  [49.8, "AE1"],
  [39.5, "AE2"],
  [29.5, "BE"],
  [0, "BE"],
];

for (const [score, expected] of cases) {
  assert.equal(scoreToLevel(score), expected, `scoreToLevel(${score})`);
  assert.equal(bandFor(score, 100)?.code, expected, `bandFor(${score}, 100)`);
}

assert.equal(scoreToLevel(-0.1), "-");
assert.equal(scoreToLevel(100.1), "-");
assert.equal(bandFor(null, 100), null);