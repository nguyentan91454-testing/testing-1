import { PrismaClient, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";

const prisma = new PrismaClient();
const action = process.argv[2];
const includeDemo = process.argv.includes("--include-demo");
const dryRun = process.argv.includes("--dry-run");

type Basket = { products: string[]; time: number };

async function loadBaskets(): Promise<Basket[]> {
  const [orders, events] = await Promise.all([
    prisma.order.findMany({
      where: { orderStatus: "DELIVERED", ...(includeDemo ? {} : { isDemo: false }) },
      select: { createdAt: true, items: { select: { variant: { select: { productId: true } } } } },
    }),
    prisma.interactionEvent.findMany({ where: { productId: { not: null }, type: { in: ["VIEW", "ADD_TO_CART", "PURCHASE"] } }, orderBy: [{ ts: "asc" }, { id: "asc" }], select: { sessionId: true, userId: true, productId: true, ts: true, context: true } }),
  ]);
  const sessions = new Map<string, Basket>();
  const completed: Basket[] = [];
  for (const event of events) {
    const context = event.context as { demo?: boolean; orderId?: string } | null;
    if (!includeDemo && context?.demo) continue;
    if (event.sessionId.startsWith("seed-commerce:") || context?.orderId) continue;
    const key = event.sessionId + ":" + (event.userId ?? "guest");
    const time = event.ts.getTime();
    const previous = sessions.get(key);
    const startsNew = previous && time - previous.time > 30 * 60_000;
    if (startsNew) completed.push(previous);
    const basket = previous && !startsNew ? previous : { products: [], time };
    if (event.productId && !basket.products.includes(event.productId)) basket.products.push(event.productId);
    basket.time = event.ts.getTime();
    sessions.set(key, basket);
  }
  return [...orders.map((order) => ({ products: [...new Set(order.items.map((item) => item.variant.productId))], time: order.createdAt.getTime() })), ...completed, ...sessions.values()].filter((basket) => basket.products.length > 1).sort((a, b) => a.time - b.time);
}

function similarities(baskets: Basket[]) {
  const counts = new Map<string, number>();
  const pairs = new Map<string, Map<string, number>>();
  for (const { products } of baskets) {
    for (const left of products) {
      counts.set(left, (counts.get(left) ?? 0) + 1);
      const neighbors = pairs.get(left) ?? new Map<string, number>();
      for (const right of products) if (left !== right) neighbors.set(right, (neighbors.get(right) ?? 0) + 1);
      pairs.set(left, neighbors);
    }
  }
  return [...pairs].flatMap(([productId, neighbors]) => [...neighbors].map(([similarId, count]) => ({ productId, similarId, score: count / Math.sqrt(counts.get(productId)! * counts.get(similarId)!) })));
}

async function simulate() {
  if (process.env.NODE_ENV === "production") throw new Error("Dữ liệu mô phỏng chỉ được tạo ngoài môi trường production.");
  const products = await prisma.product.findMany({ where: { status: "ACTIVE", isActive: true }, select: { id: true, spaces: { select: { spaceId: true } }, styles: { select: { styleId: true } } } });
  if (products.length < 2) throw new Error("Cần ít nhất hai sản phẩm đang bán.");
  const groups = [...new Set(products.flatMap((product) => product.spaces.map((space) => space.spaceId)))].slice(0, 6);
  if (!groups.length) throw new Error("Cần dữ liệu không gian trong catalog.");
  const batchId = randomUUID();
  const data: Prisma.InteractionEventCreateManyInput[] = [];
  for (let index = 0; index < 200; index++) {
    const sessionId = "simulation:" + batchId + ":" + index;
    const group = groups[index % groups.length];
    const pool = products.filter((product) => product.spaces.some((space) => space.spaceId === group));
    const available = pool.length >= 2 ? pool : products;
    const anchor = available[Math.floor(Math.random() * available.length)]!;
    const preferredStyles = new Set(anchor.styles.map((style) => style.styleId));
    const shuffled = [...available].filter((product) => product.id !== anchor.id).sort((a, b) => {
      const aMatch = a.styles.some((style) => preferredStyles.has(style.styleId)) ? 1 : 0;
      const bMatch = b.styles.some((style) => preferredStyles.has(style.styleId)) ? 1 : 0;
      return bMatch - aMatch || Math.random() - 0.5;
    });
    const noise = products[Math.floor(Math.random() * products.length)]!;
    const selected = [...new Map([anchor, ...shuffled.slice(0, 2 + Math.floor(Math.random() * 4)), ...(Math.random() < 0.2 ? [noise] : [])].map((product) => [product.id, product])).values()];
    for (const [position, product] of selected.entries()) {
      const context = { demo: true, batchId, persona: index % groups.length };
      const ts = new Date(Date.now() - (200 - index) * 3600000 + position * 60000);
      data.push({ sessionId, productId: product.id, type: "VIEW", context, ts });
      if (Math.random() < 0.45) data.push({ sessionId, productId: product.id, type: "ADD_TO_CART", context, ts: new Date(ts.getTime() + 10000) });
      if (Math.random() < 0.15) data.push({ sessionId, productId: product.id, type: "PURCHASE", context, ts: new Date(ts.getTime() + 20000) });
    }
  }
  await prisma.interactionEvent.createMany({ data });
  console.log(JSON.stringify({ batchId, sessions: 200, events: data.length }));
}

async function train() {
  const baskets = await loadBaskets();
  if (!baskets.length) throw new Error("Không có phiên hoặc đơn hàng đủ sản phẩm để huấn luyện.");
  const pairs = similarities(baskets);
  if (dryRun) {
    console.log(JSON.stringify({ baskets: baskets.length, pairs: pairs.length, includeDemo, dryRun }));
    return;
  }
  if (includeDemo && process.env.NODE_ENV === "production") throw new Error("Production chỉ dùng dữ liệu thật.");
  await prisma.$transaction(async (tx) => {
    const run = await tx.modelRun.create({ data: { algorithm: "co-occurrence-cosine", dataVersion: new Date().toISOString(), params: { includeDemo }, metrics: { baskets: baskets.length, pairs: pairs.length }, isActive: true } });
    await tx.modelRun.updateMany({ where: { algorithm: run.algorithm, id: { not: run.id } }, data: { isActive: false } });
    await tx.itemSimilarity.deleteMany({ where: { source: "COLLABORATIVE", modelRun: { algorithm: run.algorithm, id: { not: run.id } } } });
    await tx.itemSimilarity.createMany({ data: pairs.map((pair) => ({ ...pair, source: "COLLABORATIVE", modelRunId: run.id })), skipDuplicates: true });
  }, { timeout: 120000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  console.log(JSON.stringify({ baskets: baskets.length, pairs: pairs.length, includeDemo }));
}

async function evaluate() {
  const baskets = await loadBaskets();
  const split = Math.floor(baskets.length * 0.8);
  if (split < 1 || baskets.length - split < 1) throw new Error("Cần ít nhất hai phiên hoặc đơn hàng để đánh giá.");
  const pairs = similarities(baskets.slice(0, split));
  const active = await prisma.product.findMany({ where: { status: "ACTIVE", isActive: true, variants: { some: { isAvailable: true, stockQty: { gt: 0 } } } }, select: { id: true } });
  const eligible = new Set(active.map(({ id }) => id));
  const index = new Map<string, typeof pairs>();
  for (const pair of pairs) {
    if (!eligible.has(pair.similarId)) continue;
    const neighbors = index.get(pair.productId) ?? [];
    neighbors.push(pair);
    index.set(pair.productId, neighbors);
  }
  let hits = 0;
  let ndcg = 0;
  const recommended = new Set<string>();
  for (const basket of baskets.slice(split)) {
    const anchor = basket.products[0]!;
    const relevant = new Set(basket.products.slice(1));
    const top = (index.get(anchor) ?? []).sort((a, b) => b.score - a.score || a.similarId.localeCompare(b.similarId)).slice(0, 5);
    top.forEach((item) => recommended.add(item.similarId));
    if (top.some((item) => relevant.has(item.similarId))) hits++;
    const dcg = top.reduce((sum, item, rank) => sum + (relevant.has(item.similarId) ? 1 / Math.log2(rank + 2) : 0), 0);
    const ideal = Array.from({ length: Math.min(5, relevant.size) }, (_, rank) => 1 / Math.log2(rank + 2)).reduce((a, b) => a + b, 0);
    ndcg += ideal ? dcg / ideal : 0;
  }
  const n = baskets.length - split;
  console.log(JSON.stringify({ trainBaskets: split, testBaskets: n, hitAt5: hits / n, ndcgAt5: ndcg / n, coverage: eligible.size ? recommended.size / eligible.size : 0, includeDemo }, null, 2));
}

async function report() {
  const where = { placement: { in: ["home", "cart", "product_similar", "product_companion", "chat"] }, shownAt: { gte: new Date(Date.now() - 30 * 86400000) } };
  const [impressions, clicks, addedToCart] = await Promise.all([
    prisma.recommendationEvent.groupBy({ by: ["placement"], where, _count: { _all: true } }),
    prisma.recommendationEvent.groupBy({ by: ["placement"], where: { ...where, clicked: true }, _count: { _all: true } }),
    prisma.recommendationEvent.groupBy({ by: ["placement"], where: { ...where, addedToCart: true }, _count: { _all: true } }),
  ]);
  const placements = impressions.map(({ placement, _count }) => {
    const clickCount = clicks.find((row) => row.placement === placement)?._count._all ?? 0;
    return { placement, impressions: _count._all, clicks: clickCount, addedToCart: addedToCart.find((row) => row.placement === placement)?._count._all ?? 0, ctr: clickCount / _count._all };
  });
  const shown = placements.reduce((sum, row) => sum + row.impressions, 0);
  const clicked = placements.reduce((sum, row) => sum + row.clicks, 0);
  console.log(JSON.stringify({ windowDays: 30, impressions: shown, clicks: clicked, ctr: shown ? clicked / shown : null, placements }, null, 2));
}

try {
  if (action === "simulate") await simulate();
  else if (action === "train") await train();
  else if (action === "evaluate") await evaluate();
  else if (action === "report") await report();
  else throw new Error("Chọn simulate, train, evaluate hoặc report. Thêm --include-demo để dùng dữ liệu demo khi huấn luyện hoặc đánh giá.");
} finally {
  await prisma.$disconnect();
}
