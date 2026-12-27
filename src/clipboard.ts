import { copyTextToClipboard } from "#/utils/clipboard/clipboard-text";
import { readClipboardMedia } from "#/utils/clipboard/clipboard-image";
import type { Photo } from "./model.ts";

export const clipboard = {
  async copy(text: string) {
    const method = await copyTextToClipboard(text);
    return method === "osc52" ? "已请求终端复制" : "已复制";
  },
  async image(): Promise<Photo> {
    if (
      process.env.SSH_CONNECTION ||
      process.env.SSH_TTY ||
      process.env.SSH_CLIENT ||
      process.env.MOSH_CONNECTION
    )
      throw Error(
        "远程终端无法访问本机截图。请在本机运行 TUI 并连接远程主机。",
      );
    const media = await readClipboardMedia();
    if (!media || media.kind !== "image")
      throw Error("剪贴板里没有可读取的图片");
    return {
      data: Buffer.from(media.bytes).toString("base64"),
      mimeType: media.mimeType,
    };
  },
};
