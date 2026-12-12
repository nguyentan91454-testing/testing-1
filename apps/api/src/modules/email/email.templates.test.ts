import { describe, expect, it } from "vitest";
import { renderOrderEmail, renderVerificationEmail, type OrderEmailType } from "./email.templates.js";

const sampleOrder = {
  code: "DEMO-123",
  customerName: "<script>alert(1)</script>",
  email: "customer@example.com",
  subtotalVnd: 1_020_000,
  discountVnd: 25_000,
  shippingFeeCustomerVnd: 5_000,
  totalVnd: 1_000_000,
  depositRequiredVnd: 300_000,
  paidVnd: 300_000,
  codAmountVnd: 700_000,
  orderStatus: "PENDING",
  paymentStatus: "DEPOSIT_PAID",
  items: [{ productName: "Đèn <b>mây</b>", variantName: "Trắng & vàng", unitPriceVnd: 1_000_000, quantity: 1 }],
  shipment: { trackingCode: "TRACK-1" },
};

describe("order email templates", () => {
  it("renders a Vietnamese verification email with a 24-hour expiry and escaped data", () => {
    const rendered = renderVerificationEmail({ name: "<script>test</script>", verificationUrl: "https://api.example.test/api/v1/auth/verify-email?token=signed&test=1" });
    expect(rendered.subject).toContain("Xác minh email");
    expect(rendered.text).toContain("24 giờ");
    expect(rendered.text).toContain("\nVui lòng");
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).toContain("token=signed&amp;test=1");
    expect(rendered.html).toContain('bgcolor="#214431"');
    expect(rendered.html).toContain('href="https://api.example.test/api/v1/auth/verify-email?token=signed&amp;test=1"');
    expect(rendered.html).toContain("Nếu nút không hoạt động");
  });
  it.each<[OrderEmailType, string]>([
    ["ORDER_CONFIRMATION", "đã nhận đơn"],
    ["PAYMENT_RECEIVED", "Đã nhận thanh toán"],
    ["ORDER_SHIPPED", "đang được giao"],
    ["ORDER_CANCELLED", "đã được hủy"],
  ])("renders %s with escaped customer and order data", (type, expectedSubject) => {
    const rendered = renderOrderEmail(type, sampleOrder);
    expect(rendered.subject).toContain(expectedSubject);
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).toContain("&lt;script&gt;");
    if (type === "ORDER_SHIPPED") expect(rendered.html).toContain("TRACK-1");
  });

  it("includes the signed tracking link in the order confirmation", () => {
    const rendered = renderOrderEmail("ORDER_CONFIRMATION", { ...sampleOrder, trackingUrl: "https://shop.example/orders/track?code=DEMO-123#token=signed-token" });
    expect(rendered.text).toContain("Theo dõi đơn: https://shop.example/orders/track?code=DEMO-123#token=signed-token");
    expect(rendered.html).toContain("https://shop.example/orders/track?code=DEMO-123#token=signed-token");
  });

  it("renders the product thumbnail and payment breakdown with a corresponding plain-text summary", () => {
    const rendered = renderOrderEmail("ORDER_CONFIRMATION", {
      ...sampleOrder,
      paidVnd: 0,
      paymentStatus: "DEPOSIT_PENDING",
      items: [{ ...sampleOrder.items[0]!, imageSrc: "cid:order-image-1@konyappi.shop" }],
    });
    expect(rendered.html).toContain('src="cid:order-image-1@konyappi.shop"');
    expect(rendered.html).toContain("Đèn &lt;b&gt;mây&lt;/b&gt;");
    expect(rendered.html).toContain("Trắng &amp; vàng");
    expect(rendered.text).toContain("Phí giao hàng: 5.000 đ");
    expect(rendered.text).toContain("Giảm giá: −25.000 đ");
    expect(rendered.text).toContain("Cần thanh toán trước: 300.000 đ");
    expect(rendered.text).toContain("Thu khi giao hàng: 700.000 đ");
  });

  it("keeps the product details readable without an image and omits already-settled advance payments", () => {
    const rendered = renderOrderEmail("ORDER_CONFIRMATION", sampleOrder);
    expect(rendered.html).not.toContain("<img");
    expect(rendered.html).toContain("Đèn &lt;b&gt;mây&lt;/b&gt;");
    expect(rendered.text).not.toContain("Cần thanh toán trước");
  });

  it("renders shipment details, tracking link and product images in both email formats", () => {
    const rendered = renderOrderEmail("ORDER_SHIPPED", {
      ...sampleOrder,
      shipment: { trackingCode: "<TRACK&1>" },
      trackingUrl: "https://shop.example/orders/track?code=ORDER-123#token=signed-token",
      items: [{ ...sampleOrder.items[0]!, imageSrc: "cid:order-image-1@konyappi.shop" }],
    });
    expect(rendered.subject).toContain("đang được giao");
    expect(rendered.html).toContain("Đơn hàng đang được giao");
    expect(rendered.html).toContain("&lt;TRACK&amp;1&gt;");
    expect(rendered.html).toContain('src="cid:order-image-1@konyappi.shop"');
    expect(rendered.html).toContain("Theo dõi đơn hàng");
    expect(rendered.text).toContain("Mã vận đơn: <TRACK&1>");
    expect(rendered.text).toContain("Theo dõi đơn: https://shop.example/orders/track?code=ORDER-123#token=signed-token");
    expect(rendered.text).toContain("Đèn <b>mây</b>");
    expect(rendered.text).toContain("Thu khi giao hàng: 700.000 đ");
    expect(rendered.html).not.toContain("Đã nhận đơn hàng</h1>");
  });

  it("renders shipment emails without unavailable tracking details", () => {
    const rendered = renderOrderEmail("ORDER_SHIPPED", { ...sampleOrder, shipment: null, trackingUrl: null });
    expect(rendered.html).toContain("Đơn hàng đang được giao");
    expect(rendered.html).not.toContain("Mã vận đơn");
    expect(rendered.html).not.toContain("Theo dõi đơn hàng");
    expect(rendered.text).not.toContain("Mã vận đơn");
  });

  it("shows the Vietnamese delivery date, product image and order link in the delivered email", () => {
    const trackingUrl = "https://shop.example/orders/track?code=DEMO-123#token=signed-token";
    const rendered = renderOrderEmail("ORDER_DELIVERED", {
      ...sampleOrder,
      orderStatus: "DELIVERED",
      paymentStatus: "COD_PENDING",
      deliveredAt: new Date("2026-12-07T18:30:00Z"),
      trackingUrl,
      items: [{ ...sampleOrder.items[0]!, imageSrc: "cid:order-image-1@konyappi.shop" }],
    });

    expect(rendered.subject).toBe("Đã giao hàng / Delivered · DEMO-123");
    expect(rendered.html).toContain("Đã giao hàng / Delivered</h1>");
    expect(rendered.html).toContain('src="cid:order-image-1@konyappi.shop"');
    expect(rendered.html).toContain(`href="${trackingUrl}"`);
    expect(rendered.html).toContain("Xem đơn hàng / View order");
    expect(rendered.html).toContain("08/12/2026");
    expect(rendered.text).toContain("Ngày giao / Delivery date: 08/12/2026");
    expect(rendered.text).toContain(`Xem đơn hàng / View order: ${trackingUrl}`);
    for (const body of [rendered.html, rendered.text]) {
      expect(body).not.toMatch(/Thu khi giao hàng|Cần thanh toán trước/);
    }
  });

  it("shows cancelled order details, thumbnails, and support for recorded payments", () => {
    const trackingUrl = "https://shop.example/orders/track?code=ORDER-123#token=signed-token";
    const rendered = renderOrderEmail("ORDER_CANCELLED", {
      ...sampleOrder,
      orderStatus: "CANCELLED",
      trackingUrl,
      items: [{ ...sampleOrder.items[0]!, imageSrc: "cid:order-image-1@konyappi.shop" }],
    });
    expect(rendered.html).toContain("Đơn hàng đã được hủy</h1>");
    expect(rendered.html).toContain('src="cid:order-image-1@konyappi.shop"');
    expect(rendered.html).toContain(`href="${trackingUrl}"`);
    expect(rendered.html).toContain("Xem chi tiết đơn hàng");
    expect(rendered.text).toContain(`Xem chi tiết đơn: ${trackingUrl}`);
    expect(rendered.text).toContain("Tổng đơn trước khi hủy: 1.000.000 đ");
    expect(rendered.text).toContain("Đã thanh toán: 300.000 đ");
    for (const body of [rendered.html, rendered.text]) {
      expect(body).toContain("được hỗ trợ về khoản đã thanh toán");
      expect(body).not.toMatch(/Mã vận đơn|Thu khi giao hàng|Cần thanh toán trước/);
    }
  });

  it("omits payment requests and the order link for an unpaid cancellation without a link", () => {
    const rendered = renderOrderEmail("ORDER_CANCELLED", {
      ...sampleOrder,
      orderStatus: "CANCELLED",
      paidVnd: 0,
      paymentStatus: "DEPOSIT_PENDING",
    });
    expect(rendered.html).toContain("Đèn &lt;b&gt;mây&lt;/b&gt;");
    expect(rendered.html).not.toContain("Xem chi tiết đơn hàng");
    expect(rendered.text).toContain("Đã thanh toán: 0 đ");
    expect(rendered.text).toContain("Nếu bạn cần hỗ trợ, vui lòng liên hệ Konyappi Shop.");
    expect(rendered.text).not.toMatch(/Cần thanh toán trước|Thu khi giao hàng/);
  });
});
