import { expect, test, type Page } from "@playwright/test";
import { generatePrivateKey } from "viem/accounts";
import { installTestWallet } from "./support/test-wallet";
import { env, fundWithGas, readAllowances, readGrants, readPosition, toBech32 } from "./support/local-chain";
import { capture } from "./support/screenshots";

const E18 = 10n ** 18n;

/** InterwovenKit's confirmation drawer lives in a shadow root; role selectors pierce it. */
async function approveInDrawer(page: Page) {
  await page.getByRole("button", { name: "Approve", exact: true }).click();
}

async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: text }).first()).toBeVisible({ timeout: 60_000 });
}

test("a new user deposits, delegates to the Ghost Operator, compounds and withdraws", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  const account = await installTestWallet(page, generatePrivateKey());
  const initiaAddress = toBech32(account.address);
  fundWithGas(account.address, 10);

  await test.step("connect the wallet through InterwovenKit", async () => {
    await page.goto("/");
    await page.getByRole("banner").getByRole("button", { name: "Connect wallet" }).click();
    await page.getByRole("button", { name: /Ghost Yield Test Wallet/ }).click();
    await expect(page.getByRole("button", { name: "Open wallet" })).toBeVisible();
    await expect(page.getByText("Nothing deposited yet")).toBeVisible();
  });

  await test.step("mint test tokens", async () => {
    await page.getByLabel("Test tokens").fill("10000");
    await page.getByRole("button", { name: "Mint", exact: true }).click();
    await approveInDrawer(page);
    await expectToast(page, "Minted 10,000 test mUSDC");
    expect((await readPosition(account.address)).wallet).toBe(10_000n * E18);
    // Guards the space after {apr}: Next's JSX compiler once dropped it ("12%APR"). See eslint.config.mjs.
    await expect(page.getByText(/start earning \d+(\.\d+)?% APR, paid from the vault’s funded reserve/)).toBeVisible();
  });

  await test.step("approve and deposit in one transaction", async () => {
    await page.getByLabel("Amount to deposit").fill("10000");
    await expect(page.getByText("Exact amount, same transaction")).toBeVisible();
    await page.getByRole("button", { name: "Approve and deposit" }).click();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
    await capture(page, "confirm-approve-and-deposit", { viewportOnly: true, keepOverlays: true });
    await approveInDrawer(page);
    await expectToast(page, "Deposited 10,000 mUSDC");
    const position = await readPosition(account.address);
    expect(position.principal).toBe(10_000n * E18);
    expect(position.allowance).toBe(0n);
    expect(position.wallet).toBe(0n);
    await expect(page.getByRole("heading", { name: "Your position", exact: true })).toBeVisible();
  });

  await test.step("validation explains a rejected amount before anything is signed", async () => {
    await page.getByLabel("Amount to deposit").fill("5");
    await expect(page.getByRole("alert").filter({ hasText: "You have 0.00 mUSDC in your wallet." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve and deposit" })).toBeDisabled();
    await page.getByLabel("Amount to deposit").fill("");
  });

  await capture(page, "dashboard-position", { viewportOnly: true });

  await test.step("start a Ghost Operator session", async () => {
    await page.getByRole("button", { name: "Start session" }).click();
    // localhost isn't a registered website, so InterwovenKit asks the user to acknowledge it.
    await page.getByRole("button", { name: "Ignore" }).click();
    await page.getByRole("button", { name: "Enable", exact: true }).click();
    await approveInDrawer(page);
    await expectToast(page, "Session started");
    await expect(page.locator("#ghost-operator").getByText("Active", { exact: true })).toBeVisible();

    // The chain holds a CallAuthorization for the vault alone (autoSignGrantPolicy in app/providers.tsx),
    // not InterwovenKit's default GenericAuthorization for MsgCall on every contract.
    const grants = await readGrants(initiaAddress);
    expect(grants.grants).toHaveLength(1);
    const { authorization } = grants.grants[0];
    expect(authorization["@type"]).toBe("/minievm.evm.v1.CallAuthorization");
    expect((authorization.contracts as string[]).map((contract) => contract.toLowerCase())).toEqual([env.vault.toLowerCase()]);
    expect((await readAllowances(initiaAddress)).allowances).toHaveLength(1);

    const panel = page.locator("#ghost-operator");
    await expect(panel.getByText("Limited to the vault contract")).toBeVisible();
    await expect(panel.getByText("Can call any contract as you")).toHaveCount(0);
    await expect(panel.getByText("Matches this browser’s session key")).toBeVisible();
    await expect(panel.getByText("Fee allowance pays only for MsgExec")).toBeVisible();
  });

  await test.step("the session key stays in memory, never in browser storage", async () => {
    const stored = await page.evaluate(async () => {
      const entries = (storage: Storage) => Object.keys(storage).map((key) => ({ key, value: storage.getItem(key) ?? "" }));
      const databases = (await indexedDB.databases()).map((database) => database.name ?? "");
      return { entries: [...entries(localStorage), ...entries(sessionStorage)], databases };
    });
    // With autoSignStorage="browser", InterwovenKit keeps the key in this IndexedDB database (encrypted,
    // "Stay connected") or as raw hex under interwovenkit:autosign:session:* in sessionStorage.
    expect(stored.databases).not.toContain("interwovenkit-autosign");
    for (const { key, value } of stored.entries) {
      expect(key).not.toMatch(/autosign:session/);
      expect(value).not.toMatch(/privateKey|ciphertext|wrappingKey/);
    }
  });

  await test.step("the session key compounds without the wallet", async () => {
    const before = await readPosition(account.address);
    await page.getByRole("switch", { name: "Compound automatically" }).click();
    await expectToast(page, /Ghost Operator compounded about/);
    const after = await readPosition(account.address);
    expect(after.rewardsEarned).toBeGreaterThan(before.rewardsEarned);
    expect(after.principal).toBeGreaterThan(before.principal);
    // The indexer shows the MsgExec the session key signed.
    await expect(page.locator("#ghost-operator").getByRole("cell", { name: "compound()" }).first()).toBeVisible({ timeout: 60_000 });
    await page.getByRole("switch", { name: "Compound automatically" }).click();
  });

  await capture(page, "ghost-operator-active", { selector: "#ghost-operator" });

  await test.step("end the session and check the chain revoked it", async () => {
    await page.getByRole("button", { name: "End session now" }).click();
    await approveInDrawer(page);
    await expectToast(page, "Session ended");
    expect((await readGrants(initiaAddress)).grants).toHaveLength(0);
    expect((await readAllowances(initiaAddress)).allowances).toHaveLength(0);
    await expect(page.locator("#ghost-operator").getByText("No active session")).toBeVisible();
  });

  await test.step("withdraw everything", async () => {
    await page.getByRole("tab", { name: "withdraw" }).click();
    await page.getByRole("button", { name: /Use the maximum/ }).click();
    await page.getByRole("button", { name: "Withdraw everything" }).click();
    await approveInDrawer(page);
    await expectToast(page, "Withdrew your whole position");
    const position = await readPosition(account.address);
    expect(position.principal).toBe(0n);
    expect(position.wallet).toBeGreaterThan(10_000n * E18);
    await expect(page.getByText("Nothing deposited yet")).toBeVisible();
  });

  await test.step("the ledger shows the user’s history", async () => {
    const ledger = page.getByRole("region", { name: "Ledger" });
    await expect(ledger.getByRole("cell", { name: "Withdrawal" }).first()).toBeVisible();
    await expect(ledger.getByRole("cell", { name: "Deposit" }).first()).toBeVisible();
  });

  expect(consoleErrors).toEqual([]);
});
