import { join } from "node:path";
import type { Page } from "@playwright/test";

type CaptureOptions = {
  /** Capture one element instead of the page, e.g. a section. */
  selector?: string;
  /** Capture only the viewport rather than the whole scrollable page. */
  viewportOnly?: boolean;
  /** Keep toasts visible; they are hidden by default. */
  keepOverlays?: boolean;
};

// Next.js draws a dev-tools button in development; it isn't part of the app. The sticky header
// is unstuck so it doesn't land mid-page in a full-page capture or cover a captured section.
const HIDE_DEV_TOOLS = "nextjs-portal { display: none !important; } header.sticky { position: static !important; }";
const HIDE_TOASTS = "[data-sonner-toaster] { display: none !important; }";

/** Saves README screenshots to docs/screenshots when CAPTURE_SCREENSHOTS=1. */
export async function capture(page: Page, name: string, options: CaptureOptions = {}) {
  if (!process.env.CAPTURE_SCREENSHOTS) return;
  const viewport = page.viewportSize();
  const suffix = viewport && viewport.width < 600 ? "-mobile" : "";
  const path = join(__dirname, "..", "..", "..", "docs", "screenshots", `${name}${suffix}.png`);
  const style = options.keepOverlays ? HIDE_DEV_TOOLS : `${HIDE_DEV_TOOLS}\n${HIDE_TOASTS}`;
  // Start from the top, and let number tickers and chart transitions settle.
  if (!options.selector) await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  if (options.selector) {
    await page.locator(options.selector).screenshot({ path, animations: "disabled", style });
  } else {
    await page.screenshot({ path, fullPage: !options.viewportOnly, animations: "disabled", style });
  }
}
