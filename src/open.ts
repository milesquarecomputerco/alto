import { execa } from "execa";
import { openOnClient } from "./rex.ts";

export function openUrl(url: string) {
  return process.platform === "darwin" ? execa("open", [url], { reject: false }) : openOnClient(url).catch(() => {});
}
