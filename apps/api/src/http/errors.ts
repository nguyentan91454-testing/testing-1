import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "../lib/logger.js";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const fieldNames: Record<string, string> = {
  name: "Tên", customerName: "Họ và tên", recipientName: "Tên người nhận", email: "Email",
  phone: "Số điện thoại", password: "Mật khẩu", currentPassword: "Mật khẩu hiện tại", newPassword: "Mật khẩu mới",
  province: "Tỉnh / thành phố", district: "Quận / huyện", ward: "Phường / xã", addressDetail: "Địa chỉ chi tiết",
  label: "Nhãn", code: "Mã", orderCode: "Mã đơn hàng", slug: "Slug", type: "Loại", value: "Giá trị",
  minOrderVnd: "Đơn tối thiểu", maxDiscountVnd: "Giảm tối đa", totalLimit: "Giới hạn lượt dùng", perUserLimit: "Giới hạn mỗi khách",
  startsAt: "Thời gian bắt đầu", endsAt: "Thời gian kết thúc", quantity: "Số lượng", rating: "Số sao", comment: "Nội dung đánh giá",
  description: "Mô tả", sku: "SKU", priceVnd: "Giá", compareAtPriceVnd: "Giá so sánh", stockQty: "Tồn kho",
  weightG: "Khối lượng", packLengthMm: "Dài kiện", packWidthMm: "Rộng kiện", packHeightMm: "Cao kiện",
  declaredValueVnd: "Giá trị khai báo", warrantyMonths: "Thời gian bảo hành", note: "Ghi chú", content: "Nội dung",
  paymentMethod: "Phương thức thanh toán", status: "Trạng thái", nextStatus: "Trạng thái mới", reasonCode: "Lý do",
  page: "Trang", limit: "Số kết quả", from: "Ngày bắt đầu", to: "Ngày kết thúc", url: "Đường dẫn", alt: "Mô tả ảnh",
  minPrice: "Giá tối thiểu", maxPrice: "Giá tối đa", minLumens: "Quang thông tối thiểu", maxLumens: "Quang thông tối đa",
  maxPower: "Công suất tối đa", minCapacity: "Dung tích tối thiểu", minCoverage: "Diện tích tối thiểu",
  q: "Từ khóa tìm kiếm", category: "Danh mục", space: "Không gian", style: "Phong cách", socket: "Đui đèn", sort: "Cách sắp xếp",
  orderStatus: "Trạng thái đơn hàng", paymentStatus: "Trạng thái thanh toán", phoneLast4: "Bốn số cuối số điện thoại",
  items: "Sản phẩm", attributes: "Thuộc tính", variantId: "Biến thể", productId: "Sản phẩm", orderId: "Đơn hàng",
};

function validationMessage(issue: ZodError["issues"][number]): string {
  const field = issue.path.filter((part) => typeof part !== "symbol").map(String);
  const key = field.at(-1);
  const label = key ? fieldNames[key] ?? key : "Thông tin";
  const prefix = field.length > 1 ? field.slice(0, -1).map((part) => /^\d+$/.test(part) ? "mục " + (Number(part) + 1) : fieldNames[part] ?? part).join(" / ") + " / " : "";
  let detail: string;

  if (issue.code === "too_small" || issue.code === "too_big") {
    const lower = issue.code === "too_small";
    const bound = lower ? issue.minimum : issue.maximum;
    if (issue.origin === "string") detail = (lower ? "cần có ít nhất " : "không được dài quá ") + bound + " ký tự";
    else if (issue.origin === "array") detail = (lower ? "cần có ít nhất " : "không được có quá ") + bound + " mục";
    else detail = (lower ? (issue.inclusive ? "phải lớn hơn hoặc bằng " : "phải lớn hơn ") : (issue.inclusive ? "phải nhỏ hơn hoặc bằng " : "phải nhỏ hơn ")) + bound;
  } else if (issue.code === "invalid_type") {
    const types: Record<string, string> = { string: "văn bản", number: "số", int: "số nguyên", boolean: "giá trị đúng hoặc sai", date: "ngày giờ", array: "danh sách" };
    detail = "cần được nhập dưới dạng " + (types[issue.expected] ?? issue.expected);
  } else if (issue.code === "invalid_format") {
    if (issue.format === "email") detail = "chưa đúng định dạng email, ví dụ ten@email.com";
    else if (issue.format === "url") detail = "cần là một đường dẫn hợp lệ";
    else if (issue.format === "uuid") detail = "có mã định danh không đúng định dạng";
    else if (issue.format === "date" || issue.format === "datetime") detail = "chưa đúng định dạng ngày giờ";
    else if (issue.format === "regex" && key === "slug") detail = "chỉ được dùng chữ thường, chữ số và dấu gạch ngang giữa các từ";
    else if (issue.format === "regex" && key === "phoneLast4") detail = "phải gồm đúng 4 chữ số";
    else detail = "chưa đúng định dạng yêu cầu";
  } else if (issue.code === "invalid_value") detail = "không nằm trong các lựa chọn được hỗ trợ";
  else if (issue.code === "unrecognized_keys") detail = "có trường không được hỗ trợ: " + issue.keys.join(", ");
  else detail = "chưa đáp ứng yêu cầu của biểu mẫu";

  if (/[^\x00-\x7F]/.test(issue.message)) return issue.message;
  return prefix + label + " " + detail + ".";
}

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof ZodError) {
    const issues = error.issues.map((issue) => ({ ...issue, message: validationMessage(issue) }));
    response.status(400).json({ success: false, message: [...new Set(issues.map((issue) => issue.message))].join(" "), code: "VALIDATION_ERROR", issues });
    return;
  }
  if (error instanceof HttpError) {
    response.status(error.status).json({ success: false, message: error.message, code: error.code });
    return;
  }
  logger.error({ err: error }, "Unhandled request error");
  response.status(500).json({
    success: false,
    message: "Đã xảy ra lỗi hệ thống",
    code: "INTERNAL_SERVER_ERROR",
  });
};

