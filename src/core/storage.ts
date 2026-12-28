import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { getDataDir } from "../adapters/environment.ts";

export function load<T>(path: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    return schema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw Error("Cannot read settings: " + path);
  }
}
export function save(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const profile = z.object({
  model: z.string().optional(),
  pinned: z.array(z.string()),
  favorites: z.array(z.string()),
});
const draft = z.object({ text: z.string(), history: z.array(z.string()) });

export class SessionStore {
  private root: string;
  constructor(server: string) {
    this.root = join(getDataDir(), "sessions", hash(server));
  }
  private profile() {
    return load(join(this.root, "index.json"), profile, {
      pinned: [],
      favorites: [],
    });
  }
  get model() {
    return this.profile().model;
  }
  remember(model: string) {
    const state = this.profile();
    if (state.model !== model)
      save(join(this.root, "index.json"), { ...state, model });
  }
  ids(group: "pinned" | "favorites") {
    return this.profile()[group];
  }
  toggle(id: string, group: "pinned" | "favorites") {
    const state = this.profile(),
      ids = state[group],
      add = !ids.includes(id);
    state[group] = add ? [id, ...ids] : ids.filter((v) => v !== id);
    save(join(this.root, "index.json"), state);
    return add;
  }
  private path(id: string) {
    return join(this.root, hash(id) + ".json");
  }
  get savesText() {
    return process.env.PASEO_TUI_NO_HISTORY !== "1";
  }
  read(id: string) {
    if (!this.savesText) return { text: "", history: [] };
    return load(this.path(id), draft, { text: "", history: [] });
  }
  write(id: string, text: string, history: readonly string[]) {
    if (!this.savesText) return;
    const entries = history
      .filter((s) => !s.startsWith("!") && s.length <= 16384)
      .slice(0, 100);
    save(this.path(id), { text, history: entries });
  }
}
