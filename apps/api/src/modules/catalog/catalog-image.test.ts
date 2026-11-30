import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ensureDemoProductImage } from "../../../prisma/demo-images.js";
import { publicCatalogImage, publicCatalogImageUrl } from "./catalog-image.js";

const { config } = vi.hoisted(() => ({ config: { R2_PUBLIC_BASE_URL: "" } }));
vi.mock("../../config/env.js", () => ({ env: config }));
beforeEach(() => { config.R2_PUBLIC_BASE_URL = ""; });

const product = { id: "sample", name: "Test product" };
const image = { slug: "test-product", file: "test-product.webp", sourceUrl: "https://example.com/test-product", license: "CC BY 4.0" };
const catalogPath = "/images/catalog/test-product.webp";
const scenePath = "/images/scenes/photo-1556911220-e15b29be8c8f.jpg";

function imageClient(records: Array<{ id: string; kind: string; url: string }>) {
  const productImage = { findMany: vi.fn().mockResolvedValue(records), upsert: vi.fn(), update: vi.fn() };
  const $transaction = (work: (tx: { productImage: typeof productImage }) => Promise<void>) => work({ productImage });
  return { productImage, prisma: { $transaction } as unknown as PrismaClient };
}

describe("catalog image URLs", () => {
  it("seeds a product image with its source and license", async () => {
    const { prisma, productImage } = imageClient([]);
    await ensureDemoProductImage(prisma, product, image);
    expect(productImage.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ url: catalogPath, kind: "product", sourceUrl: image.sourceUrl, license: image.license }),
    }));
  });

  it("keeps demo product photos on the storefront while resolving scene images to R2", () => {
    config.R2_PUBLIC_BASE_URL = "https://pub-example.r2.dev";
    const metadata = { sourceUrl: image.sourceUrl, license: image.license, author: null };
    expect(publicCatalogImage({ url: scenePath, ...metadata })).toEqual({
      url: config.R2_PUBLIC_BASE_URL + "/scenes/photo-1556911220-e15b29be8c8f.jpg",
      ...metadata,
    });
    expect(publicCatalogImageUrl(catalogPath)).toBe(catalogPath);
    expect(publicCatalogImageUrl(metadata.sourceUrl)).toBe(metadata.sourceUrl);
  });

  it("replaces the legacy seed image in place", async () => {
    const hash = createHash("sha256").update("demo-scene:" + product.id).digest("hex");
    const id = [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join("-");
    const { prisma, productImage } = imageClient([{ id, kind: "scene", url: scenePath }]);
    await ensureDemoProductImage(prisma, product, image);
    expect(productImage.update).toHaveBeenCalledWith({
      where: { id }, data: expect.objectContaining({ url: catalogPath, kind: "product" }),
    });
    expect(productImage.upsert).not.toHaveBeenCalled();
  });

  it("keeps an existing custom product image", async () => {
    const { prisma, productImage } = imageClient([{ id: "custom", kind: "product", url: "https://example.com/custom.jpg" }]);
    await ensureDemoProductImage(prisma, product, image);
    expect(productImage.upsert).not.toHaveBeenCalled();
    expect(productImage.update).not.toHaveBeenCalled();
  });
});
