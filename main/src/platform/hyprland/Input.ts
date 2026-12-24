import { EventEmitter } from "node:events";
import type { Point } from "electron";
import { UiohookKey } from "uiohook-napi";
import type { HyprlandIpc, PointerState } from "./Ipc";
import type { HyprlandOverlayController } from "./OverlayController";

const POINTER_POLL_MS = 33;
const ALT_CHECK_MS = 500;
const XKB_OFFSET = 8;

// uiohook codes are the same as evdev, except for keys with extended scancode
const EXTENDED_TO_EVDEV: Record<number, number> = {
  [UiohookKey.CtrlRight]: 97,
  [UiohookKey.AltRight]: 100,
  [UiohookKey.Home]: 102,
  [UiohookKey.ArrowUp]: 103,
  [UiohookKey.PageUp]: 104,
  [UiohookKey.ArrowLeft]: 105,
  [UiohookKey.ArrowRight]: 106,
  [UiohookKey.End]: 107,
  [UiohookKey.ArrowDown]: 108,
  [UiohookKey.PageDown]: 109,
  [UiohookKey.Insert]: 110,
  [UiohookKey.Delete]: 111,
  [UiohookKey.NumpadDivide]: 98,
  [UiohookKey.Meta]: 125,
};
for (let i = 13; i <= 24; ++i) {
  EXTENDED_TO_EVDEV[UiohookKey[`F${i}` as "F13"]] = 183 + (i - 13);
}

const MODIFIERS: Record<number, string> = {
  [UiohookKey.Ctrl]: "CTRL",
  [UiohookKey.Shift]: "SHIFT",
  [UiohookKey.Alt]: "ALT",
};

const KEYSYMS: Record<string, string> = {
  Backspace: "BackSpace",
  Enter: "Return",
  CapsLock: "Caps_Lock",
  Space: "space",
  PageUp: "Prior",
  PageDown: "Next",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  Semicolon: "semicolon",
  Equal: "equal",
  Comma: "comma",
  Minus: "minus",
  Period: "period",
  Slash: "slash",
  Backquote: "grave",
  BracketLeft: "bracketleft",
  Backslash: "backslash",
  BracketRight: "bracketright",
  Quote: "apostrophe",
};

function toXkbCode(key: number) {
  return (EXTENDED_TO_EVDEV[key] ?? key) + XKB_OFFSET;
}

function shortcutToBind(shortcut: string): string | undefined {
  const keys = shortcut.split(" + ").map((key) => {
    if (key === "Ctrl" || key === "Shift" || key === "Alt") {
      return key.toUpperCase();
    }
    const code = UiohookKey[key as keyof typeof UiohookKey] as
      | number
      | undefined;
    if (code === undefined) return undefined;
    // keysym of numpad keys depends on NumLock
    if (key.startsWith("Numpad")) return `code:${toXkbCode(code)}`;
    return KEYSYMS[key] ?? key;
  });
  return keys.includes(undefined) ? undefined : keys.join(" + ");
}

function shortcutToId(shortcut: string) {
  return `key:${shortcut.replaceAll(" ", "")}`;
}

/**
 * Subset of `uIOhook` that is needed to interact with the game. Only sees
 * pointer while someone listens to it, and from keyboard only sees left Alt
 * and presses of registered shortcuts.
 */
export class HyprlandInput extends EventEmitter {
  // Lua code by id, compositor forgets binds when its config is reloaded
  private binds = new Map<string, string>();
  private callbacks = new Map<string, (cursor: Point) => void>();
  private heldModifiers = new Set<number>();
  private shortcutKeys = new Map<string, number[]>();
  private altTimer?: NodeJS.Timeout;
  private pointerTimer?: NodeJS.Timeout;
  private lastPointer?: PointerState;
  private stashScroll = false;

  constructor(
    private ipc: HyprlandIpc,
    private overlay: HyprlandOverlayController,
  ) {
    super();
    this.watchAlt();
    ipc.on("emit", this.handleEmit);
    ipc.on("ready", () => {
      for (const lua of this.binds.values()) ipc.eval(lua);
    });
    this.on("newListener", (name) => {
      if (name === "mousemove") this.startPointer();
    });
    this.on("removeListener", () => {
      if (!this.listenerCount("mousemove")) this.stopPointer();
    });
  }

  keyToggle(key: number, state: "down" | "up") {
    if (key in MODIFIERS) {
      if (state === "down") this.heldModifiers.add(key);
      else this.heldModifiers.delete(key);
    }
    this.sendKeys([[key, state]]);
  }

  keyTap(key: number, modifiers: number[] = []) {
    const added = modifiers.filter((mod) => !this.heldModifiers.has(mod));
    added.forEach((mod) => {
      this.keyToggle(mod, "down");
    });
    this.sendKeys([
      [key, "down"],
      [key, "up"],
    ]);
    added.forEach((mod) => {
      this.keyToggle(mod, "up");
    });
  }

