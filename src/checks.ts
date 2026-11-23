// Prerequisite checks, shown by `alto init`.
import { execa } from "execa";

export type Check = { name: string; ok: boolean; /** What was found, or how to fix it */ detail: string; /** false → alto still runs without it */ required: boolean };

const run = (cmd: string, args: string[]) => execa(cmd, args, { reject: false, timeout: 10_000 });

async function rex(): Promise<Check> {
  const name = "Rex";
  const r = await run("rex", ["ls", "--json"]);
  if (r.failed && (r as { code?: string }).code === "ENOENT") return { name, ok: false, required: true, detail: "rex isn't on your PATH (needs a Rex beta invite)" };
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
