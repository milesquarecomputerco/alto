// Prerequisite checks, shown by `alto init` and `alto doctor`.
import { AuthenticationLinearError, LinearClient } from "@linear/sdk";
import { execa } from "execa";
import { configuredClaude, findBin } from "./config.ts";
import { hasLogin } from "./linear-mcp.ts";
import { remoteControl } from "./rex.ts";

export type Check = {
  name: string;
  ok: boolean;
  /** What was found, or what's wrong */
  detail: string;
  /** false → alto still runs without it */
  required: boolean;
  /** A shell command that fixes it; `alto init` runs it on a key, `alto doctor` prints it */
  fix?: string;
  /** Optional checks: what's off without it */
  off?: string;
  /** Another way out, printed by `alto doctor` (setup offers its own) */
  or?: string;
};

const run = (cmd: string, args: string[]) => execa(cmd, args, { reject: false, timeout: 10_000 });
const missing = (r: Awaited<ReturnType<typeof run>>) => (r as { code?: string }).code === "ENOENT";
const REX_DOWNLOAD = "https://www.superlogical.com/rex/download";

async function rex(): Promise<Check> {
  const name = "Rex";
  const r = await run("rex", ["ls", "--json"]);
  if (missing(r)) return { name, ok: false, required: true, detail: "not installed. Download it free from Superlogical", fix: `open ${REX_DOWNLOAD}` };
  if (r.exitCode !== 0) return { name, ok: false, required: true, detail: "not answering: open the Rex app" };
  // `rex ls` works with Remote Control off; jumps don't.
  const rc = await remoteControl().catch((e: Error) => e);
  if (rc === "no-app") return { name, ok: false, required: true, detail: "the Rex app isn't open" };
  if (rc === "off") return { name, ok: false, required: true, detail: "Remote Control is off: in Rex, turn on Settings → General → Remote Control" };
  if (rc === "unknown") return { name, ok: true, required: true, detail: "answering (this Rex app can't report Remote Control: if jumps fail, turn it on in the host's settings)" };
  if (rc instanceof Error) return { name, ok: false, required: true, detail: `can't reach the Rex app: ${rc.message.split("\n")[0]}` };
  return { name, ok: true, required: true, detail: "answering" };
}

/** `why`: appended to the detail when it's missing. */
async function version(name: string, cmd: string, args: string[], fix: string, why?: string): Promise<Check> {
  const r = await run(cmd, args);
  return r.exitCode === 0
    ? { name, ok: true, required: true, detail: r.stdout.split("\n")[0]!.trim() }
    : { name, ok: false, required: true, detail: `${!missing(r) ? `${cmd} ${args.join(" ")} failed` : cmd.includes("/") ? `${cmd} not found` : `${cmd} isn't on your PATH`}${why ? `: ${why}` : ""}`, fix };
}

async function gh(): Promise<Check> {
  const name = "GitHub CLI";
  const off = "PR status, Today's PR rows and merging";
  const r = await run("gh", ["auth", "status"]);
  if (missing(r)) return { name, ok: false, required: false, off, detail: "not installed", fix: findBin("brew") ? "brew install gh" : "open https://cli.github.com" };
  return r.exitCode === 0 ? { name, ok: true, required: false, detail: "signed in" } : { name, ok: false, required: false, off, detail: "signed out", fix: "gh auth login" };
}

function node(): Check {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  const ok = major > 20 || (major === 20 && minor >= 12);
  return { name: "Node", ok, required: true, detail: ok ? `v${process.versions.node}` : `v${process.versions.node}: needs 20.12 or newer` };
}

export async function runChecks(): Promise<Check[]> {
  return Promise.all([
    rex(),
    version("Claude Code", configuredClaude(), ["--version"], "curl -fsSL https://claude.ai/install.sh | bash", "needed for agents, capture, the brief and logs").then((c) =>
      c.ok ? c : { ...c, or: "installed elsewhere or through a wrapper? Set its path in alto's Settings → Claude CLI, or claudePath in config.json" },
    ),
    version("git", "git", ["--version"], "xcode-select --install"),
    gh(),
    Promise.resolve(node()),
  ]);
}

/** `alto doctor` only: `alto init` connects Linear in its own step. An API key gets one `viewer` call. */
export async function linear(): Promise<Check> {
  const name = "Linear";
  const key = process.env.LINEAR_API_KEY;
  if (!key)
    return hasLogin()
      ? { name, ok: true, required: true, detail: "signed in (MCP)" }
      : { name, ok: false, required: true, detail: "not connected: run `alto login`, or add LINEAR_API_KEY=… to ~/.config/alto/.env" };
  try {
    const viewer = await new LinearClient({ apiKey: key }).viewer;
    return { name, ok: true, required: true, detail: `API key (${viewer.name})` };
  } catch (e) {
    return e instanceof AuthenticationLinearError
      ? { name, ok: false, required: true, detail: "LINEAR_API_KEY was rejected: make a new one (Linear → Settings → Security & access) and put it in ~/.config/alto/.env" }
      : { name, ok: false, required: true, detail: `couldn't reach Linear: ${(e as Error).message}` };
  }
}
