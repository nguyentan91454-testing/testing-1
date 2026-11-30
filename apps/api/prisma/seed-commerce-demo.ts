import { createHash } from "node:crypto";
import type { OrderStatus, PaymentStatus, Prisma, PrismaClient } from "@prisma/client";
import { calculatePrice } from "../src/modules/pricing/pricing.js";

const customers = {
  an: { name: "Nguyễn Minh An (Demo)", suffix: "3101", province: "Hà Nội", ward: "Cầu Giấy" },
  linh: { name: "Trần Khánh Linh (Demo)", suffix: "3102", province: "Hồ Chí Minh", ward: "Tân Định" },
  khang: { name: "Lê Duy Khang (Demo)", suffix: "3103", province: "Đà Nẵng", ward: "Hải Châu" },
  vy: { name: "Phạm Thảo Vy (Demo)", suffix: "3104", province: "Hải Phòng", ward: "Gia Viên" },
  dat: { name: "Võ Thành Đạt (Demo)", suffix: "3105", province: "Cần Thơ", ward: "Ninh Kiều" },
  ha: { name: "Bùi Thanh Hà (Demo)", suffix: "3106", province: "Huế", ward: "Thuận Hóa" },
} as const;

type CustomerKey = keyof typeof customers;
type PaymentScenario = "COD_PENDING" | "COD_COLLECTED" | "DEPOSIT_PAID" | "PAID" | "DEPOSIT_PENDING" | "EXPIRED";

type DemoOrder = {
  number: number;
  customer: CustomerKey;
  daysAgo: number;
  status: OrderStatus;
  payment: PaymentScenario;
  items: readonly (readonly [sku: string, quantity: number])[];
};

const orders: readonly DemoOrder[] = [
  { number: 1, customer: "an", daysAgo: 15, status: "DELIVERED", payment: "PAID", items: [["AN-NH-01", 2], ["MO-DB-01", 1], ["HD-TBL-003", 2]] },
  { number: 2, customer: "linh", daysAgo: 13, status: "DELIVERED", payment: "COD_COLLECTED", items: [["HD-TEX-002", 2], ["HD-ARO-001", 2]] },
  { number: 3, customer: "khang", daysAgo: 12, status: "DELIVERED", payment: "PAID", items: [["HA-KIT-001", 2], ["HA-KIT-005", 1]] },
  { number: 4, customer: "vy", daysAgo: 10, status: "DELIVERED", payment: "PAID", items: [["LU-OT-01", 1], ["HD-TEX-001", 1], ["HD-WAL-002", 1]] },
  { number: 5, customer: "dat", daysAgo: 8, status: "DELIVERED", payment: "PAID", items: [["HA-AIR-001", 1], ["HA-AIR-006", 1]] },
  { number: 6, customer: "ha", daysAgo: 7, status: "DELIVERED", payment: "PAID", items: [["AN-NH-01", 1], ["HD-TBL-003", 1], ["HD-TBL-002", 1]] },
  { number: 7, customer: "an", daysAgo: 6, status: "DELIVERED", payment: "COD_COLLECTED", items: [["HD-TEX-002", 1], ["HD-ARO-001", 1], ["MO-DB-01", 1]] },
  { number: 8, customer: "linh", daysAgo: 3, status: "SHIPPED", payment: "DEPOSIT_PAID", items: [["HA-KIT-005", 1], ["HA-UTL-001", 2]] },
  { number: 9, customer: "khang", daysAgo: 2, status: "PACKING", payment: "COD_PENDING", items: [["HD-ACC-001", 1], ["HD-ARO-001", 1]] },
  { number: 10, customer: "vy", daysAgo: 2, status: "CONFIRMED", payment: "PAID", items: [["HA-KIT-008", 1]] },
  { number: 11, customer: "dat", daysAgo: 1, status: "CANCELLED", payment: "EXPIRED", items: [["HD-WAL-001", 1]] },
  { number: 12, customer: "ha", daysAgo: 0, status: "PENDING", payment: "DEPOSIT_PENDING", items: [["HA-KIT-006", 1]] },
];

