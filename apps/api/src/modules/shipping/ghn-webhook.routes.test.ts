import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { errorHandler } from "../../http/errors.js";

const { prismaMock, emailMock } = vi.hoisted(() => ({
  prismaMock: {
    shipment: { findFirst: vi.fn(), update: vi.fn() },
    order: { update: vi.fn() },
    orderEvent: { create: vi.fn() },
    $transaction: vi.fn(),
  },
  emailMock: { recordOrderEmail: vi.fn(), notifyEmailWorker: vi.fn() },
}));
vi.mock("../../lib/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../email/email.service.js", () => emailMock);

const { ghnWebhookRouter } = await import("./ghn-webhook.routes.js");
const app = express();
app.use(express.json());
app.use("/webhooks/ghn", ghnWebhookRouter);
app.use(errorHandler);

let server: ReturnType<typeof app.listen>;
let baseUrl: string;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  baseUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock));
  prismaMock.shipment.findFirst.mockResolvedValue({
    id: "shipment-id",
    orderId: "00000000-0000-4000-8000-000000000001",
    status: "WAITING_FOR_PICKUP",
    order: { orderStatus: "PACKING", email: "customer@example.com", deliveredAt: null },
  });
  prismaMock.orderEvent.create.mockResolvedValue({});
  prismaMock.shipment.update.mockResolvedValue({});
  prismaMock.order.update.mockResolvedValue({});
  emailMock.recordOrderEmail.mockResolvedValue("email-log-id");
  emailMock.notifyEmailWorker.mockResolvedValue(undefined);
});

describe("GHN order status webhook", () => {
  it("maps picked to SHIPPED and queues the shipping notification", async () => {
    const response = await fetch(baseUrl + "/webhooks/ghn/order-status", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ghn-webhook-secret": "test-webhook-secret-123456" },
      body: JSON.stringify({ ShopID: 12345, OrderCode: "LADTEST", Type: "switch_status", Status: "picked", Time: "2026-12-04T03:00:00Z" }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, found: true, changed: true });
    expect(prismaMock.shipment.update).toHaveBeenCalledWith({ where: { id: "shipment-id" }, data: { status: "IN_TRANSIT", rawPayload: { ghn: { lastOrderCode: "LADTEST", lastStatus: "picked", lastEventAt: "2026-12-04T03:00:00.000Z" } } } });
    expect(prismaMock.order.update).toHaveBeenCalledWith({ where: { id: "00000000-0000-4000-8000-000000000001" }, data: { orderStatus: "SHIPPED" } });
    expect(emailMock.recordOrderEmail).toHaveBeenCalledWith(prismaMock, "00000000-0000-4000-8000-000000000001", "ORDER_SHIPPED", "customer@example.com");
  });

  it("ignores a repeated callback without creating another event or email", async () => {
    prismaMock.shipment.findFirst
      .mockResolvedValueOnce({
        id: "shipment-id",
        orderId: "00000000-0000-4000-8000-000000000001",
        status: "WAITING_FOR_PICKUP",
        rawPayload: null,
        order: { orderStatus: "PACKING", email: "customer@example.com", deliveredAt: null },
      })
      .mockResolvedValueOnce({
        id: "shipment-id",
        orderId: "00000000-0000-4000-8000-000000000001",
        status: "IN_TRANSIT",
        rawPayload: { ghn: { lastStatus: "picked", lastEventAt: "2026-12-04T03:00:00.000Z" } },
        order: { orderStatus: "SHIPPED", email: "customer@example.com", deliveredAt: null },
      });

    const payload = { ShopID: 12345, OrderCode: "LADTEST", Type: "switch_status", Status: "picked", Time: "2026-12-04T03:00:00Z" };
    const headers = { "content-type": "application/json", "x-ghn-webhook-secret": "test-webhook-secret-123456" };
    const first = await fetch(baseUrl + "/webhooks/ghn/order-status", { method: "POST", headers, body: JSON.stringify(payload) });
    const second = await fetch(baseUrl + "/webhooks/ghn/order-status", { method: "POST", headers, body: JSON.stringify(payload) });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(prismaMock.orderEvent.create).toHaveBeenCalledOnce();
    expect(emailMock.recordOrderEmail).toHaveBeenCalledOnce();
  });

  it("rejects callbacks for another GHN shop", async () => {
    const response = await fetch(baseUrl + "/webhooks/ghn/order-status", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ghn-webhook-secret": "test-webhook-secret-123456" },
      body: JSON.stringify({ ShopID: 99999, OrderCode: "LADTEST", Status: "picked" }),
    });

    expect(response.status).toBe(401);
    expect(prismaMock.shipment.findFirst).not.toHaveBeenCalled();
  });
});
