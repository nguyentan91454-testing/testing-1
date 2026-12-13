import { Prisma } from "@prisma/client";
import { Router } from "express";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { HttpError } from "../../http/errors.js";
import { prisma } from "../../lib/prisma.js";
import { optionalCustomer, requireCustomer } from "../../http/customer-auth.js";
import { calculatePrice } from "../pricing/pricing.js";
import { couponDiscount, couponIdentityHashes, requireCouponAccount } from "../pricing/coupon.js";
import { buildMockVietQr, createOrderTrackingToken, getMockPaymentStatus, hashOrderTrackingToken, matchesOrderTrackingToken, verifyOrderTrackingToken } from "./mock-payment.js";
import { notifyEmailWorker, recordOrderEmail } from "../email/email.service.js";
import { readRecommendationSession } from "../recommendations/recommendation.routes.js";
import { logger } from "../../lib/logger.js";

const checkoutSchema = z.object({
  customerName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(9).max(24),
  email: z.string().email().max(254),
  province: z.string().trim().min(2).max(100),
  district: z.string().trim().min(2).max(100),
  ward: z.string().trim().min(2).max(100),
  addressDetail: z.string().trim().min(5).max(500),
  paymentMethod: z.enum(["COD", "VIETQR"]),
  note: z.string().trim().max(1000).optional(),
});

export const checkoutRouter = Router();
const mockPaymentLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false });
const publicTrackingLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: "draft-8", legacyHeaders: false });
const customerOrdersQuery = z.object({
  status: z.enum(["ALL", "PROCESSING", "SHIPPED", "DELIVERED", "CLOSED"]).default("ALL"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});
const customerReviewInput = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(1000),
});

function checkoutPayment(orderCode: string, payment: { id: string; type: "FULL" | "DEPOSIT" | "COD"; amountVnd: number; status: "PENDING" | "SUCCEEDED" | "FAILED" } | null) {
  if (!payment || payment.status !== "PENDING") return null;
  return { id: payment.id, type: payment.type, amountVnd: payment.amountVnd, provider: "MOCK", qr: buildMockVietQr(orderCode, payment.amountVnd) };
}

function existingTrackingToken(order: { id: string; createdAt: Date; trackingTokenHash: string | null }) {
  const tracking = createOrderTrackingToken(order.id, order.createdAt);
  return matchesOrderTrackingToken(tracking.token, order.trackingTokenHash)
    ? { token: tracking.token, expiresAt: tracking.expiresAt }
    : null;
}

async function getTrackedOrderId(orderCode: string, token: string): Promise<string> {
  const verified = verifyOrderTrackingToken(token);
  if (!verified) throw new HttpError(404, "Không tìm thấy đơn hàng", "ORDER_TRACKING_NOT_FOUND");
  const order = await prisma.order.findUnique({ where: { id: verified.orderId }, select: { id: true, code: true, trackingTokenHash: true } });
  if (!order || order.code !== orderCode || !matchesOrderTrackingToken(token, order.trackingTokenHash)) throw new HttpError(404, "Không tìm thấy đơn hàng", "ORDER_TRACKING_NOT_FOUND");
  return order.id;
}

const customerOrderSelect = {
  id: true,
  code: true,
  orderStatus: true,
  paymentStatus: true,
  paymentMethod: true,
  totalVnd: true,
  paidVnd: true,
  codAmountVnd: true,
  createdAt: true,
  updatedAt: true,
  items: { select: { productName: true, variantName: true, quantity: true, unitPriceVnd: true } },
  shipment: { select: { provider: true, trackingCode: true, status: true } },
} as const;

checkoutRouter.get("/mine", requireCustomer, async (request, response, next) => {
  try {
    const query = customerOrdersQuery.parse(request.query);
    const statusFilter: Prisma.OrderWhereInput = query.status === "PROCESSING"
      ? { orderStatus: { in: ["PENDING", "CONFIRMED", "PACKING"] } }
      : query.status === "CLOSED"
        ? { orderStatus: { in: ["CANCELLED", "RETURNED"] } }
        : query.status === "ALL" ? {} : { orderStatus: query.status };
    const where = { userId: request.customer!.id, ...statusFilter };
    const [orders, total] = await prisma.$transaction([
      prisma.order.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit, select: customerOrderSelect }),
      prisma.order.count({ where }),
    ]);
    response.json({ success: true, data: orders, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } });
  } catch (error) { next(error); }
});

