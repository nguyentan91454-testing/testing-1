import { writeFile } from "node:fs/promises";
import { prisma } from "../../apps/api/src/lib/prisma.js";

async function main() {
  const output = process.argv[2];
  if (!output) throw new Error("Provide an output path.");
  const [products, events] = await Promise.all([
    prisma.product.findMany({
      where: { isActive: true, status: "ACTIVE", variants: { some: { isAvailable: true, stockQty: { gt: 0 } } } },
      select: {
        id: true, description: true,
        categories: { orderBy: { categoryId: "asc" }, select: { category: { select: { slug: true } } }, take: 1 },
        spaces: { orderBy: { spaceId: "asc" }, select: { space: { select: { slug: true } } }, take: 1 },
        styles: { orderBy: { styleId: "asc" }, select: { style: { select: { slug: true } } }, take: 1 },
        variants: {
          where: { isAvailable: true, stockQty: { gt: 0 } },
          orderBy: [{ priceVnd: "asc" }, { id: "asc" }], take: 1,
          select: { priceVnd: true, stockQty: true },
        },
        attributes: {
          select: { attribute: { select: { key: true } }, value: true },
        },
      },
    }),
    prisma.interactionEvent.findMany({
      where: {
        sessionId: { startsWith: "simulation:" }, context: { path: ["demo"], equals: true },
        productId: { not: null }, type: { in: ["VIEW", "ADD_TO_CART", "PURCHASE"] },
      },
      orderBy: [{ ts: "asc" }, { id: "asc" }],
      select: { sessionId: true, productId: true, type: true, ts: true },
    }),
  ]);
  const catalog = Object.fromEntries(products.map((p) => [p.id, [
    p.description, p.variants[0]!.priceVnd, p.categories[0]?.category.slug ?? "",
    p.spaces[0]?.space.slug ?? "", p.styles[0]?.style.slug ?? "", p.variants[0]!.stockQty,
    p.attributes.map(({ attribute, value }) => [attribute.key, value]),
  ]]));
  const sessions = new Map<string, Array<[number, string, string]>>();
  for (const event of events) {
    const session = sessions.get(event.sessionId) ?? [];
    session.push([event.ts.getTime(), event.productId!, event.type]);
    sessions.set(event.sessionId, session);
  }
  await writeFile(output, JSON.stringify({ catalog, sessions: [...sessions.values()] }));
}

main().catch((error: unknown) => {
  const code = error && typeof error === "object" && "code" in error ? error.code : "unknown";
  console.error("Could not export the project experiment dataset.", code);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
