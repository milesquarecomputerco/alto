import { execa } from "execa";
import { type Config, expandHome } from "./config.ts";

/** Each project's `briefCommands` output, keyed by session label. A failed command is reported in its project's facts, not thrown. */
export async function runBriefCommands(config: Config): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  await Promise.all(
    config.projects
      .filter((p) => p.briefCommands?.length)
      .map(async (p) => {
        const results = await Promise.all(
          p.briefCommands!.map(async (command) => {
            const r = await execa(command, { shell: true, cwd: expandHome(p.repo), stdin: "ignore", reject: false, timeout: 90_000 });
            if (r.exitCode === 0) return String(r.stdout).trimEnd();
            const why = r.timedOut ? "timed out" : String(r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.exitCode}`;
            return `- \`${command}\` failed: ${why}`;
          }),
        );
        out.set(p.session, results.filter(Boolean));
      }),
  );
  return out;
}
