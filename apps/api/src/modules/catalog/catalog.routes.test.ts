import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { errorHandler } from "../../http/errors.js";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    product: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
    productReview: { aggregate: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock("../../lib/prisma.js", () => ({ prisma: prismaMock }));

const { catalogRouter } = await import("./catalog.routes.js");
const app = express();
app.use("/products", catalogRouter);
app.use(errorHandler);
let server: ReturnType<typeof app.listen>;
let baseUrl: string;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});
beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.$queryRaw.mockResolvedValue([{ id: "matching-product" }]);
  prismaMock.product.findMany.mockResolvedValue([]);
  prismaMock.product.count.mockResolvedValue(0);
  prismaMock.$transaction.mockResolvedValue([[], 0]);
});

it("searches product names without searching descriptions", async () => {
  const response = await fetch(`${baseUrl}/products?q=${encodeURIComponent("ghế")}`);

  expect(response.status).toBe(200);
  const [statement] = prismaMock.$queryRaw.mock.calls[0]!;
  expect(statement.sql).toContain("immutable_unaccent(lower(name))");
  expect(statement.sql).not.toContain("description");
  expect(statement.values).toEqual(["ghế"]);
  expect(prismaMock.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { AND: expect.arrayContaining([{ id: { in: ["matching-product"] } }]) },
  }));
});

it("applies appliance filters together with the category", async () => {
  const response = await fetch(`${baseUrl}/products?category=home-appliances&maxPower=1500&minCapacity=1.5&minCoverage=20`);
  expect(response.status).toBe(200);
  expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(3);
  const statements = prismaMock.$queryRaw.mock.calls.map(([statement]) => statement);
  expect(statements.map((statement) => statement.values)).toEqual([
    ["power_w", 1500], ["capacity_l", 1.5], ["coverage_m2", 20],
  ]);
  expect(statements[0].sql).toContain("<=");
  expect(statements[1].sql).toContain(">=");
  expect(prismaMock.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { AND: expect.arrayContaining([
      { id: { in: ["matching-product"] } },
      { categories: { some: { category: { OR: [
        { slug: "home-appliances" }, { parent: { slug: "home-appliances" } },
      ] } } } },
    ]) },
  }));
});

it("rejects negative appliance filter values", async () => {
  const response = await fetch(`${baseUrl}/products?minCapacity=-1`);
  expect(response.status).toBe(400);
  expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
});

it("identifies invalid price and lumen ranges", async () => {
  const response = await fetch(baseUrl + "/products?minPrice=20&maxPrice=10&minLumens=200&maxLumens=100");
  expect(response.status).toBe(400);
  const body = await response.json();
  expect(body.message).toContain("Giá tối thiểu phải nhỏ hơn hoặc bằng giá tối đa.");
  expect(body.message).toContain("Quang thông tối thiểu phải nhỏ hơn hoặc bằng quang thông tối đa.");
});

it("uses only verified purchases for the public review average and count", async () => {
  const sample = { id: "sample-1", reviewerName: "Khách mẫu", rating: 4, comment: "Ánh sáng dịu", createdAt: "2026-12-01T10:00:00.000Z" };
  prismaMock.product.findFirst.mockResolvedValue({ id: "product-1" });
  prismaMock.$transaction.mockResolvedValue([{ _avg: { rating: null }, _count: { _all: 0 } }, [], [sample]]);

  const response = await fetch(`${baseUrl}/products/den-ban/reviews`);

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ data: { reviews: [], samples: [sample], total: 0, averageRating: null } });
  expect(prismaMock.productReview.aggregate).toHaveBeenCalledWith(expect.objectContaining({
    where: { productId: "product-1", isSample: false },
  }));
});
