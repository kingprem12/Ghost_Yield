import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTRACTS, readArtifactAbi, renderAbiModule } from "../../scripts/sync-abi.mjs";

const artifactsBuilt = existsSync(join(__dirname, "..", "..", "..", "ghost-yield-contract", "out", "GhostYieldVault.sol", "GhostYieldVault.json"));

// Needs the Foundry build output; Vitest reports the suite as skipped when it is missing.
describe.skipIf(!artifactsBuilt)("generated ABIs match the compiled contracts (run forge build first)", () => {
  it.each(CONTRACTS)("lib/abi/$file is up to date with $name", ({ name, exportName, file }) => {
    const committed = readFileSync(join(__dirname, file), "utf8");
    expect(committed, "Run `npm run sync-abi` after changing the contracts.").toBe(renderAbiModule(name, exportName, readArtifactAbi(name)));
  });
});
