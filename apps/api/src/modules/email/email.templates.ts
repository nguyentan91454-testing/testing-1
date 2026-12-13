export type OrderEmailType = "ORDER_CONFIRMATION" | "PAYMENT_RECEIVED" | "ORDER_SHIPPED" | "ORDER_DELIVERED" | "ORDER_CANCELLED";

export interface EmailOrder {
  code: string;
  customerName: string;
  email: string;
  subtotalVnd: number;
  discountVnd: number;
  shippingFeeCustomerVnd: number;
  totalVnd: number;
  depositRequiredVnd: number;
  paidVnd: number;
  codAmountVnd: number;
  orderStatus: string;
  paymentStatus: string;
  deliveredAt?: Date | null;
  trackingUrl?: string | null;
  items: Array<{
    productName: string;
    variantName: string | null;
    unitPriceVnd: number;
    quantity: number;
    imageSrc?: string;
  }>;
  shipment?: { trackingCode: string | null } | null;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export function renderPasswordResetEmail(input: { name: string; resetUrl: string }): RenderedEmail {
  const url = escapeHtml(input.resetUrl);
  return layout("Đặt lại mật khẩu Konyappi Shop", `Chào ${input.name},\nMở liên kết sau để đặt lại mật khẩu: ${input.resetUrl}\nLiên kết có hiệu lực trong 30 phút.`,
    `<p>Chào ${escapeHtml(input.name)},</p><p>Hãy mở liên kết sau để đặt lại mật khẩu. Liên kết có hiệu lực trong 30 phút.</p><p><a href="${url}">Đặt lại mật khẩu</a></p><p>Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>`);
}

export function renderVerificationEmail(input: { name: string; verificationUrl: string }): RenderedEmail {
  const name = escapeHtml(input.name);
  const url = escapeHtml(input.verificationUrl);
  const title = "Xác minh email tài khoản Konyappi Shop";
  const bodyText = `Chào ${input.name},\nVui lòng xác minh email để hoàn tất đăng ký tài khoản.\n\nXác minh email: ${input.verificationUrl}\nLiên kết có hiệu lực trong 24 giờ.`;
  const bodyHtml = `<p style="margin:0 0 18px;font-size:15px;line-height:1.6">Chào ${name}, vui lòng xác minh email để hoàn tất đăng ký tài khoản.</p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px">
      <tr><td bgcolor="#214431" style="border-radius:6px">
        <a href="${url}" style="display:inline-block;padding:12px 18px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;line-height:20px;mso-padding-alt:0"><!--[if mso]>&emsp;<![endif]-->Xác minh email<!--[if mso]>&emsp;<![endif]--></a>
      </td></tr>
    </table>
    <p style="margin:0 0 14px;color:#59645d;font-size:14px;line-height:1.6">Liên kết có hiệu lực trong 24 giờ.</p>
    <p style="margin:0;color:#59645d;font-size:13px;line-height:1.6">Nếu nút không hoạt động, hãy mở liên kết này:<br><a href="${url}" style="color:#214431;overflow-wrap:anywhere;word-break:break-all">${url}</a></p>`;
  return layout(title, bodyText, bodyHtml);
}

const money = (value: number) => `${new Intl.NumberFormat("vi-VN").format(value)} đ`;
const deliveryDateFormat = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" });
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

function layout(title: string, bodyText: string, bodyHtml: string): RenderedEmail {
  return {
    subject: title,
    text: `${title}\n\n${bodyText}\n\nKonyappi Shop` ,
    html: `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#eaf0e8;color:#202923;font-family:Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eaf0e8">
    <tr><td align="center" style="padding:16px 8px">
      <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;text-align:left">
        <tr><td bgcolor="#214431" style="padding:20px 20px 24px;color:#ffffff">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td width="30" height="30" align="center" bgcolor="#d8e88b" style="color:#214431;font:bold 19px/30px Georgia,serif">K</td>
              <td style="padding-left:8px;color:#ffffff;font:bold 17px Georgia,serif">Konyappi Shop</td>
            </tr>
          </table>
          <h1 style="margin:20px 0 0;color:#ffffff;font:normal 30px/1.15 Georgia,serif">${escapeHtml(title)}</h1>
        </td></tr>
        <tr><td style="padding:20px;color:#202923;font-size:14px;line-height:1.6">
          ${bodyHtml}
          <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #dce2dc;color:#718078;font-size:13px">Cảm ơn bạn đã tin tưởng Konyappi Shop.</p>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`,
  };
}

function renderOrderSummaryEmail(type: Exclude<OrderEmailType, "PAYMENT_RECEIVED">, order: EmailOrder): RenderedEmail {
  const messages = {
    ORDER_CONFIRMATION: {
      subject: `Konyappi Shop đã nhận đơn ${order.code}`,
      heading: "Đã nhận đơn hàng",
      message: "cảm ơn bạn đã đặt hàng tại Konyappi Shop.",
    },
    ORDER_SHIPPED: {
      subject: `Đơn ${order.code} đang được giao`,
      heading: "Đơn hàng đang được giao",
      message: "đơn hàng của bạn đã được bàn giao cho đơn vị vận chuyển.",
    },
    ORDER_DELIVERED: {
      subject: `Đã giao hàng / Delivered · ${order.code}`,
      heading: "Đã giao hàng / Delivered",
      message: "đơn hàng của bạn đã được giao thành công.",
    },
    ORDER_CANCELLED: {
      subject: `Đơn ${order.code} đã được hủy`,
      heading: "Đơn hàng đã được hủy",
      message: "đơn hàng của bạn đã được hủy.",
    },
  };
  const { subject, heading, message } = messages[type];
  const greeting = `Chào ${order.customerName}, ${message}`;
  const cancelled = type === "ORDER_CANCELLED";
  const delivered = type === "ORDER_DELIVERED";
  const deliveryDate = delivered && order.deliveredAt ? deliveryDateFormat.format(order.deliveredAt) : null;
  const trackingCode = type === "ORDER_SHIPPED" ? order.shipment?.trackingCode : null;
  const linkLabel = delivered ? "Xem đơn hàng / View order" : cancelled ? "Xem chi tiết đơn hàng" : "Theo dõi đơn hàng";
  const textLinkLabel = delivered ? linkLabel : cancelled ? "Xem chi tiết đơn" : "Theo dõi đơn";
  const totalLabel = cancelled ? "Tổng đơn trước khi hủy" : "Tổng đơn hàng";
  const supportMessage = order.paidVnd > 0
    ? "Vui lòng liên hệ Konyappi Shop để được hỗ trợ về khoản đã thanh toán."
    : "Nếu bạn cần hỗ trợ, vui lòng liên hệ Konyappi Shop.";
  const pendingAdvanceVnd = !cancelled && !delivered && order.paymentStatus === "DEPOSIT_PENDING"
    ? Math.max(0, order.depositRequiredVnd - order.paidVnd)
    : 0;
  const totals: Array<[string, string]> = [
    ["Tạm tính", money(order.subtotalVnd)],
    ["Phí giao hàng", order.shippingFeeCustomerVnd === 0 ? "Miễn phí" : money(order.shippingFeeCustomerVnd)],
  ];
  if (order.discountVnd > 0) totals.push(["Giảm giá", `−${money(order.discountVnd)}`]);
  totals.push([totalLabel, money(order.totalVnd)]);
  if (!delivered) totals.push(["Đã thanh toán", money(order.paidVnd)]);
  if (pendingAdvanceVnd > 0) totals.push(["Cần thanh toán trước", money(pendingAdvanceVnd)]);
  if (!cancelled && !delivered) totals.push(["Thu khi giao hàng", money(order.codAmountVnd)]);

  const items = order.items.map((item) => {
    const productName = escapeHtml(item.productName);
    const variant = item.variantName
      ? `<div style="margin-top:2px;color:#59645d;font-size:13px">${escapeHtml(item.variantName)}</div>`
      : "";
    const thumbnail = item.imageSrc
      ? `<img src="${escapeHtml(item.imageSrc)}" alt="" width="56" height="56" style="display:block;width:56px;height:56px;object-fit:cover;border:0;border-radius:6px;background:#eaf0e8">`
      : `<div style="width:56px;height:56px;line-height:56px;text-align:center;border-radius:6px;background:#eaf0e8;color:#2f6549;font-family:Georgia,serif;font-size:22px" aria-hidden="true">K</div>`;
    return `<tr>
      <td width="56" rowspan="2" valign="middle" style="padding:12px 0;border-bottom:1px solid #dce2dc">${thumbnail}</td>
      <td colspan="2" style="padding:12px 0 0 12px;overflow-wrap:anywhere;word-wrap:break-word">
        <strong>${productName}</strong>${variant}
      </td>
    </tr>
    <tr>
      <td style="padding:4px 0 12px 12px;border-bottom:1px solid #dce2dc;color:#59645d;font-size:13px">Số lượng ${item.quantity}</td>
      <td align="right" style="padding:4px 0 12px 8px;border-bottom:1px solid #dce2dc;white-space:nowrap"><strong>${money(item.unitPriceVnd * item.quantity)}</strong></td>
    </tr>`;
  }).join("");

  const summary = totals.map(([label, amount]) => {
    const total = label === totalLabel;
    const style = total ? "padding:10px 0;border-top:1px solid #dce2dc;font-size:16px;font-weight:bold" : "padding:4px 0";
    return `<tr>
      <td style="${style}">${label}</td>
      <td align="right" style="${style};white-space:nowrap">${amount}</td>
    </tr>`;
  }).join("");

  const trackingLink = order.trackingUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:16px">
        <tr><td bgcolor="#214431" style="border-radius:6px">
          <a href="${escapeHtml(order.trackingUrl)}" style="display:inline-block;padding:12px 18px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;line-height:20px;mso-padding-alt:0"><!--[if mso]>&emsp;<![endif]-->${linkLabel}<!--[if mso]>&emsp;<![endif]--></a>
        </td></tr>
      </table>`
    : "";

  return {
    subject,
    text: [
      subject,
      "",
      greeting,
      `Mã đơn hàng: ${order.code}`,
      ...(deliveryDate ? [`Ngày giao / Delivery date: ${deliveryDate}`] : []),
      ...(trackingCode ? [`Mã vận đơn: ${trackingCode}`] : []),
      ...(order.trackingUrl ? [`${textLinkLabel}: ${order.trackingUrl}`] : []),
      "",
      "Sản phẩm đã đặt",
      ...order.items.map((item) => {
        const variant = item.variantName ? ` (${item.variantName})` : "";
        return `- ${item.productName}${variant} × ${item.quantity}: ${money(item.unitPriceVnd * item.quantity)}`;
      }),
      "",
      ...totals.map(([label, amount]) => `${label}: ${amount}`),
      "",
      cancelled ? supportMessage : "Cảm ơn bạn đã đặt hàng tại Konyappi Shop.",
    ].join("\n"),
    html: `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#eaf0e8;color:#202923;font-family:Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eaf0e8">
    <tr><td align="center" style="padding:16px 8px">
      <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;text-align:left">
        <tr><td bgcolor="#214431" style="padding:20px 20px 24px;color:#ffffff">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td width="30" height="30" align="center" bgcolor="#d8e88b" style="color:#214431;font:bold 19px/30px Georgia,serif">K</td>
              <td style="padding-left:8px;color:#ffffff;font:bold 17px Georgia,serif">Konyappi Shop</td>
            </tr>
          </table>
          <h1 style="margin:20px 0 8px;color:#ffffff;font:normal 32px/1.15 Georgia,serif">${heading}</h1>
          <p style="margin:0;color:#edf3ed;font-size:14px;line-height:1.6;overflow-wrap:anywhere">${escapeHtml(greeting)}</p>
        </td></tr>
        <tr><td bgcolor="#fafbf9" style="padding:16px 20px;border-bottom:1px solid #dce2dc">
          <p style="margin:0 0 4px;color:#59645d;font-size:13px">Mã đơn hàng</p>
          <strong style="color:#214431;font-size:17px;overflow-wrap:anywhere">${escapeHtml(order.code)}</strong>
          ${deliveryDate ? `<p style="margin:12px 0 4px;color:#59645d;font-size:13px">Ngày giao / Delivery date</p><strong style="color:#214431;font-size:15px">${deliveryDate}</strong>` : ""}
          ${trackingCode ? `<p style="margin:12px 0 4px;color:#59645d;font-size:13px">Mã vận đơn</p><strong style="color:#214431;font-size:15px;overflow-wrap:anywhere">${escapeHtml(trackingCode)}</strong>` : ""}
          ${trackingLink}
        </td></tr>
        <tr><td style="padding:20px">
          <h2 style="margin:0 0 4px;font-size:17px;color:#214431">Sản phẩm đã đặt</h2>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.4;color:#202923">
            ${items}
          </table>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eaf0e8" style="margin-top:16px;border-radius:6px">
            <tr><td style="padding:12px">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.4;color:#214431">
                ${summary}
              </table>
            </td></tr>
          </table>
          ${cancelled ? `<p style="margin:16px 0 0;color:#59645d;font-size:14px;line-height:1.6">${supportMessage}</p>` : ""}
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`,
  };
}

export function renderOrderEmail(type: OrderEmailType, order: EmailOrder): RenderedEmail {
  if (type !== "PAYMENT_RECEIVED") return renderOrderSummaryEmail(type, order);

  const name = escapeHtml(order.customerName);
  const code = escapeHtml(order.code);
  return layout(`Đã nhận thanh toán đơn ${order.code}`, `Chào ${order.customerName},\nKonyappi Shop đã nhận thanh toán cho đơn ${order.code}.\nĐã thanh toán: ${money(order.paidVnd)}\nCòn thu khi giao: ${money(order.codAmountVnd)}`, `<p>Chào ${name}, Konyappi Shop đã nhận thanh toán cho đơn <strong>${code}</strong>.</p><p>Đã thanh toán: <strong>${money(order.paidVnd)}</strong><br>Còn thu khi giao: ${money(order.codAmountVnd)}</p>`);
}
