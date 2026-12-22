import { execa, execaSync } from "execa";

export type AgentState = "idle" | "working" | "done" | "blocked" | "error";

export type RexBlock = {
  blockId: string;
  label: string;
  title: string;
  /** Program status reported over OSC 7501 (Claude Code sends these natively) */
  status?: { state: AgentState; app: string; msg?: string; updatedAt: string };
  /** Foreground process: `command` is argv0 as typed (e.g. "npm run dev", "-zsh", "claude") */
  process?: { name: string; command: string; cwd: string };
};
export type RexWindow = { windowId: string; label: string; active: boolean; blocks: RexBlock[] };
export type RexSession = { sessionId: string; label: string; windows: RexWindow[] };

/** Note: -b is resolved inside the caller's session unless -s is passed, even for full IDs. */
async function rex(args: string[]): Promise<string> {
  const { stdout } = await execa("rex", args, { timeout: 10_000 });
  return stdout;
}
const rexJson = async <T>(args: string[]) => JSON.parse(await rex(args)) as T;

/**
 * Runs an action on a Rex app. Rex's Linux app turns remote actions away for a moment after a key press, and the key
 * that asked alto for the action counts, so it's retried for a few seconds.
 */
async function appAction(app: string | undefined, action: string, args: object) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rex([...(app ? ["-C", app] : []), "do", action, "--args", JSON.stringify(args)]);
    } catch (e) {
      const typing = ((e as { stderr?: string }).stderr ?? String(e)).includes("The person is typing");
      if (!typing) throw e;
      if (attempt >= 15) throw new Error("Rex is busy with a key press; try again");
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

type View = {
  active_window_id: string;
  windows: { window_id: string; label: string; layers: { blocks: { block_id: string; label: string }[] }[] }[];
};
type StatusRecord = { state: AgentState; app?: string; effective_app?: string; msg?: string; updated_at: string };

type Foreground = { name: string; argv0?: string; cwd?: string };

/**
 * Reads the whole tree over one connection, so a poll costs one `rex` process instead of three per pane. The server
 * answers only for sessions the connection is attached to, hence session.attach, which also returns the view. A pane
 * method that fails leaves its field out; a session that can't be read fails the script, so it never looks empty.
 */
const SNAPSHOT_LUA = `
local list, err = rex.call("session.list")
if not list then error(err, 0) end
local out = {}
for _, s in ipairs(list.sessions or {}) do
  local r, err = rex.call("session.attach", { session_id = s.session_id })
  if not r then error(err, 0) end
  local windows = {}
  for _, w in ipairs(r.view.windows or {}) do
    local blocks = {}
    for _, l in ipairs(w.layers or {}) do
      for _, b in ipairs(l.blocks or {}) do
        local function call(method)
          return (rex.call("block.method", { session_id = s.session_id, block_id = b.block_id, method = method }))
        end
        local title, status, proc = call("title"), call("program_status"), call("process")
        local records = status and status.records or {}
        blocks[#blocks + 1] = {
          block_id = b.block_id,
          label = b.label,
          title = title and title.title,
          status = records[#records],
          foreground = proc and proc.foreground,
        }
      end
    end
    windows[#windows + 1] = { window_id = w.window_id, label = w.label, active = w.window_id == r.view.active_window_id, blocks = blocks }
  end
  out[#out + 1] = { session_id = s.session_id, label = s.label, windows = windows }
end
return { sessions = out }
`;

/** An empty Lua table comes back as `{}`, even where a list is meant. */
type LuaList<T> = T[] | Record<string, never>;
const luaList = <T>(l: LuaList<T>): T[] => (Array.isArray(l) ? l : []);

type SnapshotBlock = { block_id: string; label?: string; title?: string; status?: StatusRecord; foreground?: Foreground };
type SnapshotWindow = { window_id: string; label?: string; active: boolean; blocks: LuaList<SnapshotBlock> };
type Snapshot = { sessions: LuaList<{ session_id: string; label: string; windows: LuaList<SnapshotWindow> }> };

/** Full tree: sessions → windows (tabs) → blocks (panes), with each block's title and agent status. */
export async function snapshot(): Promise<RexSession[]> {
  const { sessions } = await rexJson<Snapshot>(["do", "-e", SNAPSHOT_LUA, "--json"]);
  return luaList(sessions).map((s) => ({
    sessionId: s.session_id,
    label: s.label,
    windows: luaList(s.windows).map((w) => ({
      windowId: w.window_id,
      label: w.label ?? "",
      active: w.active,
      blocks: luaList(w.blocks).map(({ block_id, label, title, status: rec, foreground: fg }) => ({
        blockId: block_id,
        label: label ?? "",
        title: title ?? "",
        process: fg && { name: fg.name, command: fg.argv0 ?? fg.name, cwd: fg.cwd ?? "" },
        status: rec && { state: rec.state, app: rec.effective_app ?? rec.app ?? "", msg: rec.msg, updatedAt: rec.updated_at },
      })),
    })),
  }));
}

/** Finds the session by label (case-insensitive) or creates it; `created` means its only pane is a fresh shell. */
export async function ensureSession(label: string, cwd: string): Promise<{ sessionId: string; created: boolean }> {
  const { sessions = [] } = await rexJson<{ sessions?: { session_id: string; label: string }[] }>(["ls", "--json"]);
  const found = sessions.find((s) => s.label.toLowerCase() === label.toLowerCase());
  if (found) return { sessionId: found.session_id, created: false };
  const created = await rexJson<{ session_id: string }>(["new", label, "-c", cwd, "--json"]);
  return { sessionId: created.session_id, created: true };
}

/** The first tab of a session and its focused pane. */
export async function firstPane(sessionId: string): Promise<{ windowId: string; blockId: string }> {
  const view = await rexJson<View & { windows: { focused_block_id?: string }[] }>(["api", "call", "session.view", "-s", sessionId]);
  const w = view.windows[0];
  const blockId = w?.focused_block_id ?? w?.layers.flatMap((l) => l.blocks)[0]?.block_id;
  if (!w || !blockId) throw new Error("Session has no panes");
  return { windowId: w.window_id, blockId };
}

type Created = { window_id?: string; block_ids: string[] };

/** `focus: false` keeps the session's active tab unchanged. */
export async function newTab(sessionId: string, label: string, cwd: string, focus = true) {
  const r = await rexJson<Created>(["window", "new", "-s", sessionId, label, "-c", cwd, `--focus=${focus}`, "--json"]);
  return { windowId: r.window_id!, blockId: r.block_ids[0]! };
}

export async function splitBeside(sessionId: string, anchorBlockId: string, label: string, cwd: string, focus = true) {
  const r = await rexJson<Created>(["split", "-s", sessionId, "-b", anchorBlockId, "--split", "right", "--label", label, "-c", cwd, `--focus=${focus}`, "--json"]);
  const blockId = r.block_ids[0]!;
  const info = await rexJson<{ block: { window_id: string } }>(["block", "inspect", "-s", sessionId, blockId, "--json"]);
  return { sessionId, windowId: info.block.window_id, blockId };
}

/** Label of the terminal-browser panes alto opens for a PR; they close with the agent pane they sit beside. */
export const PR_PANE = "pr";

/** Runs argv as a new pane's process, right of the anchor; the pane closes when it exits. Returns the pane's block ID. */
export async function splitRun(sessionId: string, anchorBlockId: string, label: string, argv: string[], focus = true) {
  const r = await rexJson<Created>(["split", "-s", sessionId, "-b", anchorBlockId, "--label", label, `--focus=${focus}`, "--json", "--", ...argv]);
  return r.block_ids[0]!;
}

/**
 * argv for a pane that runs `terminal-browser open <url>` once the pane has a real cell size. Until a client or
 * `sizeLikeAlto` sizes it, Rex gives it 80x24 with 8x16 cells, and terminal-browser scales page zoom by the cell-size
 * change when the real size lands (200%+ on Retina), then keeps that zoom for the site. Same wait as WAIT_FOR_CLIENT in rex/alto.lua.
 */
export function browserArgv(bin: string, url: string) {
  const wait = `rex="\${REX_BIN_DIR:+$REX_BIN_DIR/}rex"; while "$rex" block call size 2>/dev/null | grep -q '"cell_width_px":8,"cell_height_px":16'; do sleep 0.2; done`;
  return ["/bin/sh", "-c", `${wait}; exec "$0" open "$1"`, bin, url];
}

/**
 * Gives a pane no client shows yet alto's own size and cell size, so a browser in it can load in the background at the
 * right zoom. Does nothing outside Rex, or when a client owns the pane (Rex applies a non-owner's size only once it owns it).
 */
export async function sizeLikeAlto(sessionId: string, blockId: string) {
  const self = currentBlock(), selfSession = currentSession();
  if (!self || !selfSession) return;
  const s = await rexJson<{ columns: number; rows: number; cell_width_px: number; cell_height_px: number }>(["block", "call", "size", "-s", selfSession, "-b", self]);
  if (s.cell_width_px === 8 && s.cell_height_px === 16) return;
  const size = { columns: s.columns, rows: s.rows, cell_width_px: s.cell_width_px, cell_height_px: s.cell_height_px };
  await rex(["block", "call", "resize", JSON.stringify(size), "-s", sessionId, "-b", blockId]);
}

/** Maximizes a pane over its tab (display only; Rex's zoom toggles it back). */
export async function zoom(sessionId: string, blockId: string) {
  await rex(["zoom", "-s", sessionId, "-b", blockId, "--on"]);
}

/** Types a command into a block's shell and presses Enter, so the shell survives when the command exits. */
export async function runInBlock(sessionId: string, blockId: string, command: string) {
  await rex(["send", "-s", sessionId, "-b", blockId, command]);
  await rex(["send-key", "-s", sessionId, "-b", blockId, "enter"]);
}

export async function renameWindow(sessionId: string, windowId: string, label: string) {
  await rex(["window", "rename", "-s", sessionId, windowId, label]);
}

export async function closeWindow(sessionId: string, windowId: string) {
  await rex(["window", "close", "-s", sessionId, windowId]);
}

/**
 * Closes a tab, and its session too when that was the last tab: Rex keeps empty sessions, and alto recreates a
 * project's session on its next launch. Checks the live session, so one that gained a tab (or holds alto) stays.
 */
export async function closeWindowAndEmptySession(sessionId: string, windowId: string) {
  await closeWindow(sessionId, windowId);
  const view = await rexJson<Partial<View>>(["api", "call", "session.view", "-s", sessionId]).catch(() => undefined);
  if (view && !view.windows?.length) await rex(["kill", sessionId]).catch(() => {});
}

export async function closeBlock(sessionId: string, blockId: string) {
  await rex(["block", "close", "-s", sessionId, blockId]);
}

/**
 * Brings a session (and optionally a tab and pane) to the front of the Rex app.
 * session.select is an app action, so Rex needs Remote Control turned on. With more than one app connected (a laptop
 * and a desktop), it goes to the app that owns alto's pane, as `rex open` picks its app, unless REX_CLIENT names one.
 */
export async function jumpTo(sessionId: string, windowId?: string, blockId?: string) {
  const args: Record<string, string> = { session_id: sessionId };
  if (windowId) args.window_id = windowId;
  const app = process.env.REX_CLIENT ? undefined : await ownerOf(currentBlock());
  try {
    await appAction(app, "session.select", args);
  } catch (e) {
    const msg = (e as { stderr?: string }).stderr ?? String(e);
    if (/remote control/i.test(msg)) throw new Error(REMOTE_CONTROL_OFF);
    throw e;
  }
  if (blockId && !(await otherPaneZoomed(sessionId, windowId, blockId))) await rex(["block", "focus", blockId, "-s", sessionId]).catch(() => {});
}

// Rex on macOS has the switch in Settings → General; Rex Rune has one per host.
const REMOTE_CONTROL_OFF =
  process.platform === "darwin" ? "Turn on Remote Control in Rex → Settings → General to switch sessions" : "Turn on Remote Control for this host in Rex Rune's settings to switch sessions";

/**
 * Whether Rex lets alto drive the app, as jumps need. `rex ls` answers with Remote Control off, so this runs a
 * read-only app action on the app a jump would use. `no-app` when no Rex app is connected; `unknown` when the app has
 * no read-only action to try (Rex Rune).
 */
export async function remoteControl(): Promise<"on" | "off" | "no-app" | "unknown"> {
  let app: string | undefined;
  if (!process.env.REX_CLIENT) {
    app = await ownerOf(currentBlock());
    if (!app) {
      type Client = { client_id: string; info?: { kind?: string }; connection_state?: string };
      const { clients = [] } = await rexJson<{ clients?: Client[] }>(["client", "ls", "--json"]);
      app = clients.find((c) => c.info?.kind === "app" && c.connection_state === "connected")?.client_id;
    }
    if (!app) return "no-app";
  }
  try {
    await rex([...(app ? ["-C", app] : []), "do", "client.update.status", "--json"]);
    return "on";
  } catch (e) {
    const msg = (e as { stderr?: string }).stderr ?? String(e);
    if (/remote control/i.test(msg)) return "off";
    // Rex Rune has no updater, so it doesn't offer the probe, and the CLI refuses from the app's action list without asking it.
    if (msg.includes("does not offer")) return "unknown";
    throw e;
  }
}

/** The app a pane is showing in: Rex makes the app that displays a block its owner. */
async function ownerOf(blockId: string | undefined) {
  if (!blockId) return undefined;
  const info = await rexJson<{ block: { owner?: string } }>(["block", "inspect", blockId, "--json"]).catch(() => undefined);
  return info?.block.owner;
}

/** Whether another pane is maximized in the tab: focusing this one would un-maximize it (e.g. an open PR review). */
async function otherPaneZoomed(sessionId: string, windowId: string | undefined, blockId: string) {
  type Win = { window_id: string; zoomed_block_id?: string | null; layers?: { blocks?: { block_id: string }[] }[] };
  const view = await rexJson<{ windows?: Win[] }>(["api", "call", "session.view", "-s", sessionId]).catch(() => ({ windows: [] as Win[] }));
  const has = (w: Win) => (w.layers ?? []).some((l) => (l.blocks ?? []).some((b) => b.block_id === blockId));
  const win = view.windows?.find((w) => (windowId ? w.window_id === windowId : has(w)));
  // alto's own pane doesn't count: jumping away from a maximized alto should leave it.
  return !!win?.zoomed_block_id && win.zoomed_block_id !== blockId && win.zoomed_block_id !== currentBlock();
}

/** Labels the tab containing a pane. */
export async function labelWindowOf(sessionId: string, blockId: string, label: string) {
  const info = await rexJson<{ block: { window_id: string } }>(["block", "inspect", "-s", sessionId, blockId, "--json"]);
  await renameWindow(sessionId, info.block.window_id, label);
}

export async function renameBlock(sessionId: string, blockId: string, label: string) {
  await rex(["block", "rename", "-s", sessionId, blockId, label]);
}

export const currentBlock = () => process.env.REX_BLOCK;
/** The pane's session: REX_SESSION before Rex 1.0, which stopped setting it, then `rex whoami`. */
let paneSession: string | undefined;
export function currentSession(): string | undefined {
  if (process.env.REX_SESSION || !currentBlock()) return process.env.REX_SESSION;
  if (!paneSession) {
    const { stdout, exitCode } = execaSync("rex", ["whoami", "--json"], { reject: false, timeout: 10_000 });
    if (exitCode === 0) paneSession = (JSON.parse(stdout) as { session_id?: string }).session_id;
  }
  return paneSession;
}

/** Opens a URL in the browser of the computer showing alto, which can be another one than alto runs on. */
export async function openOnClient(url: string) {
  const r = await execa("rex", ["open", url], { reject: false, timeout: 10_000 });
  // A slow app may still open it: sending it again could open it twice.
  if (r.exitCode === 0 || r.timedOut || /did not answer/.test(r.stderr)) return;
  // Rex apps older than the server's CLI reject the localhost forward `rex open` asks for with a sign-in link.
  const app = process.env.REX_CLIENT ? undefined : await ownerOf(currentBlock());
  await appAction(app, "client.url.open", { url });
}

/**
 * Makes `port` on the computer showing alto reach `port` here, for a sign-in whose browser redirects to localhost.
 * Works through the Rex host labeled like that computer's app; undefined when there's none. Returns its stop.
 */
export async function forwardFromClient(port: number): Promise<(() => void) | undefined> {
  const owner = process.env.REX_CLIENT ?? (await ownerOf(currentBlock()));
  if (!owner) return undefined;
  type Client = { client_id: string; info?: { label?: string } };
  const { clients = [] } = await rexJson<{ clients?: Client[] }>(["client", "ls", "--json"]);
  const label = clients.find((c) => c.client_id === owner || c.info?.label === owner)?.info?.label;
  if (!label) return undefined;
  type Host = { host: { label: string } };
  const { hosts = [] } = await rexJson<{ hosts?: Host[] }>(["hosts", "--json"]);
  if (!hosts.some((h) => h.host.label.toLowerCase() === label.toLowerCase())) return undefined;

  const proc = execa("rex", ["-S", label, "forward", "new", "-v", "-R", `${port}:localhost:${port}`], { reject: false, all: true });
  const listening = await new Promise<boolean>((res) => {
    proc.all?.on("data", (d: Buffer) => d.toString().includes("forwarding") && res(true));
    void proc.then(() => res(false));
    setTimeout(() => res(false), 10_000);
  });
  // SIGINT rather than the default SIGTERM: an interrupted forward closes its tunnel block on the host.
  const stop = () => void proc.kill("SIGINT");
  if (!listening) return void stop();
  return stop;
}
