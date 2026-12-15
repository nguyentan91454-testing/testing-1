import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { prisma } from "../../apps/api/src/lib/prisma.js";
import { recommendProducts } from "../../apps/api/src/modules/recommendations/recommendation.service.js";

type Query = {
  candidates: string[];
  purchases?: string[];
  interactions?: [string, number][];
  similarities: [string, number][];
};

type Snapshot = {
  catalog: Record<string, [string, number, string?, string?, string?, number?, [string, unknown][]?]>;
  sales: Record<string, number>;
  queries: Query[];
};

function catalogProduct(id: string, [description, price, category, space, style, stock = 5, sourceAttributes]: Snapshot["catalog"][string]) {
  return {
    id, slug: id, description, minPriceVnd: price,
    categories: category ? [{ category: { slug: category, name: category } }] : [],
    spaces: space ? [{ space: { slug: space, name: space } }] : [],
    styles: style ? [{ style: { slug: style, name: style } }] : [],
    images: [],
    attributes: (sourceAttributes ?? []).map(([key, value]) => ({
      attribute: { key, label: key, unit: null }, value,
    })),
    variants: [{ id, priceVnd: price, stockQty: stock, attributes: [] }],
  };
}

async function main() {
  const [input, output, topK] = process.argv.slice(2);
  if (!input || !output || !topK) throw new Error("Usage: storefront.ts <queries.jsonl> <ranking.json> <top-k>");
  const lines = createInterface({ input: createReadStream(input, "utf8"), crlfDelay: Infinity });
  const predictions: string[][] = [];
  let predictMilliseconds = 0;

  // Replace the database reads only in this experiment process.
  let products: Map<string, ReturnType<typeof catalogProduct>>;
  let sales: [string, number][];
  let query: Query;
  Object.defineProperties(prisma, {
    product: {
      value: {
        findFirst: async ({ where }: { where: { id: string } }) => products.get(where.id) ?? null,
        findMany: async ({ where }: { where: { id: { in?: string[] } } }) =>
          (where.id.in ?? query.candidates).map((id) => {
            const product = products.get(id);
            if (!product) throw new Error(`Missing historical catalog entry for ${id}`);
            return product;
          }),
      },
    },
    itemSimilarity: {
      value: { findMany: async () => query.similarities.map(([similarId, score]) => ({ similarId, score })) },
    },
    orderItem: {
      value: { groupBy: async () => sales.map(([variantId, quantity]) => ({ variantId, _sum: { quantity } })) },
    },
    variant: {
      value: { findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({ id, productId: id })) },
    },
  });

  for await (const line of lines) {
    const snapshot: Snapshot = JSON.parse(line);
    products = new Map(Object.entries(snapshot.catalog).map(([id, data]) => [id, catalogProduct(id, data)]));
    sales = Object.entries(snapshot.sales);
    for (query of snapshot.queries) {
      const preferences = new Map<string, number>();
      const events = query.interactions ?? query.purchases!.map((item) => [item, 4] as const);
      for (const [index, [item, weight]] of events.entries()) {
        preferences.set(item, Math.max(preferences.get(item) ?? 0, weight / (1 + index / 8)));
      }
      const sourceProductId = [...preferences].sort((left, right) => right[1] - left[1])[0]?.[0];
      const start = performance.now();
      const { products: ranked } = await recommendProducts({ sourceProductId, preferences, limit: Number(topK) });
      predictMilliseconds += performance.now() - start;
      predictions.push(ranked.map(({ id }) => id));
    }
  }

  await writeFile(output, JSON.stringify({
    predictions, predict_seconds: Math.round(predictMilliseconds) / 1000,
  }));
  console.log(`Storefront ranker: ${predictions.length.toLocaleString("en-US")} test queries.`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
