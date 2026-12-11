import { access, readFile } from "node:fs/promises";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const positiveInteger = z.number().int().positive();
const entry = z.object({
  slug, sku: z.string().min(1), name: z.string().min(1), brand: z.string().min(1),
  category: slug, room: slug, style: slug, color: z.string().min(1),
  tags: z.array(z.string().min(1)).min(2),
  description: z.string().min(20),
  attrs: z.record(z.string(), z.union([z.string(), z.number()])),
  specs: z.record(z.string(), z.string()),
  modelCode: z.string().min(1), price: positiveInteger,
  warranty: z.number().int().nonnegative().nullable(),
  package: z.tuple([positiveInteger, positiveInteger, positiveInteger, positiveInteger]),
  packageEstimated: z.boolean(), isFragile: z.boolean(),
  source: z.url(), image: z.url(), imageFile: z.string(),
  width: positiveInteger, height: positiveInteger,
});
const manifest = z.object({ products: z.array(entry).length(100), wallFan: entry });

const definitions: Record<string, [label: string, unit: string | null]> = {
  color_palette: ["Màu sắc", null], companion_tags: ["Tags đồng hành", null],
  catalog_model: ["Mã sản phẩm của nguồn", null], catalog_specs: ["Thông số từ nguồn", null],
  width_cm: ["Chiều rộng", "cm"], height_cm: ["Chiều cao", "cm"], depth_cm: ["Chiều sâu", "cm"],
  length_cm: ["Chiều dài", "cm"], diameter_cm: ["Đường kính", "cm"], net_weight_kg: ["Khối lượng thiết bị", "kg"],
  power_w: ["Công suất", "W"], capacity_l: ["Dung tích", "L"], noise_db: ["Độ ồn", "dB"], max_power_per_bulb_w: ["Công suất bóng tối đa", "W"],
  coverage_m2: ["Diện tích sử dụng", "m²"], design_material: ["Chất liệu", null], fixture_type: ["Kiểu lắp đặt", null],
  lumen: ["Quang thông", "lm"], tank_l: ["Dung tích bình nước", "L"], dust_bin_l: ["Dung tích hộp bụi", "L"],
  extraction_l_day: ["Công suất hút ẩm", "L/ngày"],
};

function brandSlug(name: string) {
  return name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export async function seedCatalogExpansion(prisma: PrismaClient) {
  const base = new URL("./", import.meta.url);
  const images = new URL("../../web/public/images/catalog/", base);
  const { products, wallFan } = manifest.parse(JSON.parse(await readFile(new URL("catalog-expansion.json", base), "utf8")));
  const entries = [...products, wallFan];
  if (new Set(entries.map((item) => item.slug)).size !== entries.length
    || new Set(entries.map((item) => item.sku)).size !== entries.length
    || new Set(entries.map((item) => item.image)).size !== entries.length) throw new Error("Duplicate catalog expansion record");
  await Promise.all(entries.map(async (item) => {
    if (item.imageFile !== item.slug + ".webp") throw new Error("Unexpected image filename for " + item.slug);
    await access(new URL(item.imageFile, images));
  }));

  return prisma.$transaction(async (tx) => {
    const categories = new Map((await tx.category.findMany({ where: { isActive: true } })).map((row) => [row.slug, row.id]));
    const spaces = new Map((await tx.space.findMany()).map((row) => [row.slug, row.id]));
    const styles = new Map((await tx.style.findMany()).map((row) => [row.slug, row.id]));
    const attributeIds = new Map<string, string>();
    let created = 0;
    let wallFanUpdated = false;
    for (const item of entries) {
      const categoryId = categories.get(item.category);
      const spaceId = spaces.get(item.room);
      const styleId = styles.get(item.style);
      if (!categoryId || !spaceId || !styleId) throw new Error("Missing taxonomy for " + item.slug);
      const existing = await tx.product.findUnique({
        where: { slug: item.slug },
        select: { id: true, name: true, variants: { select: { id: true, sku: true } } },
      });
      const isWallFan = item === wallFan;
      if (isWallFan && !existing) continue;
      if (existing && !existing.variants.some((variant) => variant.sku === item.sku)) throw new Error("Existing product uses a different SKU: " + item.slug);
      if (existing && !isWallFan) continue;
      if (existing && existing.name !== "Quạt treo tường lồng tròn") continue;
      const oldVariant = existing?.variants.find((variant) => variant.sku === item.sku);
      if (oldVariant && await tx.orderItem.count({ where: { variantId: oldVariant.id } })) continue;

      const brand = await tx.brand.upsert({ where: { slug: brandSlug(item.brand) }, update: {}, create: { slug: brandSlug(item.brand), name: item.brand } });
      const [weightG, packLengthMm, packWidthMm, packHeightMm] = item.package;
      const productData = { name: item.name, description: item.description, brandId: brand.id, warrantyMonths: item.warranty ?? 0 };
      const shipping = { weightG, packLengthMm, packWidthMm, packHeightMm, isFragile: item.isFragile };
      const imageUrl = "/images/catalog/" + item.imageFile;
      const image = { url: imageUrl, sourceUrl: item.image, width: item.width, height: item.height, alt: item.name, kind: "product", sortOrder: 0, author: null, license: null };
      const values: Record<string, Prisma.InputJsonValue> = {
        ...item.attrs, color_palette: item.color, companion_tags: item.tags, catalog_model: item.modelCode,
        catalog_specs: item.specs,
      };
      const attributes = [];
      for (const [key, value] of Object.entries(values)) {
        let attributeId = attributeIds.get(key);
        if (!attributeId) {
          const [label, unit] = definitions[key] ?? [key.replaceAll("_", " "), null];
          const type = typeof value === "number" ? "NUMBER" : typeof value === "string" ? "STRING" : "JSON";
          const attribute = await tx.attributeDefinition.upsert({ where: { key }, update: {}, create: { key, label, unit, type } });
          attributeId = attribute.id;
          attributeIds.set(key, attributeId);
        }
        attributes.push({ attributeId, value });
      }

      if (existing && oldVariant) {
        await tx.product.update({ where: { id: existing.id }, data: productData });
        await tx.variant.update({ where: { id: oldVariant.id }, data: shipping });
        await tx.productImage.updateMany({ where: { productId: existing.id, url: imageUrl }, data: image });
        for (const data of attributes) await tx.productAttribute.upsert({
          where: { productId_attributeId: { productId: existing.id, attributeId: data.attributeId } },
          update: { value: data.value }, create: { ...data, productId: existing.id },
        });
        wallFanUpdated = true;
      } else {
        await tx.product.create({ data: {
          ...productData, slug: item.slug, status: "ACTIVE", isActive: true, minPriceVnd: item.price,
          variants: { create: { ...shipping, sku: item.sku, stockQty: 10, priceVnd: item.price, isAvailable: true } },
          images: { create: image }, attributes: { create: attributes },
          categories: { create: { categoryId } }, spaces: { create: { spaceId } }, styles: { create: { styleId } },
        } });
        created++;
      }
    }
    const active = await tx.product.count({ where: { status: "ACTIVE", isActive: true } });
    return { created, active, wallFanUpdated };
  }, { timeout: 120_000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
