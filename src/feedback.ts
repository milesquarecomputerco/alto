import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { type CaptureResult, draft, findFiles, placeFiles, TYPES } from "./capture.ts";
import type { Config } from "./config.ts";
import { prompt } from "./prompts.ts";

/**
 * Feedback from anyone without `feedback` in config goes to the maintainer through this endpoint (adam-portfolio,
 * `app/api/alto/feedback/`), which holds a Linear key that can only create issues in one team. Design: docs/feedback.md.
 */
export const FEEDBACK_URL = "https://www.ajwaxman.com/api/alto/feedback";

/** The endpoint's caps, checked here first so a note isn't half-sent. */
const IMAGES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TITLE = 120;
const MAX_DESCRIPTION_BYTES = 10 * 1024;
/** The only host the endpoint lets a description link to. */
const ASSET_HOST = "uploads.linear.app";

/** Where `f` sends feedback when `feedback` isn't set: `feedbackUrl`, else the hosted endpoint; null when it's off. */
export const feedbackEndpoint = (config: Config): string | null =>
  config.feedbackUrl === false ? null : (config.feedbackUrl ?? FEEDBACK_URL).replace(/\/+$/, "");

async function post<T>(url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new Error(`Couldn't send feedback: ${(e as Error).message}`);
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !json) throw new Error(`Couldn't send feedback: ${json?.error ?? `${res.status} ${res.statusText}`}`);
  return json;
}

/**
 * Links the endpoint would reject (anything but an uploaded image) lose their scheme, so the text survives as plain text.
 * HTML tags it rejects get a lookalike bracket.
 */
export function defang(text: string): string {
  return text
    .replace(/[a-z][a-z0-9+.-]*:\/\/([^\s)<>\]"']+)/gi, (url, rest: string) => (url.toLowerCase().startsWith(`https://${ASSET_HOST}/`) ? url : rest))
    .replace(/<(\s*(?:img|a|iframe|script)\b)/gi, "‹$1");
}

/**
 * Sends a feedback note to `endpoint`: the user's own `claude -p` drafts the issue, images go to Linear's storage through
 * `/upload`, and `/issue` files it with `context` attached.
 */
export async function sendFeedback(text: string, config: Config, context: [string, string][], endpoint: string): Promise<CaptureResult> {
  const files = findFiles(text);
  const images = await Promise.all(
    files.map(async (f) => {
      const name = basename(f.path);
      const type = TYPES[extname(name).toLowerCase()] ?? "";
      if (!IMAGES.includes(type)) throw new Error(`Couldn't send feedback: only PNG, JPEG, GIF and WebP images can be attached (${name})`);
      const body = await readFile(f.path);
      if (body.length > MAX_IMAGE_BYTES) throw new Error(`Couldn't send feedback: ${name} is over 10 MB`);
      return { name, type, body };
    }),
  );
  if (images.length > MAX_IMAGES) throw new Error(`Couldn't send feedback: at most ${MAX_IMAGES} images`);

  let note = text;
  for (const [i, f] of [...files.entries()].reverse()) note = `${note.slice(0, f.start)}[file ${i + 1}: ${images[i]!.name}]${note.slice(f.end)}`;
  const [item] = await draft<{ title?: string; description?: string }>(prompt("feedback", { note }), config.captureModel).catch((e: Error) => {
    throw new Error(e.message.replace(/^Couldn't create issue/, "Couldn't send feedback"));
  });
  if (!item?.title) throw new Error("Couldn't send feedback: reply had no title");

  // One at a time: Linear's signed upload URLs expire in 60s.
  const links: string[] = [];
  for (const img of images) {
    const u = await post<{ uploadUrl: string; headers: Record<string, string>; assetUrl: string }>(`${endpoint}/upload`, { name: img.name, type: img.type, size: img.body.length });
    const res = await fetch(u.uploadUrl, { method: "PUT", headers: u.headers, body: new Uint8Array(img.body) });
    if (!res.ok) throw new Error(`Couldn't send feedback: upload of ${img.name} failed (${res.status})`);
    links.push(`![${img.name}](${u.assetUrl})`);
  }
  const d = { description: item.description };
  placeFiles([d], links);

  const title = defang(item.title).trim().replace(/\s+/g, " ").slice(0, MAX_TITLE);
  const description = defang(d.description ?? "");
  if (Buffer.byteLength(description) > MAX_DESCRIPTION_BYTES) throw new Error("Couldn't send feedback: note is too long (10 KB max)");
  const { identifier } = await post<{ identifier: string }>(`${endpoint}/issue`, { title, description, context: Object.fromEntries(context) });
  return { id: identifier, title, duplicate: false };
}
