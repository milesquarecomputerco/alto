import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_PATH } from "./config.ts";

const BUILT_IN_DIR = fileURLToPath(new URL("../prompts/", import.meta.url));
export const PROMPTS_DIR = join(dirname(CONFIG_PATH), "prompts");

export type PromptName = "launch" | "launch-checkout" | "fix-conflicts" | "brief" | "capture" | "log-day" | "log-rollup" | "log-signoff" | "log-rules" | "workflow";

/** The prompt's template: ~/.config/alto/prompts/<name>.md if present, else the built-in. Read on every call so edits apply without a restart. */
export function promptTemplate(name: PromptName): string {
  const override = join(PROMPTS_DIR, `${name}.md`);
  return readFileSync(existsSync(override) ? override : join(BUILT_IN_DIR, `${name}.md`), "utf8").trimEnd();
}

/** Fills `{{key}}` placeholders in one pass, so values are inserted verbatim (no `$&` expansion, no nested placeholders). Unknown keys stay as written. */
export function prompt(name: PromptName, vars: Record<string, string | number> = {}): string {
  return promptTemplate(name).replace(/\{\{(\w+)\}\}/g, (m, key: string) => (key in vars ? String(vars[key]) : m));
}
