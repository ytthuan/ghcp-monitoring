import { test, expect, type Page } from "@playwright/test";

/**
 * The /models route preserves the historical `models-cost-decomposition`
 * testid, but the card now shows GitHub metered AI Units by model instead of
 * the old litellm USD input/output/cache split.
 *
 * No raw prompt/response/tool content should ever appear in this card —
 * it is a pure numeric surface.
 */

const SENSITIVE_SUBSTRINGS = [
  "gen_ai.input.messages",
  "gen_ai.output.messages",
  "gen_ai.tool.call.arguments",
  "gen_ai.tool.call.result",
  "tool_args",
  "tool_result",
];

async function gotoModels(page: Page): Promise<void> {
  await page.goto("/models?range=30d", { waitUntil: "domcontentloaded" });
  await page
    .locator('[data-testid="models-cost-decomposition"]')
    .first()
    .waitFor({ state: "visible", timeout: 15_000 })
    .catch(() => {});
}

test.describe("/models AI Units by model card", () => {
  test("mounts the AI Units by model card", async ({ page }) => {
    await gotoModels(page);
    const card = page.locator('[data-testid="models-cost-decomposition"]');
    await expect(card).toBeVisible();
    await expect(card.getByText(/AI Units by model/i)).toBeVisible();
    await expect(card.getByText(/single\s+scalar per call/i)).toBeVisible();
  });

  test("renders at least one AIU bar OR an empty state", async ({ page }) => {
    await gotoModels(page);
    const card = page.locator('[data-testid="models-cost-decomposition"]');
    await expect(card).toBeVisible();

    const aiuBars = card.locator('[role="img"][aria-label*="AI Units"]');
    const emptyState = card.locator(".border-dashed, [role=status]");
    const barCount = await aiuBars.count();
    const hasEmpty = (await emptyState.count()) > 0;

    if (barCount === 0 && !hasEmpty) {
      // Some shells render the empty state without `.border-dashed`. Fall back
      // to checking for the empty-state copy used by EmptyState.
      const fallback = await card
        .getByText(/no metered AI Units in this window/i)
        .count();
      expect(barCount > 0 || hasEmpty || fallback > 0).toBe(true);
      return;
    }
    expect(barCount > 0 || hasEmpty).toBe(true);
  });

  test("does not leak sensitive content (prompt/tool body) in the DOM", async ({
    page,
  }) => {
    await gotoModels(page);
    const card = page.locator('[data-testid="models-cost-decomposition"]');
    if ((await card.count()) === 0) {
      test.skip(true, "[skip] AI Units by model card not mounted");
      return;
    }
    const text = (await card.innerText()).toLowerCase();
    for (const needle of SENSITIVE_SUBSTRINGS) {
      expect(
        text.includes(needle.toLowerCase()),
        `AI Units by model card must not include "${needle}"`,
      ).toBe(false);
    }
  });
});
