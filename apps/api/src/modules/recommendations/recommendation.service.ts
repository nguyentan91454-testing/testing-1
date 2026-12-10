import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";

export type RecommendationContext = {
  sessionId?: string;
  userId?: string;
  sourceProductId?: string;
  space?: string;
  style?: string;
  excludeProductIds?: string[];
  limit?: number;
};

export type RecommendationResult = {
  products: Array<Record<string, unknown> & {
    recommendationScore: number;
    recommendationSource: "CONTENT" | "COLLABORATIVE" | "HYBRID";
    reason: string;
  }>;
  algorithm: "CONTENT" | "COLLABORATIVE" | "HYBRID";
};

const productSelect = {
  id: true,
  slug: true,
  name: true,
  description: true,
  minPriceVnd: true,
  categories: { select: { category: { select: { slug: true, name: true } } } },
  spaces: { select: { space: { select: { slug: true, name: true } } } },
  styles: { select: { style: { select: { slug: true, name: true } } } },
  images: { orderBy: { sortOrder: "asc" as const }, take: 1, select: { id: true, url: true, alt: true } },
  attributes: { select: { attribute: { select: { key: true, label: true, unit: true } }, value: true } },
  variants: { where: { isAvailable: true, stockQty: { gt: 0 } }, take: 8, select: { id: true, sku: true, priceVnd: true, compareAtPriceVnd: true, stockQty: true } },
} satisfies Prisma.ProductSelect;

type SelectedProduct = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

function tags(product: Pick<SelectedProduct, "attributes">): Set<string> {
  const value = product.attributes.find(({ attribute }) => attribute.key === "companion_tags")?.value;
  return new Set(Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === "string") : []);
}

function overlap(left: Set<string>, right: Set<string>): number {
  let score = 0;
  for (const value of left) if (right.has(value)) score += 1;
  return score;
}

function contentScore(source: SelectedProduct | null, candidate: SelectedProduct, context: RecommendationContext): number {
  let score = 0;
  if (source) {
    const sourceCategories = new Set((source.categories ?? []).map(({ category }) => category?.slug).filter((value): value is string => Boolean(value)));
    const sourceSpaces = new Set((source.spaces ?? []).map(({ space }) => space?.slug).filter((value): value is string => Boolean(value)));
    const sourceStyles = new Set((source.styles ?? []).map(({ style }) => style?.slug).filter((value): value is string => Boolean(value)));
    score += (candidate.categories ?? []).some(({ category }) => category && sourceCategories.has(category.slug)) ? 0.25 : 0;
    score += (candidate.spaces ?? []).some(({ space }) => space && sourceSpaces.has(space.slug)) ? 0.25 : 0;
    score += (candidate.styles ?? []).some(({ style }) => style && sourceStyles.has(style.slug)) ? 0.2 : 0;
    score += Math.min(overlap(tags(source), tags(candidate)) * 0.1, 0.2);
  }
  if (context.space && candidate.spaces.some(({ space }) => space.slug === context.space)) score += 0.2;
  if (context.style && candidate.styles.some(({ style }) => style.slug === context.style)) score += 0.2;
  return Math.min(score, 1);
}

function reasonFor(source: SelectedProduct | null, candidate: SelectedProduct, context: RecommendationContext): string {
  const sharedSpace = source?.spaces?.find(({ space }) => space && (candidate.spaces ?? []).some((item) => item.space && item.space.slug === space.slug))?.space?.name
    ?? candidate.spaces?.find(({ space }) => space && space.slug === context.space)?.space?.name;
  const sharedStyle = source?.styles?.find(({ style }) => style && (candidate.styles ?? []).some((item) => item.style && item.style.slug === style.slug))?.style?.name
    ?? candidate.styles?.find(({ style }) => style && style.slug === context.style)?.style?.name;
  const sharedTags = source ? overlap(tags(source), tags(candidate)) : 0;
  if (sharedSpace && sharedStyle) return "Cùng phong cách " + sharedStyle + " và phù hợp " + sharedSpace.toLocaleLowerCase("vi");
  if (sharedStyle) return "Cùng phong cách " + sharedStyle;
  if (sharedSpace) return "Phù hợp " + sharedSpace.toLocaleLowerCase("vi");
  if (sharedTags > 0) return "Có thể phối cùng sản phẩm bạn đang quan tâm";
  return "Được chọn từ các sản phẩm đang có sẵn";
}