  registerShortcut(shortcut: string, cb: (cursor: Point) => void): boolean {
    const keys = shortcutToBind(shortcut);
    if (!keys) return false;
    const id = shortcutToId(shortcut);
    this.callbacks.set(id, cb);
    this.shortcutKeys.set(
      id,
      shortcut
        .split(" + ")
        .map((key) => UiohookKey[key as keyof typeof UiohookKey]),
    );
    this.bind(id, keys);
    return true;
  }

  unregisterShortcut(shortcut: string) {
    const id = shortcutToId(shortcut);
    if (this.callbacks.delete(id)) {
      this.unbind(id);
    }
  }

  unregisterShortcuts() {
    for (const id of this.callbacks.keys()) {
      this.unbind(id);
    }
    this.callbacks.clear();
  }

  setWheelEnabled(isEnabled: boolean) {
    if (this.stashScroll === isEnabled) return;
    this.stashScroll = isEnabled;
    for (const direction of ["up", "down"]) {
      const id = `wheel:${direction}`;
      if (isEnabled) {
        this.bind(id, `CTRL + mouse_${direction}`, "{ non_consuming = true }");
      } else {
        this.unbind(id);
      }
    }
  }

  private bind(id: string, keys: string, opts = "nil") {
    this.ipc.eval(this.addBind(id, keys, opts));
  }

  private addBind(id: string, keys: string, opts: string) {
    const lua = `_G.__ee2.bind("${id}", "${keys}", ${opts})`;
    this.binds.set(id, lua);
    return lua;
  }

  /** Must be called before IPC is ready, that's when binds are registered. */
  private watchAlt() {
    // Without `transparent`, using Alt in any other bind (Alt + D) prevents its
    // release from being seen. Without `ignore_mods`, NumLock does the same.
    const opts =
      "non_consuming = true, transparent = true, ignore_mods = true, locked = true, submap_universal = true";
    const keys = `code:${toXkbCode(UiohookKey.Alt)}`;
    this.addBind("alt:down", keys, `{ ${opts} }`);
    this.addBind("alt:up", keys, `{ ${opts}, release = true }`);
  }

  // Release is not seen if binds were missing at that moment (config reload), or
  // on another TTY. Overlay would stay invisible, but still open and take clicks.
  private startAltCheck() {
    clearInterval(this.altTimer);
    this.altTimer = setInterval(() => {
      this.ipc.eval('if _G.__ee2 then _G.__ee2.emit("alt:check") end');
    }, ALT_CHECK_MS);
  }

  private releaseAlt(e: PointerState) {
    clearInterval(this.altTimer);
    this.altTimer = undefined;
    // compositor still reports the key as held while handling its release
    this.emit("keyup", { ...e, altKey: false, keycode: UiohookKey.Alt });
  }

  private unbind(id: string) {
    this.binds.delete(id);
    this.ipc.eval(`_G.__ee2.unbind("${id}")`);
  }

  private sendKeys(keys: Array<[number, "down" | "up"]>) {
    const address = this.overlay.targetAddress;
    if (!address) return;
    const mods = Array.from(this.heldModifiers, (key) => MODIFIERS[key]);
    this.ipc.eval(
      keys
        .map(
          ([key, state]) =>
            `hl.dispatch(hl.dsp.send_key_state({ mods = "${mods.join(" ")}", key = "code:${toXkbCode(key)}", state = "${state}", window = "address:${address}" }))`,
        )
        .join("\n"),
    );
  }

  private startPointer() {
    if (this.pointerTimer) return;
    this.lastPointer = undefined;
    this.pointerTimer = setInterval(() => {
      this.ipc.eval('_G.__ee2.emit("pointer")');
    }, POINTER_POLL_MS);
    this.bind(
      "click",
      "mouse:272",
      "{ non_consuming = true, ignore_mods = true }",
    );
  }

  private stopPointer() {
    if (!this.pointerTimer) return;
    clearInterval(this.pointerTimer);
    this.pointerTimer = undefined;
    this.unbind("click");
  }

  private readonly handleEmit = (id: string, raw: PointerState) => {
    const e = { ...raw, ...this.overlay.toDipPoint(raw) };
    if (id === "pointer") {
      const last = this.lastPointer;
      this.lastPointer = e;
      if (last && (last.x !== e.x || last.y !== e.y)) this.emit("mousemove", e);
    } else if (id === "click") {
      this.emit("mousedown", e);
    } else if (id.startsWith("wheel:")) {
      this.emit("wheel", { ...e, rotation: id === "wheel:down" ? 1 : -1 });
    } else if (id === "alt:down") {
      this.startAltCheck();
      this.emit("keydown", { ...e, keycode: UiohookKey.Alt });
    } else if (id === "alt:up") {
      this.releaseAlt(e);
    } else if (id === "alt:check") {
      if (this.altTimer && !e.altKey) this.releaseAlt(e);
    } else {
      const onPress = this.callbacks.get(id);
      if (!onPress) return;
      const keys = this.shortcutKeys.get(id)!;
      this.emit("keydown", { ...e, keycode: keys.at(-1) });
      this.heldModifiers = new Set(keys.filter((key) => key in MODIFIERS));
      onPress({ x: e.x, y: e.y });
      this.heldModifiers.clear();
    }
  };
}
