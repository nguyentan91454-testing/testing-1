import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../http/errors.js";
import { publicCatalogImage, publicTaxonomyImage } from "./catalog-image.js";

const querySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.string().trim().max(80).optional(),
  space: z.string().trim().max(80).optional(),
  style: z.string().trim().max(80).optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  minLumens: z.coerce.number().int().min(0).optional(),
  maxLumens: z.coerce.number().int().min(0).optional(),
  maxPower: z.coerce.number().min(0).optional(),
  minCapacity: z.coerce.number().min(0).optional(),
  minCoverage: z.coerce.number().min(0).optional(),
  socket: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  sort: z.enum(["newest", "price_asc", "price_desc"]).default("newest"),
}).refine((query) => query.minPrice === undefined || query.maxPrice === undefined || query.minPrice <= query.maxPrice, {
  path: ["minPrice"], message: "Giá tối thiểu phải nhỏ hơn hoặc bằng giá tối đa.",
}).refine((query) => query.minLumens === undefined || query.maxLumens === undefined || query.minLumens <= query.maxLumens, {
  path: ["minLumens"], message: "Quang thông tối thiểu phải nhỏ hơn hoặc bằng quang thông tối đa.",
});

export const catalogRouter = Router();

const productCardInclude = {
  categories: { include: { category: true } },
  images: { orderBy: { sortOrder: "asc" }, take: 1 },
  variants: {
    where: { isAvailable: true },
    select: { id: true, sku: true, priceVnd: true, compareAtPriceVnd: true, stockQty: true },
  },
} satisfies Prisma.ProductInclude;

catalogRouter.get("/trending", async (_request, response) => {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const inStock = { isAvailable: true, stockQty: { gt: 0 } };
  const ranked = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql
    `WITH sessions AS (
      SELECT product_id, session_id,
        MAX(CASE type WHEN 'ADD_TO_CART' THEN 3 ELSE 1 END) AS score
      FROM interaction_events
      WHERE ts >= ${since} AND type IN ('VIEW', 'ADD_TO_CART')
        AND product_id IS NOT NULL AND (context -> 'demo') IS DISTINCT FROM 'true'::jsonb
      GROUP BY product_id, session_id
    ), signals AS (
      SELECT product_id, SUM(score) AS score FROM sessions GROUP BY product_id
      UNION ALL
      SELECT v.product_id, SUM(oi.quantity) * 5 AS score
      FROM order_items oi JOIN orders o ON o.id = oi.order_id
        JOIN variants v ON v.id = oi.variant_id
      WHERE o.order_status = 'DELIVERED' AND o.created_at >= ${since}
        ${process.env.NODE_ENV === "production" ? Prisma.sql`AND NOT o.is_demo` : Prisma.empty}
      GROUP BY v.product_id
    )
    SELECT p.id FROM signals s JOIN products p ON p.id = s.product_id
    WHERE p.is_active AND p.status = 'ACTIVE'
      AND EXISTS (SELECT 1 FROM variants v WHERE v.product_id = p.id AND v.is_available AND v.stock_qty > 0)
    GROUP BY p.id ORDER BY SUM(s.score) DESC, p.slug ASC LIMIT 8`);
  const items = ranked.length ? await prisma.product.findMany({
    where: { id: { in: ranked.map(({ id }) => id) }, status: "ACTIVE", isActive: true, variants: { some: inStock } },
    include: { ...productCardInclude, variants: { ...productCardInclude.variants, where: inStock, orderBy: { priceVnd: "asc" } } },
  }) : [];
  const byId = new Map(items.map((item) => [item.id, { ...item, images: item.images.map(publicCatalogImage) }]));
  response.json({ success: true, data: ranked.flatMap(({ id }) => byId.get(id) ?? []) });
});

catalogRouter.post("/lookup", async (request, response) => {
  const { productIds } = z.object({ productIds: z.array(z.uuid()).min(1).max(50) }).parse(request.body);
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, status: "ACTIVE", isActive: true },
    include: productCardInclude,
  });
  response.json({ success: true, data: products.map((item) => ({ ...item, images: item.images.map(publicCatalogImage) })) });
});

