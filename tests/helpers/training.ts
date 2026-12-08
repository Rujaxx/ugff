import type { Page } from "@playwright/test";

/** Where the handbook's screenshots are written. */
const OUT = "docs/training/images";

/** A tall screenshot is taken by making the phone window tall, so the fixed bars sit at the edges. */
export async function shot(page: Page, name: string, tall = false): Promise<void> {
  await page.waitForTimeout(500);
  const size = page.viewportSize()!;
  if (tall) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({
      width: size.width,
      height: Math.min(Math.max(height, size.height), 2400),
    });
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  if (tall) await page.setViewportSize(size);
}
