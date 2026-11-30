import { readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../../config/env.js";
import { publicCatalogImageUrl } from "../catalog/catalog-image.js";

export interface InlineEmailImage {
  filename: string;
  content: Buffer;
  cid: string;
}

const sourceRoot = fileURLToPath(new URL("../../../", import.meta.url));
const apiRoot = basename(sourceRoot) === "dist" ? dirname(sourceRoot) : sourceRoot;
const imageRoot = resolve(apiRoot, "../web/public/images");

export async function orderEmailImages(urls: Array<string | undefined>) {
  const attachments: InlineEmailImage[] = [];
  const sources = new Map<string, string>();
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const url of urls) {
    if (!url || seen.has(url)) continue;
    seen.add(url);

    const publicUrl = publicCatalogImageUrl(url);
    // Load bundled files directly so clients can display images from a local store.
    // Only accept catalog paths, and never download a remote image in the worker.
    if (publicUrl.startsWith("/images/")) {
      const relative = publicUrl.slice("/images/".length);
      if (!/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:webp|jpe?g|png|gif)$/i.test(relative)) continue;
      const content = await readFile(resolve(imageRoot, relative)).catch(() => undefined);
      if (content && totalBytes + content.length <= 5 * 1024 * 1024) {
        const cid = `order-image-${attachments.length + 1}@konyappi.shop`;
        attachments.push({ filename: basename(relative), content, cid });
        sources.set(url, `cid:${cid}`);
        totalBytes += content.length;
        continue;
      }
    }

    const remote = publicUrl.startsWith("/images/")
      ? URL.parse(publicUrl, env.APP_BASE_URL)
      : URL.parse(publicUrl);
    if (remote?.protocol === "https:" && !remote.username && !remote.password) {
      sources.set(url, remote.href);
    }
  }
  return { attachments, sources };
}
