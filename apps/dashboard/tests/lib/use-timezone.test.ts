import { describe, expect, test } from "vitest";

import { formatInTz } from "../../app/lib/use-timezone";

/**
 * `formatInTz` memoizes its `Intl.DateTimeFormat` instances (constructing one
 * costs ~35× more than reusing one, and it is called per chart axis tick, per
 * tooltip mousemove, and per table timestamp cell).
 *
 * Caching is only safe if the cache key distinguishes every input that must
 * format differently. These tests pin that invariant against a from-scratch
 * reference implementation — the same thing `formatInTz` did before the cache
 * existed.
 */

const SSR_TZ = "UTC";
const LOCAL_TZ_SENTINEL = "local";

/** Pre-cache implementation, kept here purely as the differential oracle. */
function referenceFormat(
  d: Date,
  tz: string,
  opts: Intl.DateTimeFormatOptions,
): string {
  const timeZone = tz === LOCAL_TZ_SENTINEL ? undefined : tz;
  try {
    return new Intl.DateTimeFormat("en-CA", { ...opts, timeZone }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      ...opts,
      timeZone: SSR_TZ,
    }).format(d);
  }
}

const DEFAULT_OPTS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
};
const HOUR_LABEL_OPTS: Intl.DateTimeFormatOptions = {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hour12: false,
};
const SHORT_OPTS: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
};

const OPTION_SETS: Intl.DateTimeFormatOptions[] = [
  DEFAULT_OPTS,
  HOUR_LABEL_OPTS,
  SHORT_OPTS,
  // Same values as DEFAULT_OPTS, declared in a different key order: must not be
  // treated as a different formatter.
  {
    hour12: false,
    second: "2-digit",
    minute: "2-digit",
    hour: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  },
  // An explicitly-undefined option is equivalent to an absent one for
  // Intl.DateTimeFormat, and must not fork the cache.
  { ...SHORT_OPTS, timeZoneName: undefined },
];

const ZONES = [
  "UTC",
  LOCAL_TZ_SENTINEL,
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Asia/Bangkok",
  "Australia/Sydney",
  "Pacific/Chatham", // +12:45, catches half/quarter-hour offset bugs
  "Etc/GMT+12",
  "Not/AZone", // invalid -> must fall back to UTC
  "", // must NOT collide with the "local" sentinel's undefined timeZone
];

const INSTANTS = [
  "2026-01-15T12:00:00Z",
  "2026-03-08T06:59:59Z", // US spring-forward boundary
  "2026-03-08T07:00:00Z",
  "2026-11-01T05:59:59Z", // US fall-back boundary
  "2026-11-01T06:00:00Z",
  "2026-03-29T00:59:59Z", // EU DST boundary
  "2026-03-29T01:00:00Z",
  "2026-04-05T15:59:59Z", // AU DST boundary
  "2026-04-05T16:00:00Z",
];

describe("formatInTz formatter cache", () => {
  test("matches an uncached reference across zones, option sets and DST boundaries", () => {
    for (const tz of ZONES) {
      for (const opts of OPTION_SETS) {
        for (const iso of INSTANTS) {
          const d = new Date(iso);
          const expected = referenceFormat(d, tz, opts);
          // Call twice: the second call must take the cache-hit path and still
          // agree with the reference.
          expect(formatInTz(iso, tz, opts), `${tz} ${iso} (cold)`).toBe(expected);
          expect(formatInTz(iso, tz, opts), `${tz} ${iso} (warm)`).toBe(expected);
        }
      }
    }
  });

  test("an empty timezone falls back to UTC rather than the runtime local zone", () => {
    // Regression guard: keying the cache on `timeZone ?? ""` made `""` share an
    // entry with the "local" sentinel (whose timeZone is `undefined`), silently
    // returning local wall-clock time instead of the UTC fallback.
    const iso = "2026-01-15T12:00:00Z";
    // Prime the cache with the local-sentinel formatter first — the collision
    // only surfaced when "local" was formatted before "".
    formatInTz(iso, LOCAL_TZ_SENTINEL, SHORT_OPTS);
    expect(formatInTz(iso, "", SHORT_OPTS)).toBe(
      formatInTz(iso, SSR_TZ, SHORT_OPTS),
    );
  });

  test("an unrecognised timezone falls back to UTC without poisoning the cache", () => {
    const iso = "2026-01-15T12:00:00Z";
    expect(formatInTz(iso, "Not/AZone", SHORT_OPTS)).toBe(
      formatInTz(iso, SSR_TZ, SHORT_OPTS),
    );
    // A later valid lookup must be unaffected by the failed construction.
    expect(formatInTz(iso, "Asia/Tokyo", SHORT_OPTS)).toBe(
      referenceFormat(new Date(iso), "Asia/Tokyo", SHORT_OPTS),
    );
  });

  test("unparseable input renders the em-dash placeholder", () => {
    expect(formatInTz("not-a-date", "UTC")).toBe("—");
  });
});
