import { Router } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "../../config/env.js";
import { HttpError } from "../../http/errors.js";
import { prisma } from "../../lib/prisma.js";
import { notifyEmailWorker, recordOrderEmail } from "../email/email.service.js";

const webhookSchema = z.object({
  ShopID: z.coerce.number().int().positive(),
  OrderCode: z.string().trim().min(1).max(64),
  ClientOrderCode: z.string().trim().max(64).optional(),
  Type: z.string().trim().optional(),
  Status: z.string().trim().min(1).max(64),
  ReasonCode: z.string().trim().max(120).optional(),
  Time: z.string().trim().max(80).optional(),
});

const shipmentStatusRank: Record<string, number> = {
  WAITING_FOR_PICKUP: 10,
  IN_TRANSIT: 20,
  DELIVERING: 30,
  DELIVERED: 40,
  DELIVERY_FAILED: 35,
  RETURNING: 50,
  RETURNED: 60,
  CANCELLED: 60,
  DAMAGE: 60,
  LOST: 60,
};

type StatusUpdate = {
  shipmentStatus: string;
  orderStatus?: "SHIPPED" | "DELIVERED" | "RETURNED" | "CANCELLED" | "COMPLAINT";
};

function mapStatus(status: string): StatusUpdate | null {
  switch (status.toLowerCase()) {
    case "ready_to_pick":
    case "picking":
    case "money_collect_picking":
      return { shipmentStatus: "WAITING_FOR_PICKUP" };
    case "picked":
      return { shipmentStatus: "IN_TRANSIT", orderStatus: "SHIPPED" };
    case "storing":
    case "transporting":
    case "sorting":
      return { shipmentStatus: "IN_TRANSIT" };
    case "delivering":
      return { shipmentStatus: "DELIVERING" };
    case "delivered":
      return { shipmentStatus: "DELIVERED", orderStatus: "DELIVERED" };
    case "delivery_fail":
      return { shipmentStatus: "DELIVERY_FAILED" };
    case "waiting_to_return":
    case "returning":
      return { shipmentStatus: "RETURNING" };
    case "returned":
    case "return_fail":
      return { shipmentStatus: "RETURNED", orderStatus: "RETURNED" };
    case "cancel":
    case "cancelled":
      return { shipmentStatus: "CANCELLED", orderStatus: "CANCELLED" };
    case "damage":
    case "lost":
      return { shipmentStatus: status.toUpperCase(), orderStatus: "COMPLAINT" };
    default:
      return null;
  }
}

export const ghnWebhookRouter = Router();

