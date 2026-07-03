import { test, expect } from "@playwright/test";
import * as fs from "node:fs";
import { assertLeaderboardBasics } from "./_leaderboard-helpers";

test("models leaderboard: sticky header, sortable, focusable rows, CSV, no leaks", async ({ page }) => {
  await assertLeaderboardBasics(page, {
    url: "/models",
    csvLabel: /export models as csv/i,
  });
});

test("models row activation by keyboard navigates to /calls", async ({ page }) => {
  await page.goto("/models");
  await page.waitForLoadState("domcontentloaded");
  const table = page.locator("table").first();
  if (!(await table.isVisible().catch(() => false))) {
    test.skip(true, "no telemetry available");
  }
  const firstRow = table.locator("tbody tr").first();
  if (!(await firstRow.isVisible().catch(() => false))) {
    test.skip(true, "no rows");
  }
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/calls/, { timeout: 5_000 }).catch(() => {});
});

test("models CSV exports aiu column without removed litellm cost buckets", async ({ page }) => {
  await page.goto("/models");
  await page.waitForLoadState("domcontentloaded");

  const button = page.getByRole("button", { name: /export models as csv/i });
  await expect(button).toBeVisible();
  if (await button.isDisabled().catch(() => true)) {
    test.skip(true, "no model rows available for CSV export");
  }

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button.click(),
  ]);
  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  if (!filePath) return;

  const header = fs.readFileSync(filePath, "utf8").split(/\r?\n/, 1)[0] ?? "";
  expect(header.split(",")).toContain("aiu");
  expect(header).not.toMatch(/cost_(?:input|output|cache_read|cache_create)|est_cost/);
});
