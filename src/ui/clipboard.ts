import { tr } from "../core/locale.ts";
import { copyTextToClipboard } from "#/utils/clipboard/clipboard-text";
import { readClipboardMedia } from "#/utils/clipboard/clipboard-image";
import type { Photo } from "../core/model.ts";

export const clipboard = {
  async copy(text: string) {
    const method = await copyTextToClipboard(text);
    return method === "osc52"
      ? tr("已请求终端复制", "Requested clipboard copy")
      : tr("已复制", "Copied");
  },
  async image(): Promise<Photo> {
    if (
      process.env.SSH_CONNECTION ||
      process.env.SSH_TTY ||
      process.env.SSH_CLIENT ||
      process.env.MOSH_CONNECTION
    )
      throw Error(
        tr(
          "远程终端无法访问本机截图。请在本机运行 TUI 并连接远程主机。",
          "Run the TUI locally to paste screenshots into a remote session.",
        ),
      );
    const media = await readClipboardMedia();
    if (!media || media.kind !== "image")
      throw Error(
        tr("剪贴板里没有可读取的图片", "No supported image on the clipboard"),
      );
    return {
      data: Buffer.from(media.bytes).toString("base64"),
      mimeType: media.mimeType,
    };
  },
};
