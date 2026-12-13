// ESLint for the TypeScript: the recommended JavaScript rules, typescript-eslint's
// strict and stylistic rules with type information from tsconfig.json, and
// vitest's for the tests.
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import vitest from "@vitest/eslint-plugin";

export default defineConfig(
  { ignores: ["node_modules/**", "tests/docker/.tmp/**"] },
  {
    files: ["**/*.ts"],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked
    ],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname }
    },
    rules: {
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }]
    }
  },
  {
    files: ["tests/**/*.test.ts"],
    plugins: { vitest },
    rules: {
      ...vitest.configs.recommended.rules,
      // vitest's expect takes a failure message as its second argument.
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
      // A suite's setup asserts on what it starts, so a failure names the cause.
      "vitest/no-standalone-expect": [
        "error",
        { additionalTestBlockFunctions: ["beforeAll", "afterAll"] }
      ]
    }
  }
);
