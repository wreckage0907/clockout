import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    globalSetup: ["test/setup/build.ts"],
    // The review screen's tests draw a full screen per key press: 2 s alone, past the default 5 s
    // when the whole suite keeps every core busy.
    testTimeout: 20_000,
    // Every source file, so ones no test loads show up as uncovered instead of missing.
    coverage: { include: ["src/**/*.{ts,tsx}"] },
  },
});
