import { describe, expect, test } from "vitest";

import { formatAiu } from "../../app/lib/format";

describe("formatAiu", () => {
  test("formats AI Units with separators, trimmed decimals, and null fallback", () => {
    expect(formatAiu(15_531)).toBe("15,531");
    expect(formatAiu(1_234.567)).toBe("1,234.57");
    expect(formatAiu(1_234.5)).toBe("1,234.5");
    expect(formatAiu(null)).toBe("—");
  });
});
