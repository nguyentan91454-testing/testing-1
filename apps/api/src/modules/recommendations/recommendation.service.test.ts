import { beforeEach, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({ db: { product: { findFirst: vi.fn(), findMany: vi.fn() }, itemSimilarity: { findMany: vi.fn() }, orderItem: { groupBy: vi.fn() }, variant: { findMany: vi.fn() } } }));
vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
const { recommendProducts } = await import("./recommendation.service.js");

const product = (id: string, price: number, tag: string) => ({
  id, slug: id, name: id, description: id, minPriceVnd: price,
  categories: [{ category: { slug: "decor", name: "Decor" } }],
  spaces: [{ space: { slug: "room", name: "Phòng khách" } }],
  styles: [{ style: { slug: "modern", name: "Hiện đại" } }],
  images: [], attributes: [{ attribute: { key: "companion_tags", label: "", unit: null }, value: [tag] }],
  variants: [{ id: id + "-variant", sku: id, priceVnd: price, compareAtPriceVnd: null, stockQty: 1 }],
});

beforeEach(() => {
  vi.resetAllMocks();
  db.itemSimilarity.findMany.mockResolvedValue([]);
});

it("ranks matching companion tags and preserves price filtering in returned variants", async () => {
  db.product.findFirst.mockResolvedValue(product("source", 100, "wood"));
  db.product.findMany.mockResolvedValue([product("other", 90, "glass"), product("matching", 80, "wood")]);
  const result = await recommendProducts({ sourceProductId: "source", mode: "companion", maxPrice: 100, limit: 1 });
  expect(result.products[0]).toMatchObject({ id: "matching", recommendationSource: "CONTENT" });
  expect(db.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ variants: { some: expect.objectContaining({ priceVnd: { lte: 100 }, stockQty: { gt: 0 } }) } }) }));
});

it("gives recent product history enough weight to change the home feed", async () => {
  db.product.findMany
    .mockResolvedValueOnce([product("a-other", 100, "glass"), product("z-match", 100, "wood")])
    .mockResolvedValueOnce([product("recent-iron", 100, "wood")]);

  const result = await recommendProducts({ preferences: new Map([["recent-iron", 1]]), limit: 1 });

  expect(result.products[0]?.id).toBe("z-match");
});
