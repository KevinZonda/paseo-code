import { build } from "esbuild";
import { cpSync, chmodSync, readFileSync } from "node:fs";
const { dependencies, optionalDependencies } = JSON.parse(
  readFileSync("package.json", "utf8"),
);
const outfile = "dist/paseo-code.mjs";
await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outfile,
  banner: {
    js: `#!/usr/bin/env node
// Paseo Code — SPDX-License-Identifier: GPL-3.0-only
// Source: https://github.com/KevinZonda/paseo-code
// See LICENSE, LICENSE.kimi and LICENSE.pi-tui for license terms and notices.`,
  },
  external: [
    ...Object.keys(dependencies),
    ...Object.keys(optionalDependencies),
  ],
  tsconfig: "tsconfig.json",
});
chmodSync(outfile, 0o755);
cpSync("vendor/kimi/packages/pi-tui/native", "dist/native", {
  recursive: true,
});
cpSync("LICENSE", "dist/LICENSE");
cpSync("vendor/kimi/LICENSE", "dist/LICENSE.kimi");
cpSync("vendor/kimi/packages/pi-tui/LICENSE", "dist/LICENSE.pi-tui");
