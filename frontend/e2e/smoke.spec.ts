import { expect, test } from "@playwright/test";
import { formatUnits } from "viem";
import { ghostYieldVaultAbi } from "../lib/abi/ghost-yield-vault";
import { client, env } from "./support/local-chain";
import { capture } from "./support/screenshots";

const grouped = (value: bigint) => {
  const [whole, fraction = ""] = formatUnits(value, 18).split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction.padEnd(2, "0").slice(0, 2)}`;
};

test("the public dashboard shows live, verifiable vault data", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/");
  const vault = page.getByRole("region", { name: "Vault transparency" });
  await expect(vault.getByText("Holds every token it owes")).toBeVisible();
  await expect(vault.getByText("The event history explains the current state")).toBeVisible({ timeout: 30_000 });

  // The statement shows what the contract stores, not a hardcoded figure.
  const stats = await client.readContract({ address: env.vault, abi: ghostYieldVaultAbi, functionName: "getVaultStats" });
  await expect(vault.getByText(`${grouped(stats.rewardReserve)} mUSDC`).first()).toBeVisible();

  const ledger = page.getByRole("region", { name: "Ledger" });
  await expect(ledger.getByRole("row").nth(1)).toBeVisible();

  // Charts are keyboard reachable and describe themselves.
  const chart = vault.getByRole("group", { name: /Total deposits/ });
  await expect(chart).toBeVisible();
  await chart.focus();
  await page.keyboard.press("End");
  // The newest point is announced to screen readers, e.g. "20K mUSDC, Withdrawal, Dec 2, 4:26:04 PM".
  await expect(chart.locator("[aria-live=polite]")).toContainText(/mUSDC, \w+/);
  await page.keyboard.press("Escape");

  // Nothing overflows horizontally, on desktop or mobile.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  // Guards the space after {TOKEN_SYMBOL} ("mUSDCis" once shipped). See eslint.config.mjs.
  await expect(page.getByRole("contentinfo")).toContainText("mUSDC is a test token anyone can mint");

  await capture(page, "dashboard-public");
  expect(errors).toEqual([]);
});