checkoutRouter.get("/mine/:orderId", requireCustomer, async (request, response, next) => {
  try {
    const { orderId } = z.object({ orderId: z.string().uuid() }).parse(request.params);
    const order = await prisma.order.findFirst({ where: { id: orderId, userId: request.customer!.id }, select: {
      ...customerOrderSelect,
      customerName: true,
      phone: true,
      province: true,
      district: true,
      ward: true,
      addressDetail: true,
      shippingFeeGrossVnd: true,
      shippingFeeCustomerVnd: true,
      discountVnd: true,
      subtotalVnd: true,
      note: true,
      items: {
        select: {
          ...customerOrderSelect.items.select,
          id: true,
          review: { select: { rating: true } },
        },
      },
      events: { orderBy: { createdAt: "asc" }, select: { type: true, fromStatus: true, toStatus: true, createdAt: true } },
    } });
    if (!order) throw new HttpError(404, "Không tìm thấy đơn hàng trong tài khoản.", "ORDER_NOT_FOUND");
    response.json({ success: true, data: order });
  } catch (error) { next(error); }
});

checkoutRouter.post("/mine/:orderId/items/:itemId/review", requireCustomer, async (request, response, next) => {
  try {
    const { orderId, itemId } = z.object({ orderId: z.string().uuid(), itemId: z.string().uuid() }).parse(request.params);
    const input = customerReviewInput.parse(request.body);
    const userId = request.customer!.id;

    const review = await prisma.$transaction(async (tx) => {
      const item = await tx.orderItem.findFirst({
        where: { id: itemId, orderId, order: { userId } },
        select: {
          id: true,
          variant: { select: { productId: true } },
          order: { select: { orderStatus: true, customerName: true, isDemo: true, code: true } },
        },
      });
      if (!item) throw new HttpError(404, "Không tìm thấy sản phẩm trong đơn hàng.", "ORDER_ITEM_NOT_FOUND");
      if (item.order.orderStatus !== "DELIVERED") {
        throw new HttpError(409, "Bạn có thể đánh giá sau khi đơn hàng đã giao.", "ORDER_NOT_DELIVERED");
      }

      const [firstName = "", ...otherNames] = item.order.customerName.trim().split(/\s+/);
      const lastName = otherNames.at(-1);
      const reviewerName = lastName ? `${Array.from(firstName)[0]}. ${lastName}` : firstName || "Khách hàng";
      return tx.productReview.create({
        data: {
          ...input,
          orderItemId: item.id,
          productId: item.variant.productId,
          reviewerName,
          isSample: item.order.isDemo && item.order.code.startsWith("DEMO-SEED-"),
        },
        select: { id: true, rating: true },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json({ success: true, data: review });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      next(new HttpError(409, "Sản phẩm trong đơn hàng này đã được đánh giá.", "REVIEW_ALREADY_EXISTS"));
      return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      next(new HttpError(409, "Đơn hàng vừa thay đổi. Vui lòng thử lại.", "ORDER_CHANGED"));
      return;
    }
    next(error);
  }
});

async function confirmMockPayment(orderId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order) throw new HttpError(404, "Không tìm thấy đơn hàng", "ORDER_NOT_FOUND");
    const payment = await tx.payment.findFirst({ where: { orderId, provider: "MOCK" }, orderBy: { createdAt: "desc" } });
    if (!payment) throw new HttpError(409, "Đơn hàng không có khoản thanh toán demo", "MOCK_PAYMENT_NOT_FOUND");
    if (payment.status === "SUCCEEDED") return { order, alreadyProcessed: true, emailLogId: null };
    if (payment.status !== "PENDING" || order.paymentStatus !== "DEPOSIT_PENDING" || order.orderStatus !== "PENDING") {
      throw new HttpError(409, "Khoản thanh toán không còn chờ xác nhận", "MOCK_PAYMENT_NOT_PENDING");
    }
    if (order.reservationExpiresAt && order.reservationExpiresAt <= new Date()) throw new HttpError(409, "Thời hạn thanh toán của đơn đã hết", "PAYMENT_RESERVATION_EXPIRED");
    const paidVnd = order.paidVnd + payment.amountVnd;
    const paymentStatus = getMockPaymentStatus(order.totalVnd, order.paidVnd, payment.amountVnd);
    const changedPayment = await tx.payment.updateMany({ where: { id: payment.id, status: "PENDING" }, data: { status: "SUCCEEDED", providerTxnId: `MOCK-${payment.id}` } });
    if (changedPayment.count !== 1) throw new HttpError(409, "Khoản thanh toán vừa được xử lý", "MOCK_PAYMENT_ALREADY_PROCESSED");
    const changedOrder = await tx.order.updateMany({ where: { id: order.id, paymentStatus: "DEPOSIT_PENDING", orderStatus: "PENDING" }, data: { paidVnd, paymentStatus } });
    if (changedOrder.count !== 1) throw new HttpError(409, "Đơn hàng vừa thay đổi, vui lòng tải lại", "ORDER_CHANGED");
    await tx.orderEvent.create({ data: { orderId, type: "MOCK_PAYMENT_CONFIRMED", actor: "mock-payment", payload: { paymentId: payment.id, amountVnd: payment.amountVnd } } });
    const emailLogId = await recordOrderEmail(tx, orderId, "PAYMENT_RECEIVED", order.email);
    return { order: { ...order, paidVnd, paymentStatus }, alreadyProcessed: false, emailLogId };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  if (result.emailLogId) await notifyEmailWorker(result.emailLogId);
  return { id: result.order.id, code: result.order.code, paidVnd: result.order.paidVnd, paymentStatus: result.order.paymentStatus, orderStatus: result.order.orderStatus, alreadyProcessed: result.alreadyProcessed };
}

checkoutRouter.get("/track/:orderCode", async (request, response, next) => {
  try {
    const { orderCode } = z.object({ orderCode: z.string().trim().min(8).max(40) }).parse(request.params);
    const token = z.string().min(40).max(256).parse(request.get("x-order-tracking-token"));
    const orderId = await getTrackedOrderId(orderCode, token);
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        code: true, orderStatus: true, paymentStatus: true, totalVnd: true, paidVnd: true, codAmountVnd: true,
        createdAt: true, reservationExpiresAt: true,
        items: { select: { productName: true, variantName: true, quantity: true } },
        payments: { where: { status: "PENDING" }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true, type: true, amountVnd: true, status: true } },
      },
    });
    if (!order) throw new HttpError(404, "Không tìm thấy đơn hàng", "ORDER_TRACKING_NOT_FOUND");
    const payment = order.payments[0] ?? null;
    response.json({ success: true, data: {
      code: order.code, orderStatus: order.orderStatus, paymentStatus: order.paymentStatus,
      totalVnd: order.totalVnd, paidVnd: order.paidVnd, codAmountVnd: order.codAmountVnd,
      createdAt: order.createdAt, reservationExpiresAt: order.reservationExpiresAt,
      items: order.items,
      payment: checkoutPayment(order.code, payment),
    } });
  } catch (error) { next(error); }
});

