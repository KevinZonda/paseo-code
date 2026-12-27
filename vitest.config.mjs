import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
export default defineConfig({
  resolve: {
    alias: {
      "@moonshot-ai/testkit/fixtures": resolve(
        "vendor/kimi/packages/testkit/src/fixtures/media.ts",
      ),
      "#/native/native-require": resolve("src/adapters/native.ts"),
      "#/tui/i18n": resolve("src/adapters/i18n.ts"),
      "#/utils": resolve("vendor/kimi/apps/kimi-code/src/utils"),
      "@moonshot-ai/pi-tui": resolve(
        "vendor/kimi/packages/pi-tui/src/index.ts",
      ),
    },
  },
  test: {
    include: ["vendor/kimi/apps/kimi-code/test/utils/clipboard/*.test.ts"],
  },
});
