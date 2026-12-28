import { getImageDimensions } from "@moonshot-ai/pi-tui";
import { directory } from "./selection.ts";
import { Prompt } from "../ui/editor.ts";
import type { Composer, TUIState } from "../ui/kimi.ts";
import type { Host, Photo } from "./model.ts";
import type { PermissionMode } from "./permissions.ts";

export interface SessionPreset {
  cwd: string;
  model?: string;
  title?: string;
  thinkingOptionId?: string;
  mode?: PermissionMode;
  yolo?: boolean;
}

export interface Draft {
  editor: Prompt;
  photos: { placeholder: string; id: number; image: Photo }[];
  busy: boolean;
  preset?: SessionPreset;
}
export interface FirstPrompt {
  text: string;
  draft: Draft;
  input: string;
}

export class Drafts {
  private drafts = new Map<string, Draft>();
  private draftKey = "startup";
  private savedDraft = "";
  private saveTimer?: NodeJS.Timeout;
  private closed = false;
  constructor(
    private editor: Composer,
    private state: Pick<TUIState, "imageStore" | "promptHistory">,
    private host: Pick<Host, "store">,
    private error: (e: unknown) => void,
  ) {
    this.current.editor.attach(editor);
    const changed = editor.onChange;
    editor.onChange = (text) => {
      changed?.call(editor, text);
      clearTimeout(this.saveTimer);
      if (
        this.host.store?.savesText &&
        !this.closed &&
        this.draftKey !== "startup"
      )
        this.saveTimer = setTimeout(() => this.persist(), 400);
    };
  }
  get current() {
    let draft = this.drafts.get(this.draftKey);
    if (!draft) {
      const id = this.draftKey;
      draft = { editor: new Prompt(), photos: [], busy: false };
      this.drafts.set(id, draft);
    }
    return draft;
  }
  private snapshot() {
    let text = this.editor.getExpandedText();
    for (const photo of this.current.photos)
      text = text.replaceAll(photo.placeholder, "");
    return { text, history: this.state.promptHistory.entries };
  }
  persist() {
    clearTimeout(this.saveTimer);
    if (!this.host.store?.savesText || this.draftKey === "startup") return;
    try {
      const state = this.snapshot(),
        key = JSON.stringify(state);
      if (this.savedDraft === key) return;
      this.host.store.write(this.draftKey, state.text, state.history);
      this.savedDraft = key;
    } catch (e) {
      this.error(e);
    }
  }

  select(id: string, cwd: string) {
    this.persist();
    this.current.editor.detach(this.editor, this.state.promptHistory.entries);
    this.draftKey = id ? "agent:" + id : "cwd:" + directory(cwd);
    const first = !this.drafts.has(this.draftKey);
    this.current.editor.attach(this.editor);
    if (first && this.host.store) {
      try {
        const saved = this.host.store.read(this.draftKey);
        for (const entry of saved.history.reverse())
          this.editor.addToHistory(entry);
        this.editor.setText(saved.text);
      } catch (e) {
        this.error(e);
      }
    }
    this.savedDraft = JSON.stringify(this.snapshot());
  }
  attach(d: Draft, image: Photo) {
    const size = getImageDimensions(image.data, image.mimeType);
    const media = this.state.imageStore.addImage(
      Buffer.from(image.data, "base64"),
      image.mimeType,
      size?.widthPx ?? 0,
      size?.heightPx ?? 0,
    );
    d.photos.push({ id: media.id, placeholder: media.placeholder, image });
    if (d === this.current)
      this.editor.insertTextAtCursor(media.placeholder + " ");
    else d.editor.append(media.placeholder + " ");
  }
  prepare(input: string) {
    const d = this.current;
    const photos = d.photos.filter((p) => input.includes(p.placeholder));
    for (const p of d.photos)
      if (!photos.includes(p)) this.state.imageStore.remove(p.id);
    d.photos = photos;
    const raw = photos
      .reduce((text, p) => text.replaceAll(p.placeholder, ""), input)
      .trim();

    return { raw, photos };
  }
  clearImages(d: Draft) {
    this.state.imageStore.removeMany(d.photos.map((p) => p.id));
    d.photos = [];
  }

  unsaved() {
    return [...this.drafts.values()].some(
      (d) =>
        d.busy ||
        d.photos.length ||
        (!this.host.store?.savesText && d.editor.getText()),
    );
  }

  close() {
    this.closed = true;
    this.persist();
    this.state.imageStore.clear();
  }
}
