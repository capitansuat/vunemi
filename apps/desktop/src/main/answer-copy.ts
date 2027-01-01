import type { BrowserWindow, IpcMainInvokeEvent } from "electron";

/** Only the application frame can send plain text. Never expose a clipboard reader. */
export function writeAnswerClipboard(
  win: BrowserWindow | null,
  event: IpcMainInvokeEvent,
  value: unknown,
  write: (text: string) => void,
): void {
  if (!win || win.isDestroyed() || event.sender !== win.webContents ||
      !event.senderFrame || event.senderFrame !== win.webContents.mainFrame ||
      typeof value !== "string" || !value.length || value.includes("\0") || value.length > 8 * 1024 ** 2) {
    throw new Error("Invalid answer copy request");
  }
  write(value);
}
