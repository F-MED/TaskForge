import { expect, test } from "@playwright/test";

test("schedule, pause, retry, inspect a result, redrive and cancel", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto("/");
  await expect(page.getByText("3 online")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "test-results/overview.png", fullPage: true });
  await page.getByText("Pause queue").click();
  await expect(page.getByText("Resume queue")).toBeVisible();
  await page.getByText("New task").click();
  await page.getByLabel("Task name").fill("Compute monthly totals");
  await page.getByLabel("Handler").selectOption("NUMBERS");
  await page.getByLabel("Simulated failures").fill("1");
  await page.screenshot({ path: "test-results/create.png" });
  await page.getByText("Create task").click();
  const modal = page.locator("dialog");
  await expect(modal.locator("h3")).toHaveText("Compute monthly totals");
  await expect(modal.getByText("Ready to dispatch")).toBeVisible();
  await page.getByLabel("Close", { exact: true }).click();
  await page.getByText("Resume queue").click();
  await page.getByText("Compute monthly totals").click();
  await expect(modal).toContainText("Sum: 151", { timeout: 24000 });
  await expect(modal).toContainText("Retry in 2s");
  await page.screenshot({ path: "test-results/history.png" });
  await page.keyboard.press("Escape");
  await page.locator("nav button").last().click();
  await page.locator(".job").first().click();
  await page.getByText("Redrive task").click();
  await page.getByText("Confirm redrive").click();
  await expect(modal).toBeHidden();
  await page.getByText("New task").click();
  await page.getByLabel("Task name").fill("Future run");
  await page.getByLabel("Start delay").fill("900");
  await page.getByText("Create task").click();
  await page.getByText("Cancel task").click();
  await page.getByText("Confirm cancellation").click();
  await expect(page.locator("tbody tr").filter({ hasText: "Future run" })).toContainText(
    "Cancelled",
  );
  expect(errors).toEqual([]);
});
test("phone navigation, history filter and worker directory", async ({ browser, baseURL }) => {
  const p = await browser.newPage({
    baseURL,
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  await p.goto("/");
  await expect(p.getByText("3 online")).toBeVisible();
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: "test-results/mobile.png", fullPage: true });
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await p.getByLabel("Toggle navigation").tap();
  await p.locator("nav").getByText("All tasks").tap();
  await p.getByLabel("Filter status").selectOption("SUCCEEDED");
  await expect(p.locator(".status").first()).toHaveText("Succeeded");
  await p.getByLabel("Toggle navigation").tap();
  await p.locator("nav").getByText("Workers").tap();
  await expect(p.locator(".worker")).toHaveCount(3);
  await p.close();
});