checkoutRouter.post("/track-verify", publicTrackingLimiter, async (request, response, next) => {
  try {
    const input = z.object({ orderCode: z.string().trim().min(8).max(40), phone: z.string().trim().min(9).max(24) }).parse(request.body);
    const order = await prisma.order.findFirst({
      where: { code: input.orderCode.toUpperCase(), phone: normalizePhone(input.phone) },
      select: {
        code: true, orderStatus: true, paymentStatus: true, totalVnd: true, paidVnd: true, codAmountVnd: true,
        createdAt: true, reservationExpiresAt: true,
        items: { select: { productName: true, variantName: true, quantity: true } },
        payments: { where: { status: "PENDING" }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true, type: true, amountVnd: true, status: true } },
      },
    });
    if (!order) throw new HttpError(404, "Không tìm thấy đơn hàng phù hợp với thông tin đã nhập", "ORDER_TRACKING_NOT_FOUND");
    const payment = order.payments[0] ?? null;
    response.json({ success: true, data: {
      code: order.code, orderStatus: order.orderStatus, paymentStatus: order.paymentStatus,
      totalVnd: order.totalVnd, paidVnd: order.paidVnd, codAmountVnd: order.codAmountVnd,
      createdAt: order.createdAt, reservationExpiresAt: order.reservationExpiresAt,
      items: order.items,
      payment: checkoutPayment(order.code, payment),
    } });
  } catch (error) { next(error); }
});

