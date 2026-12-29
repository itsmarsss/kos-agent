import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/dist.next/**", "**/dist.old/**", "**/node_modules/**", "bench-out/**"] },
  ...tseslint.configs.recommended,
  {
    rules: {
      // Allow intentionally-unused params/vars marked with a leading underscore
      // (common for interface implementations that ignore some arguments).
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    // A DevTools port a test picks can be another test's, and it then drives that test's Chrome.
    files: ["packages/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...["Literal[value=/^--remote-debugging-port=(?!0$)/]", "TemplateElement[value.raw=/--remote-debugging-port/]"].map((selector) => ({
          selector,
          message: "Start a test's Chrome with startChrome (@kos/shared/testing): it picks its own DevTools port.",
        })),
      ],
    },
  },
);
