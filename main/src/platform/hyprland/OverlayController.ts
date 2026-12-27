import { EventEmitter } from "node:events";
import type { BrowserWindow, Point, Rectangle } from "electron";
import type { ImageData } from "../../vision/utils";
import { captureScreen } from "./capture";
import { OVERLAY_TITLE, type HyprlandIpc } from "./Ipc";

const REFRESH_DEBOUNCE_MS = 10;
// Hyprland has no event for resized windows
const REFRESH_INTERVAL_MS = 1000;
const ACTIVATION_TIMEOUT_MS = 500;

const LUA_WINDOW_RULE = `hl.window_rule({
  name = "ee2-overlay",
  match = { title = "^(${OVERLAY_TITLE})$", xwayland = true },
  float = true, no_initial_focus = true, no_focus = true,
  border_size = 0, rounding = 0,
  no_blur = true, no_shadow = true, no_anim = true, no_dim = true,
  opacity = "1.0 override 1.0 override 1.0 override",
})`;

interface HyprlandWorkspace {
  // Named and special workspaces have none, or a negative one in old versions
  id?: number;
  name: string;
  address?: string;
}

interface HyprlandClient {
  address: string;
  title: string;
  mapped: boolean;
  xwayland: boolean;
  at: [number, number];
  size: [number, number];
  workspace: HyprlandWorkspace;
  allowedOverFullscreen: boolean;
}

function toWorkspaceSelector({ id, name, address = name }: HyprlandWorkspace) {
  if (id !== undefined && id > 0) return String(id);
  return address.startsWith("special:") ? address : `name:${address}`;
}

function isSameWorkspace(a: HyprlandWorkspace, b: HyprlandWorkspace) {
  return toWorkspaceSelector(a) === toWorkspaceSelector(b);
}

function toLuaString(text: string) {
  return `"${text.replace(/["\\]/g, "\\$&")}"`;
}

/**
 * Same interface as `OverlayController` from `electron-overlay-window`, which
 * can only see X11 windows. Overlay itself is still an XWayland window.
 */
export class HyprlandOverlayController {
  readonly events = new EventEmitter();
  private window?: BrowserWindow;
  private targetTitle?: string;
  private target?: HyprlandClient;
  private overlay?: HyprlandClient;
  private targetHasFocus = false;
  private focusNext?: "overlay" | "target";
  private isActivationPending = false;
  private isInteractable = false;
  private activatedAt = 0;
  private refreshTimer?: NodeJS.Timeout;
  private isRefreshing = false;
  private isStale = false;
  private raisedAddress?: string;

  constructor(private ipc: HyprlandIpc) {
    ipc.on("ready", () => {
      ipc.eval(LUA_WINDOW_RULE);
      this.scheduleRefresh();
    });
    ipc.on("windows-changed", () => {
      this.scheduleRefresh();
    });
  }

  get targetAddress() {
    return this.target?.address;
  }

  /** In DIP, same coordinate space as `window.screenX` in renderer. */
  get targetBounds(): Rectangle {
    return (
      this.window?.getContentBounds() ?? {
        x: this.target?.at[0] ?? 0,
        y: this.target?.at[1] ?? 0,
        width: this.target?.size[0] ?? 0,
        height: this.target?.size[1] ?? 0,
      }
    );
  }

  /** Compositor's layout and XWayland can have different scale and origin. */
  toDipPoint(point: Point): Point {
    if (!this.target) return point;
    const { at, size } = this.target;
    const bounds = this.targetBounds;
    return {
      x: Math.round(bounds.x + ((point.x - at[0]) / size[0]) * bounds.width),
      y: Math.round(bounds.y + ((point.y - at[1]) / size[1]) * bounds.height),
    };
  }

  attachByTitle(window: BrowserWindow | undefined, title: string) {
    this.window = window;
    this.targetTitle = title;
    window?.setIgnoreMouseEvents(true);
    setInterval(() => {
      if (this.target) this.scheduleRefresh();
    }, REFRESH_INTERVAL_MS);
    this.scheduleRefresh();
  }

  activateOverlay() {
    this.focusNext = "overlay";
    this.activatedAt = Date.now();
    this.setInteractable(true);
    // Overlay that was hidden until now is not known to compositor yet
    this.isActivationPending = !this.overlay;
    if (this.overlay) this.focus(this.overlay);
    else this.scheduleRefresh();
  }

  focusTarget() {
    this.focusNext = "target";
    this.isActivationPending = false;
    this.setInteractable(false);
    if (this.target) this.focus(this.target);
  }

  screenshot(): Buffer {
    throw new Error("Not supported on Hyprland");
  }

  /** @param region fractions (0..1) of the game window */
  async captureRegion(region: Rectangle): Promise<ImageData> {
    if (!this.target) throw new Error("Game window not found");
    const { at, size } = this.target;
    const x = Math.round(size[0] * region.x);
    const y = Math.round(size[1] * region.y);
    return await captureScreen({
      x: at[0] + x,
      y: at[1] + y,
      width: Math.min(size[0] - x, Math.round(size[0] * region.width)),
      height: Math.min(size[1] - y, Math.round(size[1] * region.height)),
    });
  }

  // Hyprland doesn't respect input shape set by `setIgnoreMouseEvents`,
  // without `no_focus` overlay would steal all clicks from the game.
  private async setInteractable(isInteractable: boolean) {
    this.isInteractable = isInteractable;
    this.window?.setIgnoreMouseEvents(!isInteractable);
    if (!this.overlay) return;
    await this.ipc.eval(
      `hl.dispatch(hl.dsp.window.set_prop({ prop = "no_focus", value = "${isInteractable ? 0 : 1}", window = "address:${this.overlay.address}" }))`,
    );
  }