checkoutRouter.post("/track-verify/confirm-payment", publicTrackingLimiter, async (request, response, next) => {
  try {
    if (env.NODE_ENV === "production" && env.ALLOW_MOCK_PAYMENTS !== "true") throw new HttpError(404, "Không tìm thấy tài nguyên", "NOT_FOUND");
    const input = z.object({ orderCode: z.string().trim().min(8).max(40), phone: z.string().trim().min(9).max(24) }).parse(request.body);
    const order = await prisma.order.findFirst({ where: { code: input.orderCode.toUpperCase(), phone: normalizePhone(input.phone) }, select: { id: true } });
    if (!order) throw new HttpError(404, "Không tìm thấy đơn hàng phù hợp với thông tin đã nhập", "ORDER_TRACKING_NOT_FOUND");
    response.json({ success: true, data: await confirmMockPayment(order.id) });
  } catch (error) { next(error); }
});

checkoutRouter.get("/track/:orderCode/qr", async (request, response, next) => {
  try {
    const { orderCode } = z.object({ orderCode: z.string().trim().min(8).max(40) }).parse(request.params);
    const token = z.string().min(40).max(256).parse(request.get("x-order-tracking-token"));
    const orderId = await getTrackedOrderId(orderCode, token);
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { code: true, reservationExpiresAt: true, payments: { where: { status: "PENDING", provider: "MOCK" }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true, type: true, amountVnd: true, status: true } } } });
    if (!order) throw new HttpError(404, "Không tìm thấy đơn hàng", "ORDER_TRACKING_NOT_FOUND");
    if (order.reservationExpiresAt && order.reservationExpiresAt <= new Date()) throw new HttpError(409, "Thời hạn thanh toán của đơn đã hết", "PAYMENT_RESERVATION_EXPIRED");
    const payment = order.payments[0];
    if (!payment) throw new HttpError(409, "Đơn hàng không còn khoản thanh toán chờ xử lý", "MOCK_PAYMENT_NOT_PENDING");
    response.json({ success: true, data: { paymentId: payment.id, type: payment.type, amountVnd: payment.amountVnd, provider: "MOCK", qr: buildMockVietQr(order.code, payment.amountVnd) } });
  } catch (error) { next(error); }
});

checkoutRouter.post("/track/:orderCode/confirm-payment", mockPaymentLimiter, async (request, response, next) => {
  try {
    if (env.NODE_ENV === "production" && env.ALLOW_MOCK_PAYMENTS !== "true") {
      throw new HttpError(404, "Không tìm thấy tài nguyên", "NOT_FOUND");
    }
    const { orderCode } = z.object({ orderCode: z.string().trim().min(8).max(40) }).parse(request.params);
    const token = z.string().min(40).max(256).parse(request.get("x-order-tracking-token"));
    const orderId = await getTrackedOrderId(orderCode, token);
    response.json({ success: true, data: await confirmMockPayment(orderId) });
  } catch (error) { next(error); }
});

const checkoutPolicySchema = z.object({
  shippingFeeVnd: z.number().int().nonnegative(),
  freeShippingThresholdVnd: z.number().int().nonnegative(),
  shippingSubsidyCapVnd: z.number().int().nonnegative(),
  fullCodLimitVnd: z.number().int().positive(),
  depositLimitVnd: z.number().int().positive(),
  depositRatePercent: z.number().int().min(1).max(99),
});
type CheckoutLine = { variantId: string; sku: string; productName: string; variantName: string | null; priceVnd: number; quantity: number };

const cartCookie = "cart_session";
const mockPaymentsEnabled = env.NODE_ENV !== "production" || env.ALLOW_MOCK_PAYMENTS === "true";
const normalizePhone = (value: string) => {
  const compact = value.replace(/[\s()-]/g, "");
  const normalized = compact.startsWith("+84") ? `0${compact.slice(3)}` : compact;
  if (!/^0\d{9,10}$/.test(normalized)) throw new HttpError(400, "Số điện thoại phải bắt đầu bằng 0 hoặc +84 và có 10 đến 11 chữ số sau khi thay +84 bằng 0.", "INVALID_PHONE");
  return normalized;
};
const orderCode = () => `ORDER-${Date.now().toString(36).toUpperCase()}-${randomBytes(3).toString("hex").toUpperCase()}`;