const faq = [
  ["tracking", "Tra cứu đơn hàng: Trong khung chat, khách chưa đăng nhập xác minh bằng mã đơn hàng và 4 số cuối điện thoại tại biểu mẫu tra cứu. Khách đã đăng nhập chỉ xem được trạng thái các đơn thuộc tài khoản của mình. Trang Tra cứu đơn hàng cũng hỗ trợ xác minh bằng mã đơn và số điện thoại lúc đặt hàng."],
  ["checkout", "Thanh toán COD nghĩa là thanh toán khi nhận hàng. Một số đơn cần đặt cọc hoặc thanh toán trước tùy tổng tiền và cấu hình checkout. VietQR, khoản cọc và xác nhận thanh toán trên website đồ án là dữ liệu mô phỏng."],
  ["shipping", "Phí vận chuyển được hiển thị ở bước checkout. Khi đơn đủ ngưỡng hỗ trợ, mức giảm phí giao hàng vẫn có thể bị giới hạn theo cấu hình. Vận đơn và thời gian giao hàng trên website đồ án được mô phỏng."],
  ["lighting-warranty", "Bảo hành demo cho phần điện của đèn (LED, nguồn và driver) là 12 tháng kể từ ngày giao thành công. Hư hỏng do va đập, lắp sai hoặc tự ý thay đổi sản phẩm nằm ngoài phạm vi. Khách có thể gửi yêu cầu hỗ trợ qua khung chat."],
  ["size-and-material", "Khi chọn thảm, gương hoặc đồ nội thất, đo khoảng trống trước và đối chiếu chiều rộng, chiều dài hoặc chiều cao trong thông số sản phẩm. Tại vị trí dễ trượt nên ưu tiên mẫu ghi rõ đế chống trượt. Chỉ xác nhận chất liệu và kích thước có trong catalog."],
  ["appliance-fit", "Khi chọn đồ gia dụng, đối chiếu dung tích, công suất và kích thước sản phẩm với nhu cầu. Với máy lọc không khí hoặc máy tạo ẩm, kiểm tra diện tích áp dụng ghi trong thông số và hỏi diện tích phòng nếu khách chưa nêu."],
] as const;

const dayMs = 24 * 60 * 60 * 1000;