catalogRouter.get("/", async (request, response, next) => {
  try {
    const query = querySchema.parse(request.query);
    const filters: Prisma.ProductWhereInput[] = [{ status: "ACTIVE", isActive: true }];
    if (query.q) {
      const matches = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM products
        WHERE status = 'ACTIVE' AND is_active = TRUE
          AND public.immutable_unaccent(lower(name)) LIKE '%' || public.immutable_unaccent(lower(${query.q})) || '%'
      `);
      filters.push({ id: { in: matches.map((match) => match.id) } });
    }
    if (query.category) filters.push({ categories: { some: { category: { OR: [
      { slug: query.category },
      { parent: { slug: query.category } },
    ] } } } });
    if (query.space) filters.push({ spaces: { some: { space: { slug: query.space } } } });
    if (query.style) filters.push({ styles: { some: { style: { slug: query.style } } } });
    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      filters.push({ variants: { some: {
        isAvailable: true,
        priceVnd: {
          ...(query.minPrice === undefined ? {} : { gte: query.minPrice }),
          ...(query.maxPrice === undefined ? {} : { lte: query.maxPrice }),
        },
      } } });
    }
    if (query.minLumens !== undefined || query.maxLumens !== undefined || query.socket) {
      const conditions: Prisma.Sql[] = [];
      if (query.minLumens !== undefined || query.maxLumens !== undefined) conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM product_attributes pa JOIN attribute_definitions ad ON ad.id = pa.attribute_id
        WHERE pa.product_id = p.id AND ad.key IN ('lumens', 'lumen')
          AND (pa.value #>> '{}') ~ '^[0-9]+(\\.[0-9]+)?$'
          ${query.minLumens === undefined ? Prisma.empty : Prisma.sql`AND (pa.value #>> '{}')::numeric >= ${query.minLumens}`}
          ${query.maxLumens === undefined ? Prisma.empty : Prisma.sql`AND (pa.value #>> '{}')::numeric <= ${query.maxLumens}`}
      )`);
      if (query.socket) conditions.push(Prisma.sql`EXISTS (
        SELECT 1 FROM product_attributes pa JOIN attribute_definitions ad ON ad.id = pa.attribute_id
        WHERE pa.product_id = p.id AND ad.key IN ('socket', 'socket_type', 'bulb_base')
          AND lower(pa.value #>> '{}') = lower(${query.socket})
      )`);
      const matches = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT p.id FROM products p WHERE p.status = 'ACTIVE' AND p.is_active = TRUE AND ${Prisma.join(conditions, " AND ")}`);
      filters.push({ id: { in: matches.map(({ id }) => id) } });
    }
    const applianceFilters = [
      { key: "power_w", value: query.maxPower, comparison: "max" },
      { key: "capacity_l", value: query.minCapacity, comparison: "min" },
      { key: "coverage_m2", value: query.minCoverage, comparison: "min" },
    ] as const;
    for (const filter of applianceFilters) {
      if (filter.value === undefined) continue;
      const matches = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT pa.product_id AS id FROM product_attributes pa
        JOIN attribute_definitions ad ON ad.id = pa.attribute_id
        WHERE ad.key = ${filter.key}
          AND CASE WHEN (pa.value #>> '{}') ~ '^[0-9]+(\\.[0-9]+)?$'
            THEN (pa.value #>> '{}')::numeric ${filter.comparison === "max" ? Prisma.sql`<=` : Prisma.sql`>=`} ${filter.value}
            ELSE FALSE END
      `);
      filters.push({ id: { in: matches.map(({ id }) => id) } });
    }

    const where: Prisma.ProductWhereInput = { AND: filters };
    const orderBy: Prisma.ProductOrderByWithRelationInput = query.sort === "newest"
      ? { createdAt: "desc" }
      : { minPriceVnd: query.sort === "price_asc" ? "asc" : "desc" };
    const [items, total] = await prisma.$transaction([
      prisma.product.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: productCardInclude,
      }),
      prisma.product.count({ where }),
    ]);

    response.json({
      success: true,
      data: items.map((item) => ({ ...item, images: item.images.map(publicCatalogImage) })),
      meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) },
    });
  } catch (error) {
    next(error);
  }
});

catalogRouter.get("/:slug/reviews", async (request, response, next) => {
  try {
    const { slug } = z.object({ slug: z.string().min(1).max(160) }).parse(request.params);
    const { page } = z.object({ page: z.coerce.number().int().min(1).max(100_000).default(1) }).parse(request.query);
    const product = await prisma.product.findFirst({
      where: { slug, status: "ACTIVE", isActive: true },
      select: { id: true },
    });
    if (!product) throw new HttpError(404, "Không tìm thấy sản phẩm", "PRODUCT_NOT_FOUND");

    const pageSize = 5;
    const verified = { productId: product.id, isSample: false };
    const select = { id: true, reviewerName: true, rating: true, comment: true, createdAt: true } as const;
    const [summary, reviews, samples] = await prisma.$transaction([
      prisma.productReview.aggregate({ where: verified, _avg: { rating: true }, _count: { _all: true } }),
      prisma.productReview.findMany({
        where: verified, select,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize, take: pageSize,
      }),
      prisma.productReview.findMany({
        where: { productId: product.id, isSample: true }, select,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 3,
      }),
    ]);
    response.json({ success: true, data: {
      reviews,
      samples: process.env.NODE_ENV === "production" ? [] : samples,
      averageRating: summary._avg.rating,
      total: summary._count._all,
      totalPages: Math.ceil(summary._count._all / pageSize),
    } });
  } catch (error) {
    next(error);
  }
});

catalogRouter.get("/:slug", async (request, response, next) => {
  try {
    const { slug } = z.object({ slug: z.string().min(1).max(160) }).parse(request.params);
    const product = await prisma.product.findFirst({
      where: { slug, status: "ACTIVE", isActive: true },
      include: {
        categories: { include: { category: true } },
        brand: true,
        images: { orderBy: { sortOrder: "asc" } },
        spaces: { include: { space: true } },
        styles: { include: { style: true } },
        attributes: { include: { attribute: true } },
        variants: {
          where: { isAvailable: true },
          include: { options: { include: { value: { include: { optionType: true } } } }, attributes: { include: { attribute: true } } },
          orderBy: { priceVnd: "asc" },
        },
      },
    });
    if (!product) throw new HttpError(404, "Không tìm thấy sản phẩm", "PRODUCT_NOT_FOUND");
    response.json({ success: true, data: {
      ...product,
      images: product.images.map(publicCatalogImage),
      spaces: product.spaces.map((link) => ({ ...link, space: publicTaxonomyImage(link.space) })),
      styles: product.styles.map((link) => ({ ...link, style: publicTaxonomyImage(link.style) })),
    } });
  } catch (error) {
    next(error);
  }
});

