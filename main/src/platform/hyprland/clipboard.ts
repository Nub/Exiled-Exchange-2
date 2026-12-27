import { execFileSync } from "node:child_process";

const TIMEOUT_MS = 300;

// Electron runs under XWayland, whose clipboard is only synced with Wayland
// while an X11 window has focus. Game is not one of them.
export const waylandClipboard = {
  readText(): string {
    try {
      return execFileSync("wl-paste", ["--no-newline", "--type", "text"], {
        encoding: "utf8",
        timeout: TIMEOUT_MS,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      // empty clipboard, or has no text
      return "";
    }
  },
  writeText(text: string) {
    try {
      execFileSync("wl-copy", ["--type", "text/plain;charset=utf-8"], {
        input: text,
        timeout: TIMEOUT_MS,
        stdio: ["pipe", "ignore", "ignore"],
      });
    } catch (e) {
      console.error(`[Hyprland] wl-copy: ${(e as Error).message}`);
    }
  },
};
