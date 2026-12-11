import { createHash } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import type { PrismaClient } from "@prisma/client";

type DemoImage = {
  slug: string;
  file: string;
  sourceUrl: string;
  license: string | null;
  author?: string;
};

export async function loadDemoProductImages() {
  const directory = new URL("../../web/public/images/catalog/", import.meta.url);
  const manifests = await Promise.all(
    ["original-sources.json", "additions-sources.json", "fresh-sources.json"].map(async (file) =>
      JSON.parse(await readFile(new URL(file, directory), "utf8")) as DemoImage[],
    ),
  );
  const images = new Map<string, DemoImage>();
  await Promise.all(manifests.flat().map(async (image) => {
    if (!/^[a-z0-9-]+$/.test(image.slug) || !new RegExp("^" + image.slug + "\\.(webp|jpg|jpeg|png)$").test(image.file)) {
      throw new Error("Invalid demo image filename: " + image.file);
    }
    if (images.has(image.slug)) throw new Error("Duplicate demo image: " + image.slug);
    images.set(image.slug, image);
    await access(new URL(image.file, directory));
  }));
  return images;
}

function demoImageId(productId: string) {
  const hash = createHash("sha256").update("demo-scene:" + productId).digest("hex");
  return [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join("-");
}

export async function ensureDemoProductImage(
  prisma: PrismaClient,
  product: { id: string; name: string },
  image: DemoImage,
) {
  const id = demoImageId(product.id);
  const url = "/images/catalog/" + image.file;
  const data = {
    url,
    alt: "Ảnh tham khảo cho " + product.name,
    kind: "product",
    sourceUrl: image.sourceUrl,
    author: image.author ?? null,
    license: image.license,
  };

  await prisma.$transaction(async (tx) => {
    const existing = await tx.productImage.findMany({
      where: { productId: product.id },
      select: { id: true, kind: true, url: true },
    });
    const seeded = existing.find((record) => record.id === id);
    if (seeded) {
      if ((seeded.kind === "scene" && seeded.url.startsWith("/images/scenes/")) || seeded.url === url) {
        await tx.productImage.update({ where: { id }, data });
      }
      return;
    }
    if (existing.some((record) => record.kind === "product")) return;
    await tx.productImage.upsert({
      where: { id },
      update: data,
      create: { id, productId: product.id, sortOrder: 0, ...data },
    });
  });
}
