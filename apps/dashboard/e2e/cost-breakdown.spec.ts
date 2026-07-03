import { test, expect } from "@playwright/test";

// Verifies the /calls spend surface after litellm USD estimates were replaced
// by GitHub metered AI Units:
//   - The visible spend column is "AI Units".
//   - Values are formatted as AIU numbers (or "—" when the span lacks AIU).
//   - The old click-to-open USD cost breakdown popover is gone.

const AIU_CELL_RE = /^(?:—|\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)$/;

test("calls table renders AI Units cells without USD breakdown popovers", async ({ page }) => {
  await page.goto("/calls");
  await page.waitForLoadState("domcontentloaded");

  // Wait for either real data, an empty-state, or a query error.
  const table = page.locator("table").first();
  const empty = page.getByText(/no data yet/i).first();
  const queryError = page.getByText(/query failed/i).first();
  await expect(table.or(empty).or(queryError)).toBeVisible({ timeout: 30_000 });

  if (!(await table.isVisible().catch(() => false))) {
    test.skip(true, "no data available — cannot verify AI Units column");
  }

  await expect(table.getByText(/^AI Units$/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cost breakdown:/ })).toHaveCount(0);

  const aiuCells = table.locator(
    '[title="Metered GitHub AI Units (github.copilot.nano_aiu)"]',
  );
  await expect(aiuCells.first()).toBeVisible({ timeout: 15_000 });

  const cellText = ((await aiuCells.first().innerText()) ?? "").trim();
  expect(cellText, `AI Units cell text: ${JSON.stringify(cellText)}`).toMatch(
    AIU_CELL_RE,
  );
  expect(cellText).not.toContain("$");

  const body = await page.locator("body").innerText();
  expect(body).not.toMatch(/\$\d|<\$0\.01/);
});