ghnWebhookRouter.post("/order-status", async (request, response, next) => {
  try {
    if (env.NODE_ENV === "production") throw new HttpError(503, "Webhook GHN staging chưa bật trong môi trường production.", "GHN_STAGING_DISABLED");
    if (!env.GHN_WEBHOOK_SECRET) throw new HttpError(503, "Chưa cấu hình GHN_WEBHOOK_SECRET.", "GHN_WEBHOOK_NOT_CONFIGURED");
    if (!env.GHN_SHOP_ID) throw new HttpError(503, "Chưa cấu hình GHN_SHOP_ID.", "GHN_WEBHOOK_NOT_CONFIGURED");
    const suppliedSecret = Buffer.from(request.get("x-ghn-webhook-secret") ?? "");
    const expectedSecret = Buffer.from(env.GHN_WEBHOOK_SECRET);
    if (!timingSafeEqual(createHash("sha256").update(suppliedSecret).digest(), createHash("sha256").update(expectedSecret).digest())) {
      throw new HttpError(401, "Webhook GHN không hợp lệ.", "GHN_WEBHOOK_UNAUTHORIZED");
    }

    const input = webhookSchema.parse(request.body);
    if (String(input.ShopID) !== env.GHN_SHOP_ID) {
      throw new HttpError(401, "Webhook GHN không thuộc shop đã cấu hình.", "GHN_WEBHOOK_SHOP_MISMATCH");
    }
    const update = mapStatus(input.Status);
    if (!update) {
      response.status(202).json({ success: true, ignored: true, reason: "UNMAPPED_STATUS" });
      return;
    }

    const result = await prisma.$transaction(async (tx) => {
      const shipment = await tx.shipment.findFirst({
        where: { provider: "GHN", trackingCode: input.OrderCode },
        select: { id: true, orderId: true, status: true, rawPayload: true, order: { select: { orderStatus: true, email: true, deliveredAt: true } } },
      });
      if (!shipment) return { found: false as const, changed: false, emailLogId: null };

      const previousPayload = shipment.rawPayload && typeof shipment.rawPayload === "object" && !Array.isArray(shipment.rawPayload)
        ? shipment.rawPayload as Record<string, unknown>
        : {};
      const previousGhn = previousPayload.ghn && typeof previousPayload.ghn === "object" && !Array.isArray(previousPayload.ghn)
        ? previousPayload.ghn as Record<string, unknown>
        : {};
      const eventTime = input.Time ? Date.parse(input.Time) : Number.NaN;
      const previousEventTime = typeof previousGhn.lastEventAt === "string" ? Date.parse(previousGhn.lastEventAt) : Number.NaN;
      if (Number.isFinite(eventTime) && Number.isFinite(previousEventTime) && eventTime <= previousEventTime) {
        return { found: true as const, changed: false, emailLogId: null };
      }
      const currentRank = shipmentStatusRank[shipment.status] ?? 0;
      const nextRank = shipmentStatusRank[update.shipmentStatus] ?? 0;
      if (!Number.isFinite(eventTime) && nextRank < currentRank) {
        return { found: true as const, changed: false, emailLogId: null };
      }

      const orderStatus = update.orderStatus === "SHIPPED" && ["PACKING", "COMPLAINT"].includes(shipment.order.orderStatus)
        ? update.orderStatus
          : update.orderStatus === "DELIVERED" && ["SHIPPED", "COMPLAINT"].includes(shipment.order.orderStatus)
          ? update.orderStatus
          : update.orderStatus === "RETURNED" && ["SHIPPED", "DELIVERED", "COMPLAINT"].includes(shipment.order.orderStatus)
            ? update.orderStatus
            : update.orderStatus === "CANCELLED" && ["PACKING", "COMPLAINT"].includes(shipment.order.orderStatus)
              ? update.orderStatus
              : update.orderStatus === "COMPLAINT" && !["CANCELLED", "RETURNED"].includes(shipment.order.orderStatus)
                ? update.orderStatus
                : undefined;

      let changedOrderStatus = orderStatus !== shipment.order.orderStatus ? orderStatus : undefined;
      const shipmentChanged = shipment.status !== update.shipmentStatus;
      if (!changedOrderStatus && !shipmentChanged) return { found: true as const, changed: false, emailLogId: null };

      const sanitizedPayload = {
        ...previousPayload,
        ghn: {
          lastOrderCode: input.OrderCode,
          lastStatus: input.Status,
          ...(Number.isFinite(eventTime) ? { lastEventAt: new Date(eventTime).toISOString() } : {}),
          ...(input.ReasonCode ? { lastReasonCode: input.ReasonCode } : {}),
        },
      };
      await tx.shipment.update({ where: { id: shipment.id }, data: { status: update.shipmentStatus, rawPayload: sanitizedPayload } });
      if (changedOrderStatus === "DELIVERED") {
        const changed = await tx.order.updateMany({
          where: { id: shipment.orderId, orderStatus: shipment.order.orderStatus, deliveredAt: shipment.order.deliveredAt },
          data: { orderStatus: changedOrderStatus, deliveredAt: shipment.order.deliveredAt ?? (Number.isFinite(eventTime) ? new Date(eventTime) : new Date()) },
        });
        if (changed.count !== 1) changedOrderStatus = undefined;
      } else if (changedOrderStatus) {
        await tx.order.update({ where: { id: shipment.orderId }, data: { orderStatus: changedOrderStatus } });
      }
      if (!changedOrderStatus && !shipmentChanged) return { found: true as const, changed: false, emailLogId: null };
      await tx.orderEvent.create({
        data: {
          orderId: shipment.orderId,
          type: "GHN_STATUS_UPDATED",
          ...(changedOrderStatus ? { fromStatus: shipment.order.orderStatus, toStatus: changedOrderStatus } : {}),
          actor: "ghn:webhook",
          payload: { shopId: input.ShopID, orderCode: input.OrderCode, ghnStatus: input.Status, ...(input.Time ? { time: input.Time } : {}), mappedShipmentStatus: update.shipmentStatus },
        },
      });

      const emailType = changedOrderStatus === "SHIPPED" ? "ORDER_SHIPPED"
        : changedOrderStatus === "CANCELLED" ? "ORDER_CANCELLED"
        : changedOrderStatus === "DELIVERED" && !shipment.order.deliveredAt ? "ORDER_DELIVERED"
        : null;
      const emailLogId = emailType
        ? await recordOrderEmail(tx, shipment.orderId, emailType, shipment.order.email)
        : null;
      return { found: true as const, changed: true, emailLogId };
    });

    if (result.emailLogId) await notifyEmailWorker(result.emailLogId);
    response.status(200).json({ success: true, found: result.found, changed: result.changed });
  } catch (error) {
    next(error);
  }
});
