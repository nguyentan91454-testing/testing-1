import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { HttpError } from "../../http/errors.js";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { recordAdminChange } from "./admin-audit.js";
import { assertOrderTransition } from "../orders/order-state.js";
import { notifyEmailWorker, recordOrderEmail } from "../email/email.service.js";
import { createMockShipment } from "../shipping/mock-shipping.js";
import { createGhnStagingShipment } from "../shipping/ghn.js";

export const adminShippingRouter = Router();
const shippingInputSchema = z.object({
  provider: z.string().trim().min(2).max(40).optional(),
  trackingCode: z.string().trim().min(2).max(120).optional(),
}).strict();

adminShippingRouter.get("/shipping/config", (_request, response) => {
  const staging = env.GHN_MODE === "staging";
  response.json({
    success: true,
    data: { mode: staging ? "staging" : "mock", provider: staging ? "GHN" : "MOCK", ready: !staging || Boolean(env.GHN_TOKEN && env.GHN_SHOP_ID) },
  });
});

adminShippingRouter.get("/orders/:orderId/shipment", async (request, response, next) => {
  try {
    const { orderId } = z.object({ orderId: z.string().uuid() }).parse(request.params);
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!order) throw new HttpError(404, "Order not found", "ORDER_NOT_FOUND");

    const shipment = await prisma.shipment.findUnique({ where: { orderId } });
    if (!shipment) throw new HttpError(404, "Shipment not found", "SHIPMENT_NOT_FOUND");
    response.json({ success: true, data: shipment });
  } catch (error) { next(error); }
});

adminShippingRouter.post("/orders/:orderId/shipment", async (request, response, next) => {
  try {
    const { orderId } = z.object({ orderId: z.string().uuid() }).parse(request.params);
    const input = shippingInputSchema.parse(request.body ?? {});
    if (env.NODE_ENV === "production" && (!input.provider || !input.trackingCode)) {
      throw new HttpError(400, "Production requires the carrier name and tracking code before shipping an order", "SHIPPING_DETAILS_REQUIRED");
    }

    let ghnLabel: Awaited<ReturnType<typeof createGhnStagingShipment>> | null = null;
    if (env.GHN_MODE === "staging") {
      const orderForGhn = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
          id: true, code: true, customerName: true, phone: true, province: true, district: true, ward: true, addressDetail: true,
          isDemo: true, orderStatus: true, paymentStatus: true, depositRequiredVnd: true, shippingFeeCustomerVnd: true, shippingFeeGrossVnd: true, codAmountVnd: true,
          shipment: { select: { id: true } },
          items: { select: { productName: true, sku: true, quantity: true, unitPriceVnd: true, variant: { select: { weightG: true, packLengthMm: true, packWidthMm: true, packHeightMm: true } } } },
        },
      });
      if (!orderForGhn) throw new HttpError(404, "Order not found", "ORDER_NOT_FOUND");
      if (orderForGhn.shipment) throw new HttpError(409, "A shipment already exists for this order", "SHIPMENT_ALREADY_EXISTS");
      if (orderForGhn.orderStatus !== "PACKING") throw new HttpError(409, "Order must be PACKING before a shipment can be created", "ORDER_NOT_READY_TO_SHIP");
      if (!orderForGhn.isDemo) throw new HttpError(409, "GHN staging only accepts demo orders", "GHN_DEMO_ORDERS_ONLY");
      try {
        assertOrderTransition({ orderStatus: orderForGhn.orderStatus, paymentStatus: orderForGhn.paymentStatus, requiresDeposit: orderForGhn.depositRequiredVnd > 0 }, "SHIPPED");
      } catch (error) {
        throw new HttpError(409, error instanceof Error ? error.message : "Order cannot be shipped", "ORDER_NOT_READY_TO_SHIP");
      }
      ghnLabel = await createGhnStagingShipment(orderForGhn);
    }

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          code: true,
          email: true,
          orderStatus: true,
          paymentStatus: true,
          depositRequiredVnd: true,
          shippingFeeGrossVnd: true,
          codAmountVnd: true,
          shipment: { select: { id: true } },
        },
      });
      if (!order) throw new HttpError(404, "Order not found", "ORDER_NOT_FOUND");
      if (order.shipment) throw new HttpError(409, "A shipment already exists for this order", "SHIPMENT_ALREADY_EXISTS");
      if (order.orderStatus !== "PACKING") throw new HttpError(409, "Order must be PACKING before a shipment can be created", "ORDER_NOT_READY_TO_SHIP");

      try {
        assertOrderTransition({
          orderStatus: order.orderStatus,
          paymentStatus: order.paymentStatus,
          requiresDeposit: order.depositRequiredVnd > 0,
        }, "SHIPPED");
      } catch (error) {
        throw new HttpError(409, error instanceof Error ? error.message : "Order cannot be shipped", "ORDER_NOT_READY_TO_SHIP");
      }

      const changed = await tx.order.updateMany({
        where: { id: orderId, orderStatus: "PACKING", paymentStatus: order.paymentStatus },
        data: { orderStatus: "SHIPPED" },
      });
      if (changed.count !== 1) throw new HttpError(409, "Order changed concurrently; reload and retry", "ORDER_CHANGED_CONCURRENTLY");

      const label = ghnLabel ?? (env.NODE_ENV === "production"
        ? {
            provider: input.provider!,
            trackingCode: input.trackingCode!,
            status: "CREATED",
            feeGrossVnd: order.shippingFeeGrossVnd,
            codAmountVnd: order.codAmountVnd,
            rawPayload: { manual: true, orderCode: order.code, createdAt: new Date().toISOString() },
          }
        : createMockShipment({
            orderCode: order.code,
            shippingFeeGrossVnd: order.shippingFeeGrossVnd,
            codAmountVnd: order.codAmountVnd,
          }));
      const shipment = await tx.shipment.create({ data: { orderId, ...label } });
      await tx.orderEvent.create({
        data: {
          orderId,
          type: "STATUS_CHANGED",
          fromStatus: "PACKING",
          toStatus: "SHIPPED",
          actor: `admin:${request.admin!.id}`,
          payload: { shipmentId: shipment.id, trackingCode: shipment.trackingCode, provider: shipment.provider },
        },
      });
      const emailLogId = await recordOrderEmail(tx, orderId, "ORDER_SHIPPED", order.email);
      await recordAdminChange(tx, {
        adminId: request.admin!.id,
        action: "SHIPMENT_CREATED",
        entity: "Shipment",
        entityId: shipment.id,
        after: { orderId, provider: shipment.provider, trackingCode: shipment.trackingCode, codAmountVnd: shipment.codAmountVnd },
      });
      return { shipment, emailLogId };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    await notifyEmailWorker(result.emailLogId);
    response.status(201).json({ success: true, data: result.shipment });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      next(new HttpError(409, "A shipment already exists for this order", "SHIPMENT_ALREADY_EXISTS"));
      return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      next(new HttpError(409, "Order changed concurrently; reload and retry", "ORDER_CHANGED_CONCURRENTLY"));
      return;
    }
    next(error);
  }
});
