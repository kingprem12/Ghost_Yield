import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.tsx"],
    rules: {
      // Next's SWC JSX transform drops the leading space of a multi-line JSX text that contains an
      // HTML entity: "{apr} APR, paid from the vault&apos;s reserve" rendered as "12%APR, paid".
      // Write the character itself instead (’ for an apostrophe).
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXText[raw=/&(#\\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/]",
          message: "Use the character itself (’ “ ” & …) instead of an HTML entity in JSX text; SWC can drop the space before it.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
