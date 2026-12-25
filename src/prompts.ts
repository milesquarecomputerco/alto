import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_PATH, expandHome, type LandMode, type LinearStyle } from "./config.ts";

const BUILT_IN_DIR = fileURLToPath(new URL("../prompts/", import.meta.url));
export const PROMPTS_DIR = join(dirname(CONFIG_PATH), "prompts");

export type PromptName = "launch" | "launch-checkout" | "launch-folder" | "launch-repos" | "draft-agents" | "fix-conflicts" | "fix-conflicts-local" | "brief" | "capture" | "feedback" | "log-day" | "log-rollup" | "log-signoff" | "log-rules" | "workflow" | "workflow-local" | "workflow-style" | "launch-alto" | "captain";

/** The prompt's template: ~/.config/alto/prompts/<name>.md if present, else the built-in. Read on every call so edits apply without a restart. */
export function promptTemplate(name: PromptName): string {
  const override = join(PROMPTS_DIR, `${name}.md`);
  return readFileSync(existsSync(override) ? override : join(BUILT_IN_DIR, `${name}.md`), "utf8").trimEnd();
}

/** Fills `{{key}}` placeholders in one pass, so values are inserted verbatim (no `$&` expansion, no nested placeholders). Unknown keys stay as written. */
export function prompt(name: PromptName, vars: Record<string, string | number> = {}): string {
  return promptTemplate(name).replace(/\{\{(\w+)\}\}/g, (m, key: string) => (key in vars ? String(vars[key]) : m));
}

/** The style rules `linearStyle` picks; empty for "none" or an unreadable file. */
export function workflowStyle(style: LinearStyle): string {
  if (style === "none") return "";
  if (style === "alto") return promptTemplate("workflow-style");
  try {
    return readFileSync(expandHome(style.file), "utf8").trim();
  } catch {
    return "";
  }
}

/** `{{workflow}}`: the linking rules, always (`workflow-local` when work lands locally, with no PR), then the chosen style rules. */
export const workflow = (style: LinearStyle, land: LandMode = "pr") =>
  [prompt(land === "local" ? "workflow-local" : "workflow"), workflowStyle(style)].filter(Boolean).join("\n\n");
