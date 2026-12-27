import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  cpSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";

const commit = "b506685ad271c87f06a9d42edb4d901675ee0e8b";
const sha256 =
  "9549ec1cfd7161d295a52012bf53e45ecf9bdbe3c4eecb6b0a926481e93f40b2";
const files = [
  "LICENSE",
  "packages/pi-tui",
  ...[
    "tui-state.ts",
    "tui-renderer.ts",
    "easter-eggs/dance.ts",
    "commands/skills.ts",
    "commands/types.ts",
    "commands/parse.ts",
    "commands/experimental-flags.ts",
    "components",
    "theme",
    "constant",
    "utils",
    "config.ts",
    "types.ts",
    "i18n.ts",
    "reverse-rpc/types.ts",
  ].map((p) => "apps/kimi-code/src/tui/" + p),
  "apps/kimi-code/src/utils/git/git-status.ts",
  "apps/kimi-code/src/utils/open-url.ts",
  "apps/kimi-code/src/utils/terminal-hyperlink.ts",
  "apps/kimi-code/src/utils/experimental-features.ts",
  "apps/kimi-code/src/early-input/slot.ts",
  "apps/kimi-code/src/constant/terminal.ts",
  "apps/kimi-code/src/utils/usage/usage-format.ts",
  "apps/kimi-code/test/tui/theme",
  "apps/kimi-code/src/utils/clipboard",
  "apps/kimi-code/src/utils/image/image-mime.ts",
  "apps/kimi-code/src/utils/process/resolve-command.ts",
  "apps/kimi-code/test/utils/clipboard",
  "packages/testkit/src/fixtures/media.ts",
];
const dest = "vendor/kimi";
const hash = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
function manifest(root, dir = "") {
  const result = {};
  for (const file of readdirSync(join(root, dir), { withFileTypes: true })) {
    const name = dir ? dir + "/" + file.name : file.name;
    if (file.isDirectory()) Object.assign(result, manifest(root, name));
    else if (file.isFile()) result[name] = hash(join(root, name));
    else throw Error("Unexpected file: " + name);
  }
  return result;
}
const lock = "vendor/kimi.lock.json";
if (existsSync(dest)) {
  const old = JSON.parse(readFileSync(lock, "utf8"));
  const actual = manifest(dest);
  if (
    Object.keys(actual).length !== Object.keys(old.files).length ||
    Object.keys(actual).some((f) => actual[f] !== old.files[f])
  )
    throw Error("Local vendor changes detected. Save patches before syncing.");
  if (
    old.commit === commit &&
    old.sha256 === sha256 &&
    JSON.stringify(old.paths) === JSON.stringify(files)
  ) {
    console.log("Kimi sources verified: " + commit);
    process.exit(0);
  }
}
mkdirSync(".cache", { recursive: true });
const archive = ".cache/kimi.tar.gz";
if (!existsSync(archive) || hash(archive) !== sha256)
  execFileSync("curl", [
    "-fsSL",
    "--retry",
    "2",
    "https://codeload.github.com/MoonshotAI/kimi-code/tar.gz/" + commit,
    "-o",
    archive,
  ]);
if (hash(archive) !== sha256) throw Error("Kimi archive checksum mismatch");
const tmp = mkdtempSync(".cache/import-");
try {
  execFileSync("tar", [
    "-xzf",
    archive,
    "-C",
    tmp,
    "--strip-components",
    "1",
    ...files.map((f) => "kimi-code-" + commit + "/" + f),
  ]);
  const info = { commit, sha256, paths: files, files: manifest(tmp) };
  if (existsSync(dest)) rmSync(dest, { recursive: true });
  cpSync(tmp, dest, { recursive: true });
  writeFileSync(lock, JSON.stringify(info, null, 2) + "\n");
  console.log(
    "Imported " + Object.keys(info.files).length + " files at " + commit,
  );
} finally {
  rmSync(tmp, { recursive: true });
}