function toRecommendation(product: SelectedProduct, score: number, source: "CONTENT" | "COLLABORATIVE" | "HYBRID", reason: string) {
  return { ...product, description: product.description.slice(0, 1000), recommendationScore: Number(score.toFixed(4)), recommendationSource: source, reason };
}

export async function recommendProducts(context: RecommendationContext): Promise<RecommendationResult> {
  const limit = Math.min(Math.max(context.limit ?? 4, 1), 8);
  const excluded = new Set(context.excludeProductIds ?? []);
  const source = context.sourceProductId
    ? await prisma.product.findFirst({ where: { id: context.sourceProductId, status: "ACTIVE", isActive: true }, select: productSelect })
    : null;
  if (source) excluded.add(source.id);
  const similarities = source
    ? await prisma.itemSimilarity.findMany({ where: { productId: source.id, similar: { status: "ACTIVE", isActive: true, variants: { some: { isAvailable: true, stockQty: { gt: 0 } } } } }, orderBy: { score: "desc" }, take: limit * 3, select: { score: true, source: true, similar: { select: productSelect } } })
    : [];
  const sourceTags = source ? [...tags(source)] : [];
  const relatedToSource: Prisma.ProductWhereInput[] = source ? [
    ...((source.categories ?? []).length ? [{ categories: { some: { category: { slug: { in: (source.categories ?? []).map(({ category }) => category?.slug).filter((value): value is string => Boolean(value)) } } } } }] : []),
    ...((source.spaces ?? []).length ? [{ spaces: { some: { space: { slug: { in: (source.spaces ?? []).map(({ space }) => space?.slug).filter((value): value is string => Boolean(value)) } } } } }] : []),
    ...((source.styles ?? []).length ? [{ styles: { some: { style: { slug: { in: (source.styles ?? []).map(({ style }) => style?.slug).filter((value): value is string => Boolean(value)) } } } } }] : []),
    ...sourceTags.map((tag) => ({ attributes: { some: { attribute: { key: "companion_tags" }, value: { array_contains: [tag] } } } })),
  ] : [];
  const candidateWhere: Prisma.ProductWhereInput = {
    status: "ACTIVE", isActive: true, id: { notIn: [...excluded] },
    variants: { some: { isAvailable: true, stockQty: { gt: 0 } } },
    ...(relatedToSource.length ? { OR: relatedToSource } : {}),
    ...(context.space ? { spaces: { some: { space: { slug: context.space } } } } : {}),
    ...(context.style ? { styles: { some: { style: { slug: context.style } } } } : {}),
  };
  const candidates = await prisma.product.findMany({ where: candidateWhere, select: productSelect, take: Math.max(limit * 5, 15), orderBy: { createdAt: "desc" } });
  const similarityById = new Map(similarities.map((item) => [item.similar.id, item]));
  const ranked = candidates.map((product) => {
    const similarity = similarityById.get(product.id);
    const content = contentScore(source, product, context);
    const collaborative = similarity?.score ?? 0;
    const score = similarity ? 0.5 * content + 0.3 * collaborative + 0.2 * content : content;
    const algorithm = similarity ? "HYBRID" as const : "CONTENT" as const;
    return { product, score, algorithm, reason: reasonFor(source, product, context) };
  }).sort((left, right) => right.score - left.score);
  const results = ranked.slice(0, limit).map(({ product, score, algorithm, reason }) => toRecommendation(product, score, algorithm, reason));
  if (results.length < limit) for (const item of similarities) {
    if (results.some((result) => result.id === item.similar.id) || excluded.has(item.similar.id)) continue;
    results.push(toRecommendation(item.similar, item.score, item.source === "CONTENT" ? "CONTENT" : "COLLABORATIVE", reasonFor(source, item.similar, context)));
    if (results.length === limit) break;
  }
  return { products: results, algorithm: results.some((item) => item.recommendationSource === "HYBRID") ? "HYBRID" : "CONTENT" };
}

export async function recordRecommendationShown(sessionId: string, productIds: string[], placement: string, algorithm: RecommendationResult["algorithm"], userId?: string) {
  if (!productIds.length) return;
  await prisma.recommendationEvent.createMany({ data: productIds.map((productId) => ({ sessionId, productId, placement, algorithm, ...(userId ? { userId } : {}) })) });
}
