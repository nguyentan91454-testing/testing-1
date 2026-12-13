import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { errorHandler } from "../../http/errors.js";
import { normalizeCouponCode } from "../pricing/coupon.js";

const mocks = vi.hoisted(() => ({ create: vi.fn(), transaction: vi.fn(), audit: vi.fn() }));
vi.mock("../../lib/prisma.js", () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock("./admin-audit.js", () => ({ recordAdminChange: mocks.audit }));

const { adminCommerceRouter } = await import("./admin.commerce.routes.js");
const app = express();
app.use(express.json());
app.use((request, _response, next) => { request.admin = { id: "admin", sessionId: "session" }; next(); });
app.use(adminCommerceRouter);
app.use(errorHandler);
let server: ReturnType<typeof app.listen>;
let baseUrl: string;

beforeAll(async () => {
  mocks.create.mockImplementation(({ data }) => ({ id: "coupon", ...data }));
  mocks.transaction.mockImplementation((callback) => callback({ coupon: { create: mocks.create } }));
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  baseUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});
afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });

it("creates a coupon with a percent sign and preserves it when normalized for cart lookup", async () => {
  const response = await fetch(baseUrl + "/coupons", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: " giam10% ", type: "PERCENT", value: 10, startsAt: "2026-01-01T00:00:00Z", endsAt: "2027-01-01T00:00:00Z" }),
  });
  expect(response.status).toBe(201);
  expect((await response.json()).data.code).toBe("GIAM10%");
  expect(normalizeCouponCode(" giam10% ")).toBe("GIAM10%");
});

it("explains which coupon code characters are allowed", async () => {
  const response = await fetch(baseUrl + "/coupons", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: "GIAM 10%", type: "PERCENT", value: 10, startsAt: "2026-01-01T00:00:00Z", endsAt: "2027-01-01T00:00:00Z" }),
  });
  expect(response.status).toBe(400);
  expect((await response.json()).message).toContain("dấu %");
});
