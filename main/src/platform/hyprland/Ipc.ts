import net from "node:net";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";

export const OVERLAY_TITLE = "Exiled Exchange 2";
const EVENT_PREFIX = "ee2 ";
const HEARTBEAT_MS = 2000;
const RECONNECT_MS = 1000;

// Everything we create inside the compositor lives in `_G.__ee2`. If the app
// dies without cleaning up, the timer notices missing heartbeats and removes
// our hotkeys, otherwise they would stay swallowed until config reload. It also
// calls `release`, for frozen overlay to give the mouse back to the game. If the
// app recovers, next heartbeat finds `expired` and sets everything up again.
// Same if `__ee2` is missing, because setup failed after config reload.
const LUA_BOOTSTRAP = `
if _G.__ee2 then _G.__ee2.clear() _G.__ee2.timer:set_enabled(false) end
local s = { binds = {}, alive = true }
s.clear = function()
  for _, b in pairs(s.binds) do pcall(function() b:remove() end) end
  s.binds = {}
end
s.release = function()
  local window = "title:^(${OVERLAY_TITLE})$"
  if hl.get_window(window) then
    hl.dispatch(hl.dsp.window.set_prop({ prop = "no_focus", value = "1", window = window }))
  end
end
s.emit = function(name)
  local p = hl.get_cursor_pos()
  local function down(l, r) return (hl.is_key_down(l) or hl.is_key_down(r)) and 1 or 0 end
  hl.dispatch(hl.dsp.event(string.format("${EVENT_PREFIX}%s %f %f %d %d %d", name, p.x, p.y,
    down("Control_L", "Control_R"), down("Alt_L", "Alt_R"), down("Shift_L", "Shift_R"))))
end
s.bind = function(id, keys, opts)
  if s.binds[id] then s.binds[id]:remove() end
  s.binds[id] = hl.bind(keys, function() s.emit(id) end, opts)
end
s.unbind = function(id)
  if s.binds[id] then s.binds[id]:remove() s.binds[id] = nil end
end
s.timer = hl.timer(function()
  if not s.alive then
    s.clear()
    if not s.expired then s.release() end
    s.expired = true
  end
  s.alive = false
end, { timeout = ${HEARTBEAT_MS * 3}, type = "repeat" })
_G.__ee2 = s
`;

const LUA_HEARTBEAT = `
if _G.__ee2 then _G.__ee2.alive = true end
if not _G.__ee2 or _G.__ee2.expired then
  hl.dispatch(hl.dsp.event("${EVENT_PREFIX}expired"))
end
`;

export interface PointerState {
  x: number;
  y: number;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Events: "ready" (Lua side is set up, also after config reload),
 * "windows-changed", "emit" (name, PointerState).
 */
export class HyprlandIpc extends EventEmitter {
  private readonly dir: string;
  private queue: Promise<unknown> = Promise.resolve();
  private isStarted = false;

  constructor(signature: string) {
    super();
    this.dir = path.join(process.env.XDG_RUNTIME_DIR!, "hypr", signature);
  }

  start() {
    if (this.isStarted) return;
    this.isStarted = true;
    this.listen();
    setInterval(() => {
      this.eval(LUA_HEARTBEAT);
    }, HEARTBEAT_MS);
  }

  async request(command: string): Promise<string> {
    return await new Promise((resolve, reject) => {
      const socket = net.connect(path.join(this.dir, ".socket.sock"));
      const chunks: Buffer[] = [];
      socket.setTimeout(1000, () => socket.destroy(new Error("IPC timeout")));
      socket.on("connect", () => socket.write(command));
      socket.on("data", (chunk) => chunks.push(chunk));
      socket.on("end", () => {
        resolve(Buffer.concat(chunks).toString("utf8"));
      });
      socket.on("error", reject);
    });
  }

  async requestJson<T>(command: string): Promise<T> {
    return JSON.parse(await this.request(`j/${command}`)) as T;
  }

  /** Runs in order of calls, so that key presses can't be rearranged. */
  async eval(lua: string): Promise<void> {
    const run = this.queue.then(async () => {
      const response = await this.request(`/eval ${lua}`);
      if (response.trim() !== "ok") {
        console.error(`[Hyprland] ${response.trim()}`);
      }
    });
    this.queue = run.catch((e) => {
      console.error(`[Hyprland] ${(e as Error).message}`);
    });
    await (this.queue as Promise<void>);
  }

  /** For exit handlers, where there is no time left for async work. */
  evalSync(lua: string) {
    try {
      execFileSync("hyprctl", ["eval", lua], {
        timeout: 500,
        stdio: "ignore",
      });
    } catch {}
  }

  private async bootstrap() {
    await this.eval(LUA_BOOTSTRAP);
    this.emit("ready");
  }

  private listen() {
    const socket = net.connect(path.join(this.dir, ".socket2.sock"));
    let pending = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      this.bootstrap();
    });
    socket.on("data", (chunk: string) => {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop()!;
      lines.forEach((line) => {
        this.handleEvent(line);
      });
    });
    socket.on("error", () => {});
    socket.on("close", () =>
      setTimeout(() => {
        this.listen();
      }, RECONNECT_MS),
    );
  }

  private handleEvent(line: string) {
    const separator = line.indexOf(">>");
    const name = line.slice(0, separator);
    const data = line.slice(separator + 2);

    if (name === "custom") {
      if (!data.startsWith(EVENT_PREFIX)) return;
      const [id, x, y, ctrl, alt, shift] = data
        .slice(EVENT_PREFIX.length)
        .split(" ");
      if (id === "expired") {
        this.bootstrap();
        return;
      }
      this.emit("emit", id, {
        x: Number(x),
        y: Number(y),
        ctrlKey: ctrl === "1",
        altKey: alt === "1",
        shiftKey: shift === "1",
      } satisfies PointerState);
    } else if (name === "configreloaded") {
      this.bootstrap();
    } else {
      this.emit("windows-changed");
    }
  }
}