  // Hyprland remembers the property while the window is hidden, when we can't
  // change it. If it is wrong, invisible overlay takes the mouse from the game.
  private async syncInteractable() {
    if (!this.overlay) return;
    const prop = await this.ipc.requestJson<{ no_focus: boolean }>(
      `getprop address:${this.overlay.address} no_focus`,
    );
    if (prop.no_focus === this.isInteractable) {
      await this.setInteractable(this.isInteractable);
    }
  }

  private async hideOverlay() {
    await this.setInteractable(false);
    // could have been activated in the meantime
    if (!this.isInteractable) this.window?.hide();
  }

  private focus(client: HyprlandClient) {
    // Focusing a window moves the cursor to its center, put it back
    this.ipc.eval(`
      local p = hl.get_cursor_pos()
      hl.dispatch(hl.dsp.focus({ window = "address:${client.address}" }))
      hl.dispatch(hl.dsp.cursor.move({ x = p.x, y = p.y }))`);
  }

  private scheduleRefresh() {
    if (!this.targetTitle) return;
    if (this.isRefreshing) {
      this.isStale = true;
      return;
    }
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(async () => {
      this.refreshTimer = undefined;
      this.isRefreshing = true;
      try {
        await this.refresh();
      } catch (e) {
        console.error(`[Hyprland] ${(e as Error).message}`);
      }
      this.isRefreshing = false;
      if (this.isStale) {
        this.isStale = false;
        this.scheduleRefresh();
      }
    }, REFRESH_DEBOUNCE_MS);
  }

  private async refresh() {
    const [clients, active] = await Promise.all([
      this.ipc.requestJson<HyprlandClient[]>("clients"),
      this.ipc.requestJson<Partial<HyprlandClient>>("activewindow"),
    ]);
    const hadTarget = this.target !== undefined;
    this.target =
      clients.find((c) => c.address === this.target?.address) ??
      clients.find((c) => c.mapped && c.title === this.targetTitle);
    this.overlay = clients.find(
      (c) => c.mapped && c.xwayland && c.title === OVERLAY_TITLE,
    );

    if (!this.overlay) this.raisedAddress = undefined;

    if (!this.target) {
      this.isActivationPending = false;
      if (hadTarget) {
        this.targetHasFocus = false;
        await this.hideOverlay();
        this.events.emit("blur");
        this.events.emit("detach");
      }
      return;
    }

    if (!hadTarget) {
      this.window?.showInactive();
      this.events.emit("attach", { hasAccess: undefined });
    }
    this.syncBounds();

    const hasFocus = active.address === this.target.address;
    if (hasFocus && this.focusNext === "target") this.focusNext = undefined;
    const isActivationLost =
      this.isInteractable &&
      Date.now() - this.activatedAt > ACTIVATION_TIMEOUT_MS;
    const isOverlayActive =
      this.overlay !== undefined && active.address === this.overlay.address;
    if (hasFocus && (!this.targetHasFocus || isActivationLost)) {
      this.targetHasFocus = true;
      this.focusNext = undefined;
      this.isActivationPending = false;
      this.setInteractable(false);
      this.window?.showInactive();
      this.events.emit("focus");
    } else if (isOverlayActive && !this.isInteractable) {
      // It took focus on its own
      this.focus(this.target);
    } else if (!hasFocus) {
      if (this.targetHasFocus) {
        this.targetHasFocus = false;
        this.events.emit("blur");
      }
      const isLeaving =
        this.focusNext === undefined ||
        (active.workspace !== undefined &&
          !isSameWorkspace(active.workspace, this.target.workspace));
      if (!isOverlayActive && isLeaving) {
        await this.hideOverlay();
      } else if (isOverlayActive) {
        // from now on, losing focus to any other window hides the overlay
        this.focusNext = undefined;
      }
    }

    if (this.isActivationPending && this.overlay) this.activateOverlay();
    await this.syncInteractable();
  }

  private syncBounds() {
    if (!this.overlay || !this.target) return;
    const { at, size, workspace } = this.target;
    if (
      this.raisedAddress !== this.overlay.address ||
      // Game went fullscreen, that puts all other windows below it
      !this.overlay.allowedOverFullscreen ||
      !isSameWorkspace(this.overlay.workspace, workspace)
    ) {
      // Not pinned, because it would be visible on all workspaces. Instead keep
      // it on the same workspace, and raise to be allowed over fullscreen game.
      this.raisedAddress = this.overlay.address;
      const window = `window = "address:${this.overlay.address}"`;
      this.ipc.eval(`
        hl.dispatch(hl.dsp.window.move({ workspace = ${toLuaString(toWorkspaceSelector(workspace))}, follow = false, ${window} }))
        hl.dispatch(hl.dsp.window.alter_zorder({ mode = "top", ${window} }))`);
    }
    if (
      this.overlay.at.every((v, i) => v === at[i]) &&
      this.overlay.size.every((v, i) => v === size[i])
    ) {
      return;
    }
    const window = `window = "address:${this.overlay.address}"`;
    this.ipc.eval(`
      hl.dispatch(hl.dsp.window.resize({ x = ${size[0]}, y = ${size[1]}, ${window} }))
      hl.dispatch(hl.dsp.window.move({ x = ${at[0]}, y = ${at[1]}, ${window} }))`);
  }
}
