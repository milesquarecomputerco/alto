// Prerequisite checks, shown by `alto init` and `alto doctor`.
import { AuthenticationLinearError, LinearClient } from "@linear/sdk";
import { execa } from "execa";
import { hasLogin } from "./linear-mcp.ts";

export type Check = { name: string; ok: boolean; /** What was found, or how to fix it */ detail: string; /** false → alto still runs without it */ required: boolean };

const run = (cmd: string, args: string[]) => execa(cmd, args, { reject: false, timeout: 10_000 });

async function rex(): Promise<Check> {
  const name = "Rex";
  const r = await run("rex", ["ls", "--json"]);
  if (r.failed && (r as { code?: string }).code === "ENOENT") return { name, ok: false, required: true, detail: "rex isn't on your PATH (join the waitlist: https://www.superlogical.com/updates/public-testing-beginning)" };
  if (r.exitCode !== 0) return { name, ok: false, required: true, detail: "Rex didn't answer: open Rex, then Settings → Rex Server → Remote Control" };
  return { name, ok: true, required: true, detail: "answering" };
}

async function version(name: string, cmd: string, args: string[], required: boolean, missing: string): Promise<Check> {
  const r = await run(cmd, args);
  return r.exitCode === 0 ? { name, ok: true, required, detail: r.stdout.split("\n")[0]!.trim() } : { name, ok: false, required, detail: missing };
}

async function gh(): Promise<Check> {
  const name = "GitHub CLI";
  const r = await run("gh", ["auth", "status"]);
  if ((r as { code?: string }).code === "ENOENT") return { name, ok: false, required: false, detail: "gh isn't installed: PR status and merging are off (https://cli.github.com)" };
  return r.exitCode === 0 ? { name, ok: true, required: false, detail: "signed in" } : { name, ok: false, required: false, detail: "run `gh auth login`" };
}

function node(): Check {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  const ok = major > 20 || (major === 20 && minor >= 12);
  return { name: "Node", ok, required: true, detail: ok ? `v${process.versions.node}` : `v${process.versions.node}: needs 20.12 or newer` };
}

export async function runChecks(): Promise<Check[]> {
  return Promise.all([
    rex(),
    version("Claude Code", "claude", ["--version"], true, "claude isn't on your PATH (https://claude.com/claude-code)"),
    version("git", "git", ["--version"], true, "git isn't on your PATH"),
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
