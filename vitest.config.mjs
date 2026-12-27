import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
export default defineConfig({
  resolve: {
    alias: {
      "@moonshot-ai/testkit/fixtures": resolve(
        "vendor/kimi/packages/testkit/src/fixtures/media.ts",
      ),
      "#/native/native-require": resolve("src/adapters/native.ts"),
      "#/constant": resolve("vendor/kimi/apps/kimi-code/src/constant"),
      "#/tui": resolve("vendor/kimi/apps/kimi-code/src/tui"),
      "#/early-input": resolve("vendor/kimi/apps/kimi-code/src/early-input"),
      "#/utils/paths": resolve("tests/kimi-paths.ts"),
      "#/utils": resolve("vendor/kimi/apps/kimi-code/src/utils"),
      "@moonshot-ai/pi-tui": resolve(
        "vendor/kimi/packages/pi-tui/src/index.ts",
      ),
    },
  },
  test: {
    include: [
      "vendor/kimi/apps/kimi-code/test/tui/theme/*.test.ts",
      "vendor/kimi/apps/kimi-code/test/utils/clipboard/*.test.ts",
    ],
  },
});