checkoutRouter.post("/", optionalCustomer, async (request, response, next) => {
  try {
    const input = checkoutSchema.parse(request.body);
    if (input.paymentMethod === "VIETQR" && !mockPaymentsEnabled) {
      throw new HttpError(503, "Thanh toán trực tuyến chưa được cấu hình. Vui lòng chọn thanh toán khi nhận hàng.", "PAYMENT_PROVIDER_UNAVAILABLE");
    }
    const idempotencyKey = z.string().uuid().parse(request.get("idempotency-key"));
    const sessionId = request.cookies?.[cartCookie] as string | undefined;
    if (!request.customer && (!sessionId || !/^[a-f0-9]{64}$/.test(sessionId))) throw new HttpError(400, "Giỏ hàng không hợp lệ", "CART_SESSION_REQUIRED");

    const previous = await prisma.order.findUnique({ where: { idempotencyKey }, select: { id: true, code: true, totalVnd: true, paidVnd: true, codAmountVnd: true, depositRequiredVnd: true, paymentStatus: true, orderStatus: true, isDemo: true, createdAt: true, trackingTokenHash: true, payments: { where: { status: "PENDING" }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true, type: true, amountVnd: true, status: true } } } });
    if (previous) {
      const tracking = existingTrackingToken(previous);
      Object.assign(previous, { payment: checkoutPayment(previous.code, previous.payments[0] ?? null), trackingToken: tracking?.token ?? null, trackingExpiresAt: tracking?.expiresAt ?? null });
      response.status(200).json({ success: true, data: previous, message: "Đơn đã được tạo trước đó" });
      return;
    }

    const normalizedPhone = normalizePhone(input.phone);
    const order = await prisma.$transaction(async (tx) => {
      const cart = await tx.cart.findFirst({
        where: request.customer ? { userId: request.customer.id } : { sessionId: sessionId!, userId: null },
        orderBy: { updatedAt: "desc" },
        include: { coupon: true },
      });
      if (!cart) throw new HttpError(400, "Giỏ hàng đang trống", "CART_EMPTY");
      if (cart.couponId) requireCouponAccount(request.customer?.id);
      const items = await tx.cartItem.findMany({
        where: { cartId: cart.id },
        include: { variant: { include: { product: true, options: { include: { value: true } } } } },
      });
      if (items.length === 0) throw new HttpError(400, "Giỏ hàng đang trống", "CART_EMPTY");
      for (const item of items) {
        if (!item.variant) throw new HttpError(422, "Checkout bundle chưa được bật trong API này", "BUNDLE_CHECKOUT_UNAVAILABLE");
        if (!item.variant.isAvailable || item.variant.product.status !== "ACTIVE" || !item.variant.product.isActive) {
          throw new HttpError(409, "Một sản phẩm trong giỏ không còn được bán", "VARIANT_NOT_AVAILABLE");
        }
      }

      const settings = await tx.setting.findUnique({ where: { key: "checkout_policy" }, select: { value: true } });
      const policy = checkoutPolicySchema.parse(settings?.value ?? {
        shippingFeeVnd: 35_000, freeShippingThresholdVnd: 1_000_000, shippingSubsidyCapVnd: 30_000,
        fullCodLimitVnd: 1_500_000, depositLimitVnd: 4_000_000, depositRatePercent: 30,
      });
      const lines: CheckoutLine[] = items.map((item) => ({
        variantId: item.variant!.id,
        sku: item.variant!.sku,
        productName: item.variant!.product.name,
        variantName: item.variant!.options.map((option) => option.value.label).join(" / ") || null,
        priceVnd: item.variant!.priceVnd,
        quantity: item.quantity,
      }));
      const subtotalVnd = lines.reduce((sum, line) => sum + line.priceVnd * line.quantity, 0);
      let coupon = cart.couponId ? await tx.coupon.findUnique({ where: { id: cart.couponId } }) : null;
      let couponHashes: ReturnType<typeof couponIdentityHashes> | null = null;
      if (cart.couponId) {
        const now = new Date();
        if (!coupon || !coupon.isActive || coupon.startsAt > now || coupon.endsAt <= now) throw new HttpError(400, "Mã giảm giá không hợp lệ hoặc đã hết hạn", "COUPON_INVALID");
        if (subtotalVnd < coupon.minOrderVnd) throw new HttpError(400, "Giá trị đơn hàng chưa đạt mức tối thiểu của mã giảm giá", "COUPON_MIN_ORDER");
        couponHashes = couponIdentityHashes({ phone: normalizedPhone, address: `${input.province}|${input.district}|${input.ward}|${input.addressDetail}` });
        const previousCustomerOrder = await tx.order.findFirst({ where: { OR: [
          { phone: normalizedPhone },
          { province: { equals: input.province, mode: "insensitive" }, district: { equals: input.district, mode: "insensitive" }, ward: { equals: input.ward, mode: "insensitive" }, addressDetail: { equals: input.addressDetail, mode: "insensitive" } },
        ] }, select: { id: true } });
        if (coupon.newCustomerOnly && previousCustomerOrder) throw new HttpError(400, "Mã này chỉ áp dụng cho khách hàng mới", "COUPON_NEW_CUSTOMER_ONLY");
        const identityLimits = [
          { phoneHash: couponHashes.phoneHash },
          { addressHash: couponHashes.addressHash },
          ...(request.customer ? [{ userId: request.customer.id }] : []),
        ];
        const redemptions = await tx.couponRedemption.count({ where: { couponId: coupon.id, OR: identityLimits } });
        if (coupon.perUserLimit <= redemptions) throw new HttpError(400, "Bạn đã sử dụng hết lượt của mã giảm giá này", "COUPON_USER_LIMIT_REACHED");
        const totalRedemptions = await tx.couponRedemption.count({ where: { couponId: coupon.id } });
        if (coupon.totalLimit !== null && totalRedemptions >= coupon.totalLimit) throw new HttpError(400, "Mã giảm giá đã hết lượt sử dụng", "COUPON_LIMIT_REACHED");
      }
      const price = calculatePrice({
        subtotalVnd,
        shippingFeeGrossVnd: policy.shippingFeeVnd,
        freeShippingThresholdVnd: policy.freeShippingThresholdVnd,
        shippingSubsidyCapVnd: policy.shippingSubsidyCapVnd,
        discount: coupon ? couponDiscount(coupon) : null,
      });
      const risk = await tx.customerRisk.findUnique({ where: { phone: normalizedPhone } });
      const highRisk = (risk?.returnedCount ?? 0) > 0 || (risk?.boomCount ?? 0) > 0;
      const totalVnd = price.totalVnd;
      let requiredPaymentVnd = 0;
      if (input.paymentMethod === "VIETQR" || highRisk || totalVnd > policy.depositLimitVnd) {
        requiredPaymentVnd = totalVnd;
      } else if (totalVnd >= policy.fullCodLimitVnd) {
        requiredPaymentVnd = Number((BigInt(totalVnd) * BigInt(policy.depositRatePercent)) / 100n);
      }
      if (requiredPaymentVnd > 0 && !mockPaymentsEnabled) {
        throw new HttpError(503, "Đơn hàng này cần thanh toán trước nhưng cổng thanh toán chưa được cấu hình.", "PAYMENT_PROVIDER_UNAVAILABLE");
      }
      if (input.paymentMethod === "COD" && requiredPaymentVnd === totalVnd && totalVnd > 0) {
        throw new HttpError(400, "Đơn này cần thanh toán trước qua VietQR", "PREPAYMENT_REQUIRED");
      }

      for (const line of lines) {
        const reserved = await tx.variant.updateMany({
          where: { id: line.variantId, isAvailable: true, stockQty: { gte: line.quantity } },
          data: { stockQty: { decrement: line.quantity } },
        });
        if (reserved.count !== 1) throw new HttpError(409, "Sản phẩm vừa hết tồn kho, vui lòng tải lại giỏ hàng", "INSUFFICIENT_STOCK");
      }

      const code = orderCode();
      const created = await tx.order.create({
        data: {
          code,
          idempotencyKey,
          userId: request.customer?.id ?? null,
          customerName: input.customerName,
          phone: normalizedPhone,
          email: input.email.toLowerCase(),
          province: input.province,
          district: input.district,
          ward: input.ward,
          addressDetail: input.addressDetail,
          subtotalVnd: price.subtotalVnd,
          discountVnd: price.discountVnd,
          shippingFeeGrossVnd: price.shippingFeeGrossVnd,
          shippingFeeCustomerVnd: price.shippingFeeCustomerVnd,
          shippingSubsidyVnd: price.shippingSubsidyVnd,
          totalVnd,
          couponId: coupon?.id ?? null,
          depositRequiredVnd: requiredPaymentVnd,
          paidVnd: 0,
          codAmountVnd: totalVnd - requiredPaymentVnd,
          paymentMethod: input.paymentMethod,
          orderStatus: "PENDING",
          paymentStatus: requiredPaymentVnd > 0 ? "DEPOSIT_PENDING" : "COD_PENDING",
          reservationExpiresAt: requiredPaymentVnd > 0 ? new Date(Date.now() + 30 * 60_000) : null,
          isDemo: env.NODE_ENV !== "production",
          ...(input.note === undefined ? {} : { note: input.note }),
        },
      });
      const tracking = createOrderTrackingToken(created.id, created.createdAt);
      await tx.order.update({ where: { id: created.id }, data: { trackingTokenHash: hashOrderTrackingToken(tracking.token) } });
      await tx.orderItem.createMany({ data: lines.map((line) => ({
        orderId: created.id,
        variantId: line.variantId,
        sku: line.sku,
        productName: line.productName,
        variantName: line.variantName,
        unitPriceVnd: line.priceVnd,
        quantity: line.quantity,
      })) });
      if (coupon && couponHashes) {
        await tx.couponRedemption.create({ data: {
          couponId: coupon.id,
          orderId: created.id,
          userId: request.customer?.id ?? null,
          phone: normalizedPhone,
          phoneHash: couponHashes.phoneHash,
          addressHash: couponHashes.addressHash,
          isNewCustomer: coupon.newCustomerOnly,
        } });
      }
      let createdPayment = null;
      if (requiredPaymentVnd > 0) {
        createdPayment = await tx.payment.create({ data: {
          orderId: created.id,
          provider: "MOCK",
          type: requiredPaymentVnd === totalVnd ? "FULL" : "DEPOSIT",
          amountVnd: requiredPaymentVnd,
          status: "PENDING",
        } });
      }
      await tx.orderEvent.create({ data: { orderId: created.id, type: "CHECKOUT_CREATED", toStatus: "PENDING", actor: "customer" } });
      const emailLogId = await recordOrderEmail(tx, created.id, "ORDER_CONFIRMATION", created.email);
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({ where: { id: cart.id }, data: { couponId: null } });
      return { order: created, payment: createdPayment, emailLogId, tracking, productIds: [...new Set(items.map((item) => item.variant!.productId))] };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    const { order: createdOrder, payment: createdPayment } = order;
    const recommendationSession = readRecommendationSession(request);
    if (recommendationSession) {
      await prisma.interactionEvent.createMany({ data: order.productIds.map((productId) => ({ sessionId: recommendationSession, userId: request.customer?.id ?? null, productId, type: "PURCHASE" as const, context: { orderId: createdOrder.id, demo: createdOrder.isDemo } })) })
        .catch((err: unknown) => logger.warn({ err }, "Could not record checkout recommendation activity"));
    }
    await notifyEmailWorker(order.emailLogId);
    response.status(201).json({
      success: true,
      data: { id: createdOrder.id, code: createdOrder.code, totalVnd: createdOrder.totalVnd, paidVnd: createdOrder.paidVnd, paymentStatus: createdOrder.paymentStatus, orderStatus: createdOrder.orderStatus, codAmountVnd: createdOrder.codAmountVnd, depositRequiredVnd: createdOrder.depositRequiredVnd, payment: checkoutPayment(createdOrder.code, createdPayment), trackingToken: order.tracking.token, trackingExpiresAt: order.tracking.expiresAt, isDemo: createdOrder.isDemo },
      message: "Đơn hàng đã được tạo",
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const idempotencyKey = request.get("idempotency-key");
      if (idempotencyKey) {
        const previous = await prisma.order.findUnique({ where: { idempotencyKey }, select: { id: true, code: true, totalVnd: true, paymentStatus: true, orderStatus: true, createdAt: true, trackingTokenHash: true, payments: { where: { status: "PENDING" }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true, type: true, amountVnd: true, status: true } } } });
        if (previous) {
          const tracking = existingTrackingToken(previous);
          response.status(200).json({ success: true, data: { ...previous, payment: checkoutPayment(previous.code, previous.payments[0] ?? null), trackingToken: tracking?.token ?? null, trackingExpiresAt: tracking?.expiresAt ?? null } });
          return;
        }
      }
    }
    next(error);
  }
});

