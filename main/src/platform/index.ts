import { execFileSync } from "node:child_process";
import {
  app,
  clipboard as electronClipboard,
  globalShortcut,
  screen,
} from "electron";
import type { Clipboard, Point, Rectangle } from "electron";
import { OverlayController } from "electron-overlay-window";
import { uIOhook } from "uiohook-napi";
import { KeyToElectron } from "../../../ipc/KeyToCode";
import { cropImageFraction, type ImageData } from "../vision/utils";
import { waylandClipboard } from "./hyprland/clipboard";
import { HyprlandInput } from "./hyprland/Input";
import { HyprlandIpc } from "./hyprland/Ipc";
import { HyprlandOverlayController } from "./hyprland/OverlayController";

export type TextClipboard = Pick<Clipboard, "readText" | "writeText">;

const hyprland = createHyprland();

export const isHyprland = hyprland !== undefined;

export const overlayController = (hyprland?.overlay ??
  OverlayController) as typeof OverlayController;

export const input = (hyprland?.input ?? uIOhook) as typeof uIOhook;

export const clipboard: TextClipboard = hyprland
  ? waylandClipboard
  : electronClipboard;

/** Must be called before app is ready. */
export function setupPlatform() {
  if (!hyprland) return;

  try {
    // XWayland windows are not scaled by compositor with this option
    if (
      hyprctl<{ bool?: boolean }>("getoption", "xwayland:force_zero_scaling")
        .bool &&
      !app.commandLine.hasSwitch("force-device-scale-factor")
    ) {
      const monitors =
        hyprctl<Array<{ scale: number; focused: boolean }>>("monitors");
      const scale = monitors.find((monitor) => monitor.focused)?.scale ?? 1;
      app.commandLine.appendSwitch("force-device-scale-factor", String(scale));
    }
  } catch (e) {
    console.error(`[Hyprland] UI scale: ${(e as Error).message}`);
  }
  app.on("will-quit", () => {
    hyprland.ipc.evalSync("if _G.__ee2 then _G.__ee2.clear() end");
  });
}

export function startPlatform() {
  if (hyprland) {
    hyprland.ipc.start();
  } else {
    uIOhook.start();
  }
}

export function registerShortcut(
  shortcut: string,
  cb: (cursor: Point) => void,
): boolean {
  if (hyprland) return hyprland.input.registerShortcut(shortcut, cb);
  return globalShortcut.register(shortcutToElectron(shortcut), () => {
    cb(screen.getCursorScreenPoint());
  });
}

export function unregisterShortcut(shortcut: string) {
  if (hyprland) hyprland.input.unregisterShortcut(shortcut);
  else globalShortcut.unregister(shortcutToElectron(shortcut));
}

export function unregisterShortcuts() {
  if (hyprland) hyprland.input.unregisterShortcuts();
  else globalShortcut.unregisterAll();
}

/** @param region fractions (0..1) of the game window */
export async function captureGameRegion(region: Rectangle): Promise<ImageData> {
  if (hyprland) return await hyprland.overlay.captureRegion(region);
  if (process.platform !== "win32") {
    throw new Error("Screen capture is supported on Windows and Hyprland only");
  }
  const { width, height } = OverlayController.targetBounds;
  const data = OverlayController.screenshot();
  return cropImageFraction({ width, height, data }, region);
}

export function setWheelEnabled(isEnabled: boolean) {
  hyprland?.input.setWheelEnabled(isEnabled);
}

function createHyprland() {
  const signature = process.env.HYPRLAND_INSTANCE_SIGNATURE;
  if (
    process.platform !== "linux" ||
    !signature ||
    process.argv.includes("--no-hyprland")
  ) {
    return undefined;
  }
  try {
    // Requires Lua config, and `is_key_down` that was added in Hyprland 0.56
    const response = execFileSync(
      "hyprctl",
      ["eval", "local _ = assert(hl.is_key_down)"],
      { encoding: "utf8", timeout: 1000 },
    );
    if (response.trim() !== "ok") return undefined;
  } catch {
    return undefined;
  }
  const ipc = new HyprlandIpc(signature);
  const overlay = new HyprlandOverlayController(ipc);
  return { ipc, overlay, input: new HyprlandInput(ipc, overlay) };
}

function hyprctl<T>(...args: string[]): T {
  return JSON.parse(
    execFileSync("hyprctl", ["-j", ...args], {
      encoding: "utf8",
      timeout: 1000,
    }),
  ) as T;
}

function shortcutToElectron(shortcut: string) {
  return shortcut
    .split(" + ")
    .map((k) => KeyToElectron[k as keyof typeof KeyToElectron])
    .join("+");
}
