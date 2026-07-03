import { test, expect } from "@playwright/test";

/**
 * Litellm USD estimates were removed from overview/models/calls and replaced
 * by GitHub metered AI Units (`github.copilot.nano_aiu / 1e9`). This spec keeps
 * the old formatting coverage meaningful by asserting AIU formatting and
 * guarding against USD spend regressions on those routes.
 */

const AIU_WITH_SUFFIX_RE = /\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\s*AIU/;
const AIU_VALUE_RE = /^(?:—|\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)$/;
const USD_SPEND_RE = /\$\d|<\$0\.01/;

async function gotoAndSettle(page: import("@playwright/test").Page, path: string) {
  await page.goto(`${path}?range=30d`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(800);
}

test.describe("AI Units formatting — separators, precision, and no USD spend", () => {
  test("Home: AI Units KPI uses AIU suffix and overview has no USD spend", async ({
    page,
  }) => {
    await gotoAndSettle(page, "/");

    const body = (await page.locator("body").innerText()).trim();
    expect(body, "USD spend leaked on Home").not.toMatch(USD_SPEND_RE);

    const aiuHeading = page.getByText("AI Units (metered)", { exact: true });
    await expect(aiuHeading).toBeVisible();
    const aiuCard = aiuHeading.locator(
      "xpath=ancestor::*[contains(@class,'rounded-lg')][1]",
    );
    await expect(aiuCard).toContainText(AIU_WITH_SUFFIX_RE);
    await expect(aiuCard).toContainText(/calls metered|AIU/i);
  });

  test("Home AI Units by model card keeps preserved testid with AIU bars", async ({
    page,
  }) => {
    await gotoAndSettle(page, "/");
    const card = page.locator('[data-testid="overview-cost-decomposition"]');
    const present = (await card.count()) > 0;
    test.skip(!present, "[skip] AI Units by model card not on Home");

    await expect(card).toContainText(/AI Units by model/i);
    await expect(card).toContainText(/github\.copilot\.nano_aiu/i);
    const text = await card.innerText();
    if (!AIU_WITH_SUFFIX_RE.test(text)) {
      await expect(card).toContainText(/No metered AI Units in this window/i);
    }
    expect(text, "USD spend leaked in Home AI Units by model card").not.toMatch(
      USD_SPEND_RE,
    );
  });

  test("/models: AI Units column and decomposition use AIU formatting", async ({
    page,
  }) => {
    await gotoAndSettle(page, "/models");
    const body = (await page.locator("body").innerText()).trim();
    expect(body, "USD spend leaked on /models").not.toMatch(USD_SPEND_RE);

    await expect(page.getByRole("button", { name: /^AI Units$/ }).first()).toBeVisible();
    const card = page.locator('[data-testid="models-cost-decomposition"]');
    await expect(card).toContainText(/AI Units by model/i);
    const cardText = await card.innerText();
    if (!AIU_WITH_SUFFIX_RE.test(cardText)) {
      await expect(card).toContainText(/No metered AI Units in this window/i);
    }
  });

  test("/calls: AI Units cells are number-formatted and old cost popover is absent", async ({
    page,
  }) => {
    await gotoAndSettle(page, "/calls");
    const body = (await page.locator("body").innerText()).trim();
    expect(body, "USD spend leaked on /calls").not.toMatch(USD_SPEND_RE);
    await expect(page.getByRole("button", { name: /^Cost breakdown:/ })).toHaveCount(0);

    const table = page.locator("table").first();
    if (!(await table.isVisible().catch(() => false))) {
      test.skip(true, "[skip] no calls table in this window");
    }

    await expect(table.getByText(/^AI Units$/).first()).toBeVisible();
    const aiuCell = table
      .locator('[title="Metered GitHub AI Units (github.copilot.nano_aiu)"]')
      .first();
    await expect(aiuCell).toBeVisible();
    const text = (await aiuCell.innerText()).trim();
    expect(text, `AI Units cell text: ${JSON.stringify(text)}`).toMatch(
      AIU_VALUE_RE,
    );
  });
});