function eventId(code: string, sku: string, type: string) {
  const hash = createHash("sha256").update(`commerce-demo:${code}:${sku}:${type}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function paymentDetails(payment: PaymentScenario, totalVnd: number) {
  const paymentStatus: PaymentStatus = payment;
  const paymentMethod = payment === "PAID" || payment === "EXPIRED" ? "VIETQR" : "COD";
  const depositRequiredVnd = paymentMethod === "VIETQR"
    ? totalVnd
    : payment.startsWith("DEPOSIT_") ? Math.floor(totalVnd * 0.30) : 0;
  const paidVnd = payment === "PAID" || payment === "COD_COLLECTED"
    ? totalVnd
    : payment === "DEPOSIT_PAID" ? depositRequiredVnd : 0;
  const codAmountVnd = payment === "COD_COLLECTED" || payment === "EXPIRED" ? 0 : totalVnd - depositRequiredVnd;
  return { paymentStatus, paymentMethod, depositRequiredVnd, paidVnd, codAmountVnd };
}

export async function seedCommerceDemo(prisma: PrismaClient) {
  const skus = [...new Set(orders.flatMap(({ items }) => items.map(([sku]) => sku)))];
  const variants = await prisma.variant.findMany({
    where: { sku: { in: skus } },
    select: { id: true, sku: true, priceVnd: true, product: { select: { id: true, name: true } } },
  });
  const variantBySku = new Map(variants.map((variant) => [variant.sku, variant]));
  const missingSkus = skus.filter((sku) => !variantBySku.has(sku));
  if (missingSkus.length) throw new Error(`Seed the demo catalog before demo orders. Missing SKUs: ${missingSkus.join(", ")}`);

  const users = new Map<CustomerKey, string>();
  for (const key of Object.keys(customers) as CustomerKey[]) {
    const customer = customers[key];
    const email = `catalog-demo-${key}@example.test`;
    const phone = `000000${customer.suffix}`;
    const address = { phone, province: customer.province, ward: customer.ward, addressDetail: `Địa chỉ mô phỏng ${customer.suffix}` };
    const user = await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email, name: customer.name, ...address,
        addresses: { create: { recipientName: customer.name, district: "", ...address, label: "Địa chỉ demo", isDefault: true } },
      },
      select: { id: true },
    });
    users.set(key, user.id);
  }

  const seededAt = Date.now();
  const interactionEvents: Prisma.InteractionEventCreateManyInput[] = [];
  for (const order of orders) {
    const userId = users.get(order.customer)!;
    const customer = customers[order.customer];
    const code = `DEMO-SEED-${String(order.number).padStart(3, "0")}`;
    const createdAt = new Date(seededAt - order.daysAgo * dayMs);
    const items = order.items.map(([sku, quantity]) => {
      const variant = variantBySku.get(sku)!;
      return { variantId: variant.id, sku, productName: variant.product.name, unitPriceVnd: variant.priceVnd, quantity };
    });
    const price = calculatePrice({
      subtotalVnd: items.reduce((total, item) => total + item.unitPriceVnd * item.quantity, 0),
      shippingFeeGrossVnd: 35_000,
      freeShippingThresholdVnd: 1_000_000,
      shippingSubsidyCapVnd: 30_000,
      discount: null,
    });
    const payment = paymentDetails(order.payment, price.totalVnd);
    const deliveredAt = order.status === "DELIVERED" ? new Date(createdAt.getTime() + 2 * dayMs) : null;
    const inTransit = order.status === "SHIPPED" || deliveredAt !== null;
    const storedOrder = await prisma.order.upsert({
      where: { code },
      update: {},
      create: {
        code, userId, ...price, ...payment, deliveredAt, createdAt,
        idempotencyKey: `seed-commerce:${code}`,
        customerName: customer.name,
        phone: `000000${customer.suffix}`,
        email: `catalog-demo-${order.customer}@example.test`,
        province: customer.province,
        ward: customer.ward,
        addressDetail: `Địa chỉ mô phỏng ${customer.suffix}`,
        orderStatus: order.status,
        isDemo: true,
        items: { create: items },
        events: { create: { type: "DEMO_SEEDED", toStatus: order.status, actor: "system", createdAt } },
        ...(payment.depositRequiredVnd > 0 && {
          payments: { create: {
            provider: "MOCK",
            type: payment.paymentMethod === "VIETQR" ? "FULL" : "DEPOSIT",
            amountVnd: payment.depositRequiredVnd,
            status: order.payment === "EXPIRED" ? "FAILED" : order.payment === "DEPOSIT_PENDING" ? "PENDING" : "SUCCEEDED",
            rawPayload: { demo: true },
            createdAt,
          } },
        }),
        ...(inTransit && {
          shipment: { create: {
            provider: "MOCK", trackingCode: `MOCK-${code}`, status: order.status,
            feeGrossVnd: price.shippingFeeGrossVnd, codAmountVnd: payment.codAmountVnd,
            rawPayload: { demo: true }, createdAt,
          } },
        }),
      },
      select: { createdAt: true, userId: true, isDemo: true, idempotencyKey: true },
    });
    if (!storedOrder.isDemo || storedOrder.idempotencyKey !== `seed-commerce:${code}`) continue;

    const interactionTypes = order.status === "DELIVERED" ? ["VIEW", "ADD_TO_CART", "PURCHASE"] as const : ["VIEW", "ADD_TO_CART"] as const;
    for (const { sku } of items) {
      for (const [index, type] of interactionTypes.entries()) {
        interactionEvents.push({
          id: eventId(code, sku, type),
          sessionId: `seed-commerce:${code}`,
          userId: storedOrder.userId,
          productId: variantBySku.get(sku)!.product.id,
          type,
          context: { demo: true },
          ts: new Date(storedOrder.createdAt.getTime() - (interactionTypes.length - index - 1) * 60_000),
        });
      }
    }
  }
  await prisma.interactionEvent.createMany({ data: interactionEvents, skipDuplicates: true });

  for (const [slug, text] of faq) {
    const source = "policy";
    const sourceId = `demo-faq-${slug}`;
    const contentHash = createHash("sha256").update(text).digest("hex");
    await prisma.$transaction([
      prisma.contentChunk.deleteMany({ where: { source, sourceId, contentHash: { not: contentHash } } }),
      prisma.contentChunk.createMany({ data: { source, sourceId, text, contentHash }, skipDuplicates: true }),
    ]);
  }
}

