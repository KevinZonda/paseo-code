import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Git installs need prepare. Registry installs ship a ready-to-run CLI.
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
delete pkg.scripts;
delete pkg.devDependencies;
const destination = resolve(".cache");
mkdirSync(destination, { recursive: true });
const stage = mkdtempSync(join(tmpdir(), "paseo-code-pack-"));
try {
  for (const file of ["dist", "LICENSE", "README.md", "README.zh-CN.md"]) {
    cpSync(file, join(stage, file), { recursive: true });
  }
  writeFileSync(join(stage, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  execFileSync(
    process.execPath,
    [process.env.npm_execpath, "pack", "--pack-destination", destination],
    { cwd: stage, stdio: "inherit" },
  );
} finally {
  rmSync(stage, { recursive: true, force: true });
}
