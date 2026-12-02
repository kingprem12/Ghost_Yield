import type { Page } from "@playwright/test";
import { isHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/**
 * Injects an EIP-1193 wallet into the page and announces it over EIP-6963, the same way a
 * browser extension does, so the app and InterwovenKit run unmodified.
 *
 * The private key never enters the page: signing requests are forwarded to this Node process
 * through Playwright's exposeFunction, and only signatures go back. The key is generated per
 * test run and only ever holds local test-chain funds.
 */
export async function installTestWallet(page: Page, privateKey: Hex) {
  const account = privateKeyToAccount(privateKey);

  await page.exposeFunction("__ghostYieldTestWalletSign", async (message: string) =>
    account.signMessage({ message: isHex(message) ? { raw: message } : message }),
  );

  await page.addInitScript(
    ({ address }) => {
      type Listener = (...args: unknown[]) => void;
      const listeners = new Map<string, Set<Listener>>();
      let chainId = "0x1";
      const emit = (event: string, ...args: unknown[]) => listeners.get(event)?.forEach((listener) => listener(...args));
      const sign = (window as unknown as { __ghostYieldTestWalletSign: (message: string) => Promise<string> }).__ghostYieldTestWalletSign;

      // Like a real extension, the wallet reveals no accounts until the site has been approved
      // (eth_requestAccounts). The approval lasts for the tab, so a reload stays connected.
      const AUTH_KEY = "ghost-yield-test-wallet:authorized";
      const isAuthorized = () => sessionStorage.getItem(AUTH_KEY) === "1";
      const authorize = () => {
        if (isAuthorized()) return;
        sessionStorage.setItem(AUTH_KEY, "1");
        emit("accountsChanged", [address]);
      };

      const provider = {
        isGhostYieldTestWallet: true,
        async request({ method, params }: { method: string; params?: unknown[] }) {
          switch (method) {
            case "eth_requestAccounts":
              authorize();
              return [address];
            case "eth_accounts":
              return isAuthorized() ? [address] : [];
            case "eth_chainId":
              return chainId;
            case "net_version":
              return String(parseInt(chainId, 16));
            case "personal_sign":
              return sign(String(params?.[0] ?? ""));
            case "wallet_switchEthereumChain":
              chainId = (params?.[0] as { chainId: string }).chainId;
              emit("chainChanged", chainId);
              return null;
            case "wallet_addEthereumChain":
              return null;
            case "wallet_revokePermissions":
              sessionStorage.removeItem(AUTH_KEY);
              emit("accountsChanged", []);
              return null;
            case "wallet_requestPermissions":
              authorize();
              return [{ parentCapability: "eth_accounts" }];
            case "wallet_getPermissions":
              return isAuthorized() ? [{ parentCapability: "eth_accounts" }] : [];
            default:
              throw Object.assign(new Error(`Test wallet does not support ${method}`), { code: 4200 });
          }
        },
        on(event: string, listener: Listener) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)?.add(listener);
        },
        removeListener(event: string, listener: Listener) {
          listeners.get(event)?.delete(listener);
        },
      };

      const info = {
        uuid: "6f1b2c4e-5d0a-4f43-9a52-7e7c1b9d0e11",
        name: "Ghost Yield Test Wallet",
        icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iOCIgZmlsbD0iIzE3MjAxYyIvPjwvc3ZnPg==",
        rdns: "dev.ghostyield.testwallet",
      };
      const announce = () =>
        window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
      window.addEventListener("eip6963:requestProvider", announce);
      announce();
    },
    { address: account.address },
  );

  return account;
}
