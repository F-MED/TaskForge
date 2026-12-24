import { defineConfig } from "vitest/config";
export default defineConfig({
  server: { proxy: { "/api": "http://127.0.0.1:8080" } },
  test: {
    environment: "jsdom",
    include: ["client/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      include: ["client/**/*.tsx", "client/**/*.ts"],
      exclude: ["client/**/*.test.tsx"],
      reporter: ["text", "json-summary", "html"],
      thresholds: { lines: 95, statements: 95, functions: 95, branches: 90 },
    },
  },
});
