import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { Prisma } from "@prisma/client";
import type { AddressInfo } from "node:net";
import { errorHandler } from "../../http/errors.js";

const { prismaMock, emailMock } = vi.hoisted(() => ({
  prismaMock: {
    $transaction: vi.fn(),
    order: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
    orderItem: { findFirst: vi.fn() },
    productReview: { create: vi.fn() },
  },
  emailMock: { recordOrderEmail: vi.fn(), notifyEmailWorker: vi.fn() },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../../http/customer-auth.js", () => ({
  optionalCustomer: (request: any, _response: unknown, next: () => void) => {
    request.customer = { id: "customer-1", sessionId: "session-1" };
    next();
  },
  requireCustomer: (request: any, response: any, next: (error?: unknown) => void) => {
    if (!request.headers["x-test-customer"]) {
      response.status(401).json({ success: false, code: "UNAUTHENTICATED" });
      return;
    }
    request.customer = { id: "customer-1", sessionId: "session-1" };
    next();
  },
}));
vi.mock("../email/email.service.js", () => emailMock);

const { checkoutRouter } = await import("./checkout.routes.js");
const app = express();
app.use(express.json());
app.use("/orders", checkoutRouter);
app.use(errorHandler);

let server: ReturnType<typeof app.listen>;
let baseUrl: string;
const orderId = "00000000-0000-4000-8000-000000000001";
const order = {
  id: orderId,
  code: "ORDER-TEST-123",
  orderStatus: "SHIPPED",
  paymentStatus: "COD_PENDING",
  paymentMethod: "COD",
  totalVnd: 250_000,
  paidVnd: 0,
  codAmountVnd: 250_000,
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  updatedAt: new Date("2026-12-02T10:00:00.000Z"),
  items: [{ productName: "Đèn bàn", variantName: null, quantity: 1, unitPriceVnd: 250_000 }],
  shipment: { provider: "GHN", trackingCode: "LADTEST", status: "CREATED" },
};


const itemId = "00000000-0000-4000-8000-000000000002";
const reviewItem = {
  id: itemId,
  variant: { productId: "product-1" },
  order: { orderStatus: "DELIVERED", customerName: "Nguyễn An", isDemo: false, code: order.code },
};

function submitReview(signedIn = true) {
  const headers = new Headers({ "content-type": "application/json" });
  if (signedIn) headers.set("x-test-customer", "yes");
  return fetch(`${baseUrl}/orders/mine/${orderId}/items/${itemId}/review`, {
    method: "POST",
    headers,
    body: JSON.stringify({ rating: 5, comment: " Rất phù hợp " }),
  });
}

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  baseUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

beforeEach(() => {
  prismaMock.$transaction.mockReset().mockImplementation(async (queries) => typeof queries === "function" ? queries(prismaMock) : Promise.all(queries));
  prismaMock.orderItem.findFirst.mockReset().mockResolvedValue(reviewItem);
  prismaMock.productReview.create.mockReset().mockResolvedValue({ id: "review-1", rating: 5 });
  prismaMock.order.findMany.mockReset().mockResolvedValue([order]);
  prismaMock.order.count.mockReset().mockResolvedValue(1);
  prismaMock.order.findFirst.mockReset().mockResolvedValue({ ...order, province: "Hồ Chí Minh", district: "Quận 1", ward: "Phường Bến Nghé", addressDetail: "1 Đường Test", shippingFeeGrossVnd: 30_000, shippingFeeCustomerVnd: 0, discountVnd: 0, note: null, events: [] });
  emailMock.recordOrderEmail.mockReset();
  emailMock.notifyEmailWorker.mockReset();
});

describe("customer order management routes", () => {
  it("requires sign-in to submit a review", async () => {
    const response = await submitReview(false);
    expect(response.status).toBe(401);
    expect(prismaMock.orderItem.findFirst).not.toHaveBeenCalled();
  });

  it("checks that the item belongs to the customer's order before accepting a review", async () => {
    prismaMock.orderItem.findFirst.mockResolvedValue(null);
    const response = await submitReview();
    expect(response.status).toBe(404);
    expect(prismaMock.orderItem.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: itemId, orderId, order: { userId: "customer-1" } },
    }));
    expect(prismaMock.productReview.create).not.toHaveBeenCalled();
  });

  it("rejects reviews for an order that is still in transit", async () => {
    prismaMock.orderItem.findFirst.mockResolvedValue({ ...reviewItem, order: { ...reviewItem.order, orderStatus: "SHIPPED" } });
    const response = await submitReview();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ORDER_NOT_DELIVERED" });
    expect(prismaMock.productReview.create).not.toHaveBeenCalled();
  });

  it("creates a review using the product and author from the delivered order", async () => {
    const response = await submitReview();
    expect(response.status).toBe(201);
    expect(prismaMock.productReview.create).toHaveBeenCalledWith({
      data: { orderItemId: itemId, productId: "product-1", reviewerName: "N. An", rating: 5, comment: "Rất phù hợp", isSample: false },
      select: { id: true, rating: true },
    });
  });

  it("returns a conflict if the item was already reviewed", async () => {
    prismaMock.productReview.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("Duplicate review", {
      code: "P2002", clientVersion: "test",
    }));
    const response = await submitReview();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "REVIEW_ALREADY_EXISTS" });
  });

  it("requires an authenticated customer for the order list", async () => {
    const response = await fetch(baseUrl + "/orders/mine");
    expect(response.status).toBe(401);
    expect(prismaMock.order.findMany).not.toHaveBeenCalled();
  });

  it("returns only a paginated list scoped to the signed-in customer", async () => {
    const response = await fetch(baseUrl + "/orders/mine?status=SHIPPED&page=2", { headers: { "x-test-customer": "yes" } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [{ id: orderId, code: order.code, shipment: { trackingCode: "LADTEST" } }], meta: { page: 2, total: 1 } });
    expect(prismaMock.order.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "customer-1", orderStatus: "SHIPPED" },
      skip: 10,
      take: 10,
    }));
  });

  it("does not return an order that is not owned by the customer", async () => {
    prismaMock.order.findFirst.mockResolvedValue(null);
    const response = await fetch(baseUrl + "/orders/mine/" + orderId, { headers: { "x-test-customer": "yes" } });
    expect(response.status).toBe(404);
    expect(prismaMock.order.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: orderId, userId: "customer-1" } }));
  });
});
