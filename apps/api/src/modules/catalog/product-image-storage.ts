import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { env } from "../../config/env.js";
import { putR2Object, isR2Configured, deleteR2Object } from "../../lib/r2.js";

const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const localDirectory = resolve(apiRoot, "uploads/catalog");
const extensions = new Map([["image/jpeg", ".jpg"], ["image/png", ".png"], ["image/webp", ".webp"]]);
const maxBytes = 8 * 1024 * 1024;

function hasValidSignature(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === "image/jpeg") return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === "image/png") return buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return buffer.length > 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
}

export function productImageUploadLimit() { return maxBytes; }
export function isSupportedProductImage(mimeType: string) { return extensions.has(mimeType); }
export function productImageFilePath(filename: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(jpg|png|webp)$/.test(filename)) return null;
  return resolve(localDirectory, filename);
}
export async function readProductImage(filename: string) {
  const filePath = productImageFilePath(filename);
  if (!filePath) return null;
  try {
    const bytes = await readFile(filePath);
    const extension = filePath.slice(filePath.lastIndexOf("."));
    return { bytes, contentType: extension === ".png" ? "image/png" : extension === ".webp" ? "image/webp" : "image/jpeg" };
  } catch { return null; }
}

export async function removeProductImage(url: string) {
  if (isR2Configured() && env.R2_PUBLIC_BASE_URL) {
    const prefix = `${env.R2_PUBLIC_BASE_URL}/catalog/`;
    if (url.startsWith(prefix)) {
      const filename = url.slice(prefix.length);
      if (/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(filename)) await deleteR2Object(env.R2_PUBLIC_BUCKET, `catalog/${filename}`);
    }
    return;
  }
  const prefix = "/api/v1/catalog-images/";
  if (!url.startsWith(prefix)) return;
  const filePath = productImageFilePath(url.slice(prefix.length));
  if (filePath) await unlink(filePath).catch(() => undefined);
}

export async function saveProductImage(buffer: Buffer, mimeType: string): Promise<{ url: string; remove: () => Promise<void> }> {
  const extension = extensions.get(mimeType);
  if (!extension || buffer.length === 0 || buffer.length > maxBytes || !hasValidSignature(buffer, mimeType)) {
    throw new Error("Ảnh phải là JPEG, PNG hoặc WebP hợp lệ và không quá 8 MB.");
  }
  const key = `catalog/${randomUUID()}${extension}`;
  if (isR2Configured() && env.R2_PUBLIC_BASE_URL) {
    await putR2Object({ bucket: env.R2_PUBLIC_BUCKET, key, body: buffer, contentType: mimeType, cacheControl: "public, max-age=31536000, immutable" });
    return {
      url: `${env.R2_PUBLIC_BASE_URL}/${key}`,
      remove: () => deleteR2Object(env.R2_PUBLIC_BUCKET, key),
    };
  }
  const filePath = resolve(localDirectory, key.slice("catalog/".length));
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, buffer, { flag: "wx" });
  return {
    url: `/api/v1/catalog-images/${key.slice("catalog/".length)}`,
    remove: async () => { await unlink(filePath).catch(() => undefined); },
  };
}
