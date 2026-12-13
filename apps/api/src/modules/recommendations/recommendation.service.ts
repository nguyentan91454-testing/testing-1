import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { isFixtureWithinClearance } from "../lighting/lighting.service.js";

export type RecommendationContext = {
  sourceProductId?: string;
  space?: string;
  style?: string;
  excludeProductIds?: string[];
  preferences?: ReadonlyMap<string, number>;
  companionExcludeIds?: string[];
  mode?: "similar" | "companion";
  maxPrice?: number;
  ceilingHeightM?: number;
  clearanceHeightM?: number;
  limit?: number;
};

type Source = "CONTENT" | "COLLABORATIVE" | "HYBRID";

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
  variants: { where: { isAvailable: true, stockQty: { gt: 0 } }, orderBy: [{ priceVnd: "asc" }, { id: "asc" }], select: { id: true, sku: true, priceVnd: true, compareAtPriceVnd: true, stockQty: true, attributes: { select: { attribute: { select: { key: true } }, value: true } } } },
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

function descriptionTerms(description: string) {
  return new Set(description.toLocaleLowerCase("vi").match(/[\p{L}\p{N}]{3,}/gu) ?? []);
}

function priceFit(left: number, right: number) {
  return left > 0 && right > 0 ? Math.min(left, right) / Math.max(left, right) : 0;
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
    score += 0.05 * priceFit(source.variants?.[0]?.priceVnd ?? source.minPriceVnd, candidate.variants[0]?.priceVnd ?? candidate.minPriceVnd);
    const sourceAttributes = new Map(source.attributes.filter(({ attribute }) => attribute.key !== "companion_tags").map(({ attribute, value }) => [attribute.key, JSON.stringify(value)]));
    if (candidate.attributes.some(({ attribute, value }) => sourceAttributes.has(attribute.key) && sourceAttributes.get(attribute.key) === JSON.stringify(value))) score += 0.05;
    const left = descriptionTerms(source.description ?? "");
    const right = descriptionTerms(candidate.description);
    score += 0.1 * overlap(left, right) / Math.max(1, new Set([...left, ...right]).size);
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

function toRecommendation(product: SelectedProduct, score: number, source: Source, reason: string) {
  return { ...product, minPriceVnd: product.variants[0]?.priceVnd ?? product.minPriceVnd, variants: product.variants.slice(0, 8), description: product.description.slice(0, 1000), recommendationScore: Number(score.toFixed(4)), recommendationSource: source, reason };
}

export async function recommendProducts(context: RecommendationContext) {
  const limit = Math.min(Math.max(context.limit ?? 4, 1), 8);
  const excluded = new Set([...(context.excludeProductIds ?? []), ...(context.companionExcludeIds ?? [])]);
  const source = context.sourceProductId
    ? await prisma.product.findFirst({ where: { id: context.sourceProductId, status: "ACTIVE", isActive: true }, select: productSelect })
    : null;
  if (source) excluded.add(source.id);
  const anchors = [...new Set([...(source ? [source.id] : []), ...(context.mode === "companion" ? context.excludeProductIds ?? [] : [])])];
  const similarities = anchors.length && context.mode !== "similar"
    ? await prisma.itemSimilarity.findMany({ where: { productId: { in: anchors }, source: { in: ["COLLABORATIVE", "HYBRID"] }, OR: [{ modelRunId: null }, { modelRun: { isActive: true } }] }, select: { score: true, similarId: true } })
    : [];
  const variantWhere = { isAvailable: true, stockQty: { gt: 0 }, ...(context.maxPrice === undefined ? {} : { priceVnd: { lte: context.maxPrice } }) };
  const candidateWhere: Prisma.ProductWhereInput = {
    status: "ACTIVE", isActive: true, id: { notIn: [...excluded] },
    variants: { some: variantWhere },
    ...(context.space ? { spaces: { some: { space: { slug: context.space } } } } : {}),
    ...(context.style ? { styles: { some: { style: { slug: context.style } } } } : {}),
  };
  const candidates = await prisma.product.findMany({ where: candidateWhere, select: { ...productSelect, variants: { ...productSelect.variants, where: variantWhere } } });
  const recentIds = [...new Set([...(context.preferences?.keys() ?? []), ...anchors.filter((id) => id !== source?.id)])];
  const recent = recentIds.length ? await prisma.product.findMany({ where: { id: { in: recentIds }, status: "ACTIVE", isActive: true }, select: productSelect }) : [];
  const sales = !source && !recent.length ? await prisma.orderItem.groupBy({ by: ["variantId"], where: { order: { orderStatus: "DELIVERED" } }, _sum: { quantity: true } }) : [];
  const soldVariants = sales.length ? await prisma.variant.findMany({ where: { id: { in: sales.map((item) => item.variantId) } }, select: { id: true, productId: true } }) : [];
  const popularity = new Map<string, number>();
  for (const variant of soldVariants) popularity.set(variant.productId, (popularity.get(variant.productId) ?? 0) + (sales.find((item) => item.variantId === variant.id)?._sum.quantity ?? 0));
  const maxPopularity = Math.max(1, ...popularity.values());
  const similarityById = new Map<string, number>();
  for (const item of similarities) similarityById.set(item.similarId, Math.max(similarityById.get(item.similarId) ?? 0, Math.min(1, item.score)));
  const weightedRecent = recent.map((product) => ({ product, weight: (context.preferences?.get(product.id) ?? 0) + (anchors.includes(product.id) ? 3 : 0) }));
  const totalWeight = weightedRecent.reduce((sum, item) => sum + item.weight, 0);
  const ranked = candidates.flatMap((candidate) => {
    if (excluded.has(candidate.id)) return [];
    const variants = candidate.variants.filter((variant) => {
      if (variant.stockQty < 1 || (context.maxPrice !== undefined && variant.priceVnd > context.maxPrice)) return false;
      if (context.ceilingHeightM === undefined) return true;
      const attributes = new Map([...candidate.attributes, ...variant.attributes].map((item) => [item.attribute.key, item]));
      return isFixtureWithinClearance([...attributes.values()], candidate.categories.map(({ category }) => category.slug), context.ceilingHeightM, context.clearanceHeightM ?? 2.1);
    });
    if (!variants.length) return [];
    const product = { ...candidate, variants };
    const content = contentScore(source, product, context);
    const collaborative = similarityById.get(product.id) ?? 0;
    const sessionScore = totalWeight ? weightedRecent.reduce((sum, item) => sum + item.weight * contentScore(item.product, product, {}), 0) / totalWeight : 0;
    const categoryMatch = !!source && source.categories.some(({ category }) => category && product.categories.some((item) => item.category?.slug === category.slug));
    const complement = source ? Math.min(1, overlap(tags(source), tags(product)) / 2) : 0;
    const base = context.mode === "companion" ? 0.65 * complement + 0.35 * content : context.mode === "similar" ? 0.85 * content + 0.15 * Number(categoryMatch) : content;
    const stock = Math.min(1, variants[0]!.stockQty / 5);
    const price = source ? priceFit(source.minPriceVnd, variants[0]!.priceVnd) : stock;
    const business = 0.6 * stock + 0.4 * price;
    const popular = (popularity.get(product.id) ?? 0) / maxPopularity;
    const sharedSpace = source?.spaces.some(({ space }) => space && product.spaces.some((item) => item.space.slug === space.slug));
    const sharedStyle = source?.styles.some(({ style }) => style && product.styles.some((item) => item.style.slug === style.slug));
    if (source && !categoryMatch && !sharedSpace && !sharedStyle && !complement && !collaborative && sessionScore < 0.2 && !context.space && !context.style && content < 0.15) return [];
    // Recent authenticated or cookie history should materially change the home feed.
    // Keep content, collaborative and stock signals, while preventing a static
    // catalog order from overpowering a clear recent preference.
    const score = (similarities.length ? 0.5 : 0.55) * Math.max(base, popular) + 0.3 * collaborative + 0.45 * sessionScore + 0.1 * business;
    const algorithm: Source = collaborative > 0 ? (base || sessionScore ? "HYBRID" : "COLLABORATIVE") : "CONTENT";
    const reason = collaborative && !base ? "Thường xuất hiện cùng sản phẩm bạn quan tâm" : popular ? "Được mua trong các đơn đã giao" : reasonFor(source, product, context);
    return [{ product, score, algorithm, reason }];
  }).sort((left, right) => right.score - left.score || left.product.slug.localeCompare(right.product.slug)).slice(0, Math.max(20, limit * 3));
  const results = [];
  const categoryCounts = new Map<string, number>();
  while (results.length < limit && ranked.length) {
    const category = (item: typeof ranked[number]) => item.product.categories[0]?.category?.slug ?? "";
    const adjusted = (item: typeof ranked[number]) => item.score - (context.mode === "similar" && source ? 0 : 0.08 * (categoryCounts.get(category(item)) ?? 0));
    const best = ranked.reduce((index, item, current) => adjusted(item) > adjusted(ranked[index]!) ? current : index, 0);
    const { product, score, algorithm, reason } = ranked.splice(best, 1)[0]!;
    const key = product.categories[0]?.category?.slug ?? "";
    categoryCounts.set(key, (categoryCounts.get(key) ?? 0) + 1);
    results.push(toRecommendation(product, score, algorithm, reason));
  }
  const algorithm: Source = results.some((item) => item.recommendationSource === "HYBRID") ? "HYBRID" : results.some((item) => item.recommendationSource === "COLLABORATIVE") ? "COLLABORATIVE" : "CONTENT";
  return { products: results, algorithm };
}
