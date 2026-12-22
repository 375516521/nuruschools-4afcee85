import { describe, it, expect } from "vitest";
import { bandFor } from "./grading.ts";
import { scoreToLevel } from "./karli.ts";

describe("CBE Decimal Grading Scale", () => {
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

  it.each(cases)("maps percentage %f to CBE band %s", (score, expected) => {
    expect(scoreToLevel(score)).toBe(expected);
    expect(bandFor(score, 100)?.code).toBe(expected);
  });

  it("handles negative and out-of-range scores gracefully", () => {
    expect(scoreToLevel(-0.1)).toBe("-");
    expect(scoreToLevel(100.1)).toBe("-");
    expect(bandFor(null, 100)).toBeNull();
  });
});
