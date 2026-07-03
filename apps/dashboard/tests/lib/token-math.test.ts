import { describe, expect, test } from "vitest";

import {
  additiveTokenTotal,
  cacheHitRatio,
  freshInputTokens,
} from "../../app/lib/token-math";

describe("token math", () => {
  test("treats cache-read tokens as a subset of input", () => {
    expect(freshInputTokens(100, 40)).toBe(60);
    expect(cacheHitRatio(100, 40)).toBeCloseTo(0.4);
    expect(
      additiveTokenTotal({ input: 100, output: 10, cache_create: 5 }),
    ).toBe(115);
  });
});
