import { test, expect } from "@playwright/test";

test("/cache quick stats omit removed litellm savings surface", async ({ page }) => {
  await page.goto("/cache?range=30d", { waitUntil: "domcontentloaded" });

  const card = page.getByTestId("chart-card").first();
  const empty = page.getByText(/no cache data in this range/i).first();
  await Promise.race([
    card.waitFor({ state: "visible", timeout: 15_000 }),
    empty.waitFor({ state: "visible", timeout: 15_000 }),
  ]).catch(() => {});

  expect(
    (await card.isVisible().catch(() => false)) ||
      (await empty.isVisible().catch(() => false)),
    "expected cache chart card OR empty-state to render",
  ).toBe(true);

  const body = await page.locator("body").innerText();
  expect(body).not.toMatch(/Estimated savings/i);
  expect(body).not.toMatch(/\$\d|<\$0\.01/);

  if (await empty.isVisible().catch(() => false)) {
    return;
  }

  const quickStats = card.locator("section", { hasText: /Quick stats/i });
  await expect(quickStats).toContainText(/Hit rate/i);
  await expect(quickStats).toContainText(/Cache read tokens/i);
  await expect(quickStats).toContainText(/Prompt input/i);
  await expect(quickStats).not.toContainText(/Estimated savings/i);
});
