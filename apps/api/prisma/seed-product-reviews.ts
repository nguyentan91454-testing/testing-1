import { createHash } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import { env } from "../src/config/env.js";

const reviewerNames = [
  "Minh Anh", "Khánh Linh", "Duy Khang", "Thảo Vy", "Thành Đạt", "Thanh Hà",
  "Quỳnh Chi", "Tuấn Kiệt", "Hoàng Yến", "Gia Hân", "Hải Đăng", "Ngọc Mai",
];

const generalReviews = [
  [5, "Mẫu ngoài thực tế nhìn hài hòa, giống ảnh. Hàng được bọc kỹ."],
  [4, "Kích thước đúng mô tả. Mình đo chỗ đặt trước nên lúc nhận khá vừa vặn."],
  [3, "Sản phẩm dùng ổn. Mình muốn có thêm ảnh chụp từ nhiều góc để dễ hình dung trước khi mua."],
  [4, "Màu dễ phối với những đồ đang có. Gói hàng đến nơi còn nguyên vẹn."],
  [5, "Thiết kế đơn giản, đúng kiểu mình đang tìm. Đặt vào góc nhà nhìn rất gọn."],
  [4, "Chi tiết hoàn thiện khá đều. Sản phẩm cầm trên tay đúng như mình hình dung."],
] as const;

const lightingReviews = [
  [5, "Ánh sáng dịu và dễ chịu khi bật buổi tối. Mình dùng làm đèn phụ rất hợp."],
  [4, "Kiểu đèn đẹp, ánh sáng vừa phải. Nên đo vị trí đặt hoặc lắp trước khi chọn."],
  [3, "Đèn hoạt động ổn. Mình muốn trang sản phẩm có thêm ảnh khi đèn đang bật."],
  [5, "Bật lên nhìn góc phòng ấm hơn. Ánh sáng tỏa đều ở vị trí mình dùng."],
  ...generalReviews,
] as const;

const applianceReviews = [
  [5, "Các nút điều khiển dễ hiểu. Mình thử ngay lần đầu và làm quen khá nhanh."],
  [4, "Dùng tốt cho nhu cầu thường ngày. Kích thước vừa với vị trí mình đã chuẩn bị."],
  [3, "Máy chạy ổn nhưng mình phải đọc hướng dẫn thêm để quen với chức năng."],
  ...generalReviews,
] as const;

const applianceCategories = new Set(["air-care", "kitchen-appliances", "laundry-utility"]);

function sampleReviews(product: { id: string; categories: Array<{ category: { slug: string } }> }, now: number) {
  const hash = createHash("sha256").update(`catalog-review:${product.id}`).digest();
  const reviewCount = 1 + (hash.readUInt32BE(0) % 3);
  const reviewPool = product.categories.some(({ category }) => category.slug.startsWith("den-"))
    ? lightingReviews
    : product.categories.some(({ category }) => applianceCategories.has(category.slug))
      ? applianceReviews
      : generalReviews;

  return Array.from({ length: reviewCount }, (_, index): Prisma.ProductReviewCreateManyInput => {
    const bytes = createHash("sha256").update(`catalog-review:${product.id}:${index}`).digest();
    bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x80, 6);
    bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
    const hex = bytes.toString("hex", 0, 16);
    const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    const [rating, comment] = reviewPool[(hash.readUInt16BE(4) + index) % reviewPool.length]!;
    return {
      id,
      productId: product.id,
      reviewerName: reviewerNames[(hash.readUInt16BE(6) + index) % reviewerNames.length]!,
      rating,
      comment,
      isSample: true,
      createdAt: new Date(now - (3 + bytes.readUInt8(16) % 36) * 86_400_000),
    };
  });
}

async function seedReviews() {
  const database = new URL(env.DATABASE_URL);
  if (env.NODE_ENV === "production" || !["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)) {
    throw new Error("Chỉ tạo đánh giá mẫu trên cơ sở dữ liệu local.");
  }

  const prisma = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  try {
    const products = await prisma.product.findMany({
      where: { status: "ACTIVE", isActive: true },
      select: { id: true, categories: { select: { category: { select: { slug: true } } } } },
    });
    const now = Date.now();
    const plannedByProduct = products.map((product) => sampleReviews(product, now));
    const data = plannedByProduct.flat();
    if (process.argv.includes("--dry-run")) {
      console.log(JSON.stringify({
        products: products.length,
        reviews: data.length,
        productsWithOneReview: plannedByProduct.filter((reviews) => reviews.length === 1).length,
        productsWithTwoReviews: plannedByProduct.filter((reviews) => reviews.length === 2).length,
        productsWithThreeReviews: plannedByProduct.filter((reviews) => reviews.length === 3).length,
      }));
      return;
    }
    const result = await prisma.productReview.createMany({ data, skipDuplicates: true });
    console.log(`Đã thêm ${result.count} đánh giá mẫu cho ${products.length} sản phẩm (${data.length - result.count} đánh giá đã có).`);
  } finally {
    await prisma.$disconnect();
  }
}

await seedReviews();
