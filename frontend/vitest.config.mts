import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Dates and times in the tests are written in UTC.
process.env.TZ = "UTC";

export default defineConfig({
  resolve: {
    alias: [{ find: /^@\//, replacement: fileURLToPath(new URL("./", import.meta.url)) }],
  },
  test: {
    restoreMocks: true,
    projects: [
      // Amounts, validation, ledger replay, grant parsing: plain functions, no DOM.
      { extends: true, test: { name: "unit", environment: "node", include: ["lib/**/*.test.ts"] } },
      // Components and hooks, rendered with Testing Library.
      {
        extends: true,
        test: { name: "dom", environment: "jsdom", include: ["{components,hooks,app}/**/*.test.tsx"], setupFiles: ["./test/setup.ts"] },
      },
    ],
  },
});
