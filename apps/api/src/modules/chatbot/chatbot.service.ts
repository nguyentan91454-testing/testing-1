import { Prisma } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { limitedModeText, systemPrompt } from "./chatbot.prompts.js";
import { geminiProvider, type ProviderMessage, type ProviderToolCall } from "./chatbot.provider.js";
import { groqProvider, openAIProvider } from "./chatbot.openai.provider.js";
import { executeChatTool, findBestSellingProducts, type ChatToolContext } from "./chat.tools.js";

const defaultPolicy = {
  dailyBudgetMicroUsd: 350_000,
  monthlyBudgetMicroUsd: 8_000_000,
  inputCostMicroUsdPerMillionTokens: 1_000_000,
  outputCostMicroUsdPerMillionTokens: 5_000_000,
  demoMode: false,
};
const policySchema = z.object({
  dailyBudgetMicroUsd: z.number().int().min(10_000).max(100_000_000),
  monthlyBudgetMicroUsd: z.number().int().min(100_000).max(1_000_000_000),
  inputCostMicroUsdPerMillionTokens: z.number().int().min(0).max(100_000_000),
  outputCostMicroUsdPerMillionTokens: z.number().int().min(0).max(100_000_000),
  demoMode: z.boolean(),
});

export type ChatPolicy = z.infer<typeof policySchema>;
export type ChatContactDetails = { name: string; phone: string };
export type ChatOrderVerification = { code: string; phoneLast4: string };

export function redactPersonalData(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email đã ẩn]")
    .replace(/(?:tôi tên là|tên tôi là|my name is)\s+[^,.!?\n]{2,80}/gi, "[tên đã ẩn]")
    .replace(/(?:địa chỉ|address)\s*[:：]?\s*[^.!?\n,;]{5,120}/gi, "[địa chỉ đã ẩn]")
    .replace(/(?:số nhà|nhà số)\s*\d+[^.!?\n,;]{0,100}/gi, "[địa chỉ đã ẩn]")
    .replace(/(?:ở|tại|đến|giao tới)\s+(?:số\s*)?\d{1,5}(?!\s*(?:m(?:2|²|ét)?|lumen|w|kw)\b)[^.!?\n,;]{5,100}/gi, "[địa chỉ đã ẩn]")
    .replace(/(?:\+?84|0)[\s().-]?(?:\d[\s().-]?){8,10}/g, "[số điện thoại đã ẩn]");
}

export async function getChatPolicy(): Promise<ChatPolicy> {
  const setting = await prisma.setting.findUnique({ where: { key: "chatbot_policy" }, select: { value: true } });
  const parsed = policySchema.safeParse(setting?.value);
  return parsed.success ? parsed.data : defaultPolicy;
}

function todayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function monthUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function getAiUsage() {
  const [today, month] = await Promise.all([
    prisma.aiUsage.findUnique({ where: { day: todayUtc() }, select: { tokens: true, estCostMicroUsd: true } }),
    prisma.aiUsage.aggregate({ where: { day: { gte: monthUtc() } }, _sum: { tokens: true, estCostMicroUsd: true } }),
  ]);
  return {
    today: { tokens: today?.tokens ?? 0n, estCostMicroUsd: today?.estCostMicroUsd ?? 0n },
    month: { tokens: month._sum.tokens ?? 0n, estCostMicroUsd: month._sum.estCostMicroUsd ?? 0n },
  };
}

function estimateCost(inputTokens: number, outputTokens: number, policy: ChatPolicy): number {
  return Math.ceil((inputTokens * policy.inputCostMicroUsdPerMillionTokens + outputTokens * policy.outputCostMicroUsdPerMillionTokens) / 1_000_000);
}

function limitFor(policy: ChatPolicy): number {
  return policy.demoMode ? policy.dailyBudgetMicroUsd * 5 : policy.dailyBudgetMicroUsd;
}

async function reserveBudget(policy: ChatPolicy, reserveMicroUsd: number): Promise<Date | null> {
  return prisma.$transaction(async (tx) => {
    // pg_advisory_xact_lock returns PostgreSQL's void type. Execute it as a
    // command so Prisma does not try to deserialize a result column.
    await tx.$executeRaw`
      DO $$
      BEGIN
        PERFORM pg_advisory_xact_lock(781245901);
      END
      $$;
    `;
    const day = todayUtc();
    const [today, month] = await Promise.all([
      tx.aiUsage.findUnique({ where: { day }, select: { estCostMicroUsd: true } }),
      tx.aiUsage.aggregate({ where: { day: { gte: monthUtc() } }, _sum: { estCostMicroUsd: true } }),
    ]);
    const dailyLimit = limitFor(policy);
    const monthlyLimit = policy.demoMode ? policy.monthlyBudgetMicroUsd * 2 : policy.monthlyBudgetMicroUsd;
    if (Number(today?.estCostMicroUsd ?? 0n) + reserveMicroUsd > dailyLimit
      || Number(month._sum.estCostMicroUsd ?? 0n) + reserveMicroUsd > monthlyLimit) return null;
    await tx.aiUsage.upsert({
      where: { day },
      create: { day, tokens: 0n, estCostMicroUsd: BigInt(reserveMicroUsd) },
      update: { estCostMicroUsd: { increment: BigInt(reserveMicroUsd) } },
    });
    return day;
  });
}

async function settleBudget(day: Date, inputTokens: number, outputTokens: number, reservedMicroUsd: number, actualMicroUsd: number) {
  await prisma.aiUsage.update({
    where: { day },
    data: {
      tokens: { increment: BigInt(inputTokens + outputTokens) },
      estCostMicroUsd: { increment: BigInt(actualMicroUsd - reservedMicroUsd) },
    },
  });
}

function buildContext(policy: ChatPolicy, input: { orderVerification?: ChatOrderVerification; contactDetails?: ChatContactDetails }): string {
  let context = systemPrompt;
  if (policy.demoMode) context += "\nChế độ demo đang bật.";
  if (input.orderVerification) context += `\nKhách đã gửi xác minh tra đơn cho mã ${input.orderVerification.code}. Chỉ dùng xác minh này nếu khách đang hỏi đúng đơn đó.`;
  if (input.contactDetails) context += "\nKhách đã nhập thông tin liên hệ riêng trong form; chỉ tạo yêu cầu liên hệ khi khách yêu cầu.";
  return context;
}

function maxBudgetFromMessage(message: string): number | undefined {
  const match = message.match(/(?:dưới|tối đa|không quá|ngân sách(?: là)?|budget(?: of)?)[^0-9]{0,20}([\d.]+(?:,\d+)?)\s*(triệu|tr|k|nghìn|ngàn|đ|vnd)?/i);
  if (!match?.[1]) return undefined;
  const amount = Number(match[1].replaceAll(".", "").replace(",", "."));
  if (!Number.isFinite(amount)) return undefined;
  const unit = match[2]?.toLowerCase();
  const multiplier = unit === "triệu" || unit === "tr" ? 1_000_000 : unit === "k" || unit === "nghìn" || unit === "ngàn" ? 1_000 : unit ? 1 : amount < 1000 ? 1 : 1;
  const value = Math.floor(amount * multiplier);
  return value > 0 && value <= 1_000_000_000 ? value : undefined;
}

async function limitedAnswer(context: ChatToolContext, message: string): Promise<string> {
  if (/(?:đơn hàng|mã đơn|tra cứu đơn|trạng thái đơn|order status|order tracking)/i.test(message)) {
    const codeFromMessage = message.match(/\b[A-Z0-9][A-Z0-9-]{7,39}\b/i)?.[0];
    const orderCode = context.orderVerification?.code ?? (context.customerId ? codeFromMessage : undefined);
    if (!orderCode) return "Để tra cứu đơn hàng, hãy đăng nhập hoặc nhập mã đơn cùng bốn số cuối điện thoại trong biểu mẫu xác minh.";
    try {
      const result = await executeChatTool("get_order_status", { orderCode }, context) as { order?: { code: string; orderStatus: string; paymentStatus: string } };
      if (!result.order) return "Mình chưa tìm thấy đơn phù hợp với thông tin xác minh. Bạn kiểm tra lại mã đơn hoặc nhờ nhân viên hỗ trợ nhé.";
      const orderStatus: Record<string, string> = { PENDING: "chờ xác nhận", CONFIRMED: "đã xác nhận", PACKING: "đang đóng gói", SHIPPED: "đang giao", DELIVERED: "đã giao", CANCELLED: "đã hủy", RETURNED: "đã hoàn trả", COMPLAINT: "đang xử lý khiếu nại" };
      const paymentStatus: Record<string, string> = { UNPAID: "chưa thanh toán", DEPOSIT_PENDING: "đang chờ đặt cọc", DEPOSIT_PAID: "đã đặt cọc", PARTIALLY_PAID: "đã thanh toán một phần", PAID: "đã thanh toán", COD_PENDING: "chờ thu tiền khi nhận hàng", COD_COLLECTED: "đã thu tiền khi nhận hàng", EXPIRED: "đã hết hạn thanh toán" };
      return "Đơn " + result.order.code + " hiện " + (orderStatus[result.order.orderStatus] ?? result.order.orderStatus) + ". Thanh toán: " + (paymentStatus[result.order.paymentStatus] ?? result.order.paymentStatus) + ".";
    } catch {
      return "Mình chưa tra cứu được đơn lúc này. Bạn thử lại hoặc nhờ nhân viên hỗ trợ nhé.";
    }
  }

  if (/(?:chính sách|bảo hành|vận chuyển|giao hàng|phí ship|thanh toán|vietqr|\bcod\b|đổi trả|hoàn tiền|quyền riêng tư|privacy)/i.test(message)) {
    try {
      const result = await executeChatTool("search_policies", { query: message.slice(0, 200) }, context) as { sources?: Array<{ text: string }> };
      const sources = result.sources ?? [];
      if (sources.length) return sources.map(({ text }) => text).join("\n\n");
      return "Mình chưa tìm thấy nội dung chính sách phù hợp trong dữ liệu cửa hàng. Bạn có thể nhờ nhân viên xác nhận giúp nhé.";
    } catch {
      return "Mình chưa tra cứu được chính sách lúc này. Bạn có thể nhờ nhân viên hỗ trợ nhé.";
    }
  }

  if (!/(?:đèn|den|sản phẩm|san pham|mẫu|mau|mua|tìm|tim|gợi ý|goi y|máy|may|nồi|noi|bếp|bep|đồ gia dụng|do gia dung|trang trí|trang tri|so sánh|so sanh|lamp|light)/i.test(message)) return limitedModeText;
  try {
    const maxPrice = maxBudgetFromMessage(message);
    const result = await executeChatTool("search_products", { q: message, limit: 3, ...(maxPrice === undefined ? {} : { maxPrice }) }, context) as { products?: Array<{ name: string; minPriceVnd: number; slug: string }> };
    const products = result.products ?? [];
    if (!products.length) return `${limitedModeText}\nHiện chưa tìm thấy sản phẩm phù hợp trong danh sách đang bán${maxPrice === undefined ? "." : " trong ngân sách bạn nêu."}`;
    const lines = products.map((product) => `- ${product.name} (từ ${new Intl.NumberFormat("vi-VN").format(product.minPriceVnd)} ₫, mã ${product.slug})`);
    return `${limitedModeText}\nMột vài sản phẩm đang bán:\n${lines.join("\n")}`;
  } catch {
    return limitedModeText;
  }
}

function providerHistory(messages: Array<{ role: "USER" | "ASSISTANT" | "TOOL"; content: string }>): ProviderMessage[] {
  return messages.flatMap((message) => message.role === "TOOL" ? [] : [{ role: message.role === "USER" ? "user" as const : "model" as const, parts: [{ text: message.content }] }]);
}

function catalogSlug(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

type CatalogLabel = { name: string; slug: string };
type CatalogFilters = Record<"category" | "space" | "style", CatalogLabel[]>;
type ChatHistory = Parameters<typeof providerHistory>[0];
const categoryAliases = new Map([["trang-tri", "home-decor"], ["do-trang-tri", "home-decor"],
  ["gia-dung", "home-appliances"], ["do-gia-dung", "home-appliances"]]);

function shoppingPreferenceSummary(messages: string[], catalog: CatalogFilters): string {
  const preferences = new Map<string, string>();
  const productPattern = /máy lọc không khí|máy hút bụi|robot hút bụi|máy hút ẩm|máy tạo ẩm|máy sấy quần áo|nồi chiên không dầu|nồi cơm điện|máy xay sinh tố|bếp điện|đèn ốp trần|đèn thả|đèn bàn|đèn ngủ|đèn treo tường|đèn chùm|đèn|quạt|gương|tranh|thảm|gối|rèm|bình hoa|đồ trang trí|đồ gia dụng/g;
  for (const message of messages) {
    const normalized = `-${catalogSlug(message)}-`;
    const product = [...message.matchAll(productPattern)].at(-1)?.[0];
    if (product) preferences.set("Loại sản phẩm", product.toLocaleLowerCase("vi"));

    for (const field of ["category", "space", "style"] as const) {
      const match = catalog[field].find(({ name, slug }) => {
        const label = catalogSlug(name);
        return normalized.includes(`-${slug}-`) || (label.length >= 3 && normalized.includes(`-${label}-`));
      });
      if (match) preferences.set(field, match.name);
    }

    const budget = maxBudgetFromMessage(message);
    if (budget !== undefined) preferences.set("Ngân sách tối đa", `${budget} VND`);
    if (/(?:không|bỏ|khỏi)\s+(?:giới hạn|quan tâm|cần)\s+(?:về\s+)?(?:ngân sách|giá)/i.test(message)) {
      preferences.delete("Ngân sách tối đa");
    }

    const area = message.match(/\b\d+(?:[.,]\d+)?\s*(?:m²|m2|mét vuông)\b/i)?.[0];
    if (area) preferences.set("Diện tích", area);
    const height = message.match(/(?:chiều cao trần|trần cao|cao trần|chiều cao)\s*(?:là|khoảng)?\s*\d+(?:[.,]\d+)?\s*(?:mét|m)\b/i)?.[0];
    if (height) preferences.set("Chiều cao trần", height);
  }
  return [...preferences].map(([key, value]) => `${key}: ${value}`).join("; ");
}

async function bestSellerAnswer(message: string, history: ChatHistory) {
  const query = catalogSlug(message);
  const bestseller = /(?:^|-)(?:ban-chay|best-?sellers?)(?:-|$)/;
  const classicLamp = /(?:^|-)den-co-dien(?:-|$)/;
  const styles = [
    { slug: "indochine", label: "Indochine" },
    { slug: "bac-au", label: "Bắc Âu" },
  ];
  const bothChoices = /^(?:ca-(?:2|hai)(?:-phong-cach)?|(?:2|hai)-phong-cach|tat-ca(?:-ca-hai)?|both)$/;
  const previousMessages = history.slice(0, -1);
  // A customer can repeat the same choice after the old limited-mode reply.
  while (previousMessages.at(-1)?.content.startsWith(limitedModeText)
    && bothChoices.test(catalogSlug(previousMessages.at(-2)?.content ?? ""))) previousMessages.splice(-2);
  const previousRequest = previousMessages.filter(({ role }) => role === "USER").at(-1);
  const previousReply = previousMessages.at(-1);
  const previousTopic = catalogSlug(previousRequest?.content ?? "");
  const offeredStyles = catalogSlug(previousReply?.content ?? "");
  const selectedStyles = styles.filter(({ slug }) => query === slug);
  const bothStyles = bothChoices.test(query);
  const choseOfferedStyles = classicLamp.test(previousTopic) && previousReply?.role === "ASSISTANT"
    && styles.every(({ slug }) => offeredStyles.includes(slug)) && (bothStyles || selectedStyles.length > 0);
  const askedForClassicLamps = classicLamp.test(query) && (bestseller.test(query) || bestseller.test(previousTopic));
  const generalBestsellers = /^(?:(?:shop|cua-hang)(?:-minh)?-)?(?:co-(?:mon|san-pham|mat-hang)-(?:nao-)?)?ban-chay(?:-nhat)?(?:-khong)?$/
    .test(query.replace(/-(?:a|vay)$/, ""));
  if (!choseOfferedStyles && !askedForClassicLamps && !generalBestsellers) return null;

  const makeAnswer = (answer: string, toolCalls: unknown[] = []) => ({
    answer, toolCalls, limitedMode: false, tokensIn: 0, tokensOut: 0,
  });
  if (askedForClassicLamps) return makeAnswer("Bạn muốn xem đèn Indochine, đèn Bắc Âu hay cả hai?");

  const selected = choseOfferedStyles ? (bothStyles ? styles : selectedStyles) : [];
  if (selected.length === 2) {
    const groups = await Promise.all(selected.map(async ({ slug, label }) => ({
      label, ...await findBestSellingProducts([slug]),
    })));
    const lines = groups.map(({ label, products, rankedBySales }) => {
      if (!products.length) return `${label} hiện chưa có đèn còn hàng.`;
      if (!rankedBySales) return `${label} chưa có đơn đèn đã giao. Các mẫu còn hàng để tham khảo gồm ${products.slice(0, 2).map(({ name }) => name).join(", ")}.`;
      return `Đèn ${label} có số lượng bán cao nhất trong các đơn đã giao gồm ${products.slice(0, 2).map(({ name }) => name).join(", ")}.`;
    });
    const products = [...new Map(groups.flatMap((group) => group.products.slice(0, 2)).map((product) => [product.id, product])).values()];
    return makeAnswer(lines.join("\n\n"), products.length
      ? [{ name: "best_selling_products", args: { styles: selected.map(({ slug }) => slug) }, result: { products } }]
      : []);
  }
  const result = await findBestSellingProducts(selected.length ? selected.map(({ slug }) => slug) : undefined);
  const scope = selected.length ? `đèn ${selected.map(({ label }) => label).join(" và ")}` : "sản phẩm của shop";
  if (!result.products.length) return makeAnswer(`Shop chưa có ${scope} nào còn hàng.`);
  const answer = result.rankedBySales
    ? `Đây là các ${scope} còn hàng, xếp theo số lượng trong các đơn đã giao.`
    : `Shop chưa ghi nhận đơn đã giao cho các ${scope} còn hàng. Bạn có thể xem các mẫu dưới đây.`;
  return makeAnswer(answer, [{ name: "best_selling_products", args: { styles: selected.map(({ slug }) => slug) }, result }]);
}

function searchFilters(args: Record<string, unknown>, catalog: CatalogFilters) {
  const filters = { ...args };
  const unknownFilters: string[] = [];
  for (const field of ["category", "space", "style"] as const) {
    const value = filters[field];
    if (typeof value !== "string" || !value.trim()) continue;
    const slug = catalogSlug(value);
    const alias = field === "category" ? categoryAliases.get(slug) : undefined;
    const label = catalog[field].find((entry) => entry.slug === slug || catalogSlug(entry.name) === slug)
      ?? catalog[field].find((entry) => entry.slug === alias);
    if (label) {
      filters[field] = label.slug;
    } else if (field === "style") {
      delete filters[field];
      unknownFilters.push(value);
    }
  }
  return { filters, unknownFilters };
}

async function executeCalls(calls: ProviderToolCall[], context: ChatToolContext, catalog: CatalogFilters) {
  const callLog: Array<{ name: string; args: unknown; result: unknown }> = [];
  const responses: Array<Record<string, unknown>> = [];
  for (const call of calls) {
    try {
      const { filters, unknownFilters } = call.name === "search_products" && call.args && typeof call.args === "object" && !Array.isArray(call.args)
        ? searchFilters(call.args as Record<string, unknown>, catalog)
        : { filters: call.args, unknownFilters: [] };
      const result = await executeChatTool(call.name, filters, context);
      callLog.push({ name: call.name, args: filters, result });
      const note = unknownFilters.length ? "Catalog chưa có các nhãn phong cách này. Kết quả giữ các bộ lọc còn lại. Chỉ nêu đặc điểm phong cách được xác minh từ sản phẩm." : undefined;
      responses.push({ functionResponse: { name: call.name, response: { result, ...(note ? { note } : {}) } } });
    } catch (error) {
      const fields = error instanceof z.ZodError ? error.issues.map(({ path }) => path.join(".")).filter(Boolean) : [];
      const message = error instanceof z.ZodError
        ? `Tham số tool không hợp lệ${fields.length ? ` (${fields.join(", ")})` : ""}. Hãy sửa bộ lọc trước khi thử lại.`
        : "Không thể hoàn thành thao tác tra cứu.";
      const result = { error: message };
      callLog.push({ name: call.name, args: call.args, result });
      responses.push({ functionResponse: { name: call.name, response: result } });
    }
  }
  return { callLog, responses };
}

export async function generateChatAnswer(input: {
  message: string;
  history: Array<{ role: "USER" | "ASSISTANT" | "TOOL"; content: string }>;
  olderMessages?: string[];
  context: ChatToolContext;
  policy: ChatPolicy;
}): Promise<{ answer: string; limitedMode: boolean; tokensIn: number; tokensOut: number; toolCalls: unknown[] }> {
  const bestSellers = await bestSellerAnswer(input.message, input.history);
  if (bestSellers) return bestSellers;

  const providers = {
    mock: null,
    gemini: env.GEMINI_API_KEY ? geminiProvider : null,
    openai: env.OPENAI_API_KEY ? openAIProvider : null,
    groq: env.GROQ_API_KEY ? groqProvider : null,
  };
  const provider = providers[env.AI_PROVIDER];
  if (!provider) {
    return { answer: await limitedAnswer(input.context, input.message), limitedMode: true, tokensIn: 0, tokensOut: 0, toolCalls: [] };
  }

  const contents = providerHistory(input.history);
  const toolCalls: unknown[] = [];
  let totalInput = 0;
  let totalOutput = 0;
  const labelSelect = { select: { name: true, slug: true }, orderBy: { sortOrder: "asc" as const } };
  const [roomTypes, category, space, style] = await Promise.all([
    prisma.lightingRule.findMany({ select: { roomType: true }, orderBy: { roomType: "asc" } }),
    prisma.category.findMany({ ...labelSelect, where: { isActive: true } }),
    prisma.space.findMany(labelSelect),
    prisma.style.findMany(labelSelect),
  ]);
  const catalog = { category, space, style };
  const catalogContext = Object.entries(catalog).map(([field, labels]) =>
    `${field}: ${labels.map(({ name, slug }) => `${slug} (${name})`).join(", ") || "chưa có nhãn"}`).join("\n");
  const rememberedPreferences = shoppingPreferenceSummary(input.olderMessages ?? [], catalog);
  const preferenceContext = rememberedPreferences
    ? `\nTiêu chí mua sắm đã ghi nhận từ các tin cũ trong cùng phiên: ${rememberedPreferences}. Giữ các tiêu chí này khi khách hỏi tiếp, trừ khi khách thay đổi hoặc bỏ chúng.`
    : "";
  const system = `${buildContext(input.policy, input.context)}\nDanh mục catalog của cửa hàng (mã và tên):\n${catalogContext}\nCác roomType hợp lệ để gọi calculate_lighting: ${(roomTypes ?? []).map(({ roomType }) => roomType).join(", ") || "chưa có cấu hình"}.${preferenceContext}`;
  let toolCallCount = 0;
  for (let turn = 0; turn < 5; turn += 1) {
    const estimatedInput = Math.ceil((system.length + contents.reduce((size, item) => size + JSON.stringify(item).length, 0)) / 3.5);
    const reserve = estimateCost(estimatedInput * 2, 700, input.policy);
    const reservedDay = await reserveBudget(input.policy, reserve);
    if (!reservedDay) {
      return { answer: await limitedAnswer(input.context, input.message), limitedMode: true, tokensIn: totalInput, tokensOut: totalOutput, toolCalls };
    }
    let reservationSettled = false;
    try {
      const result = await provider.chat({ system, contents });
      totalInput += result.inputTokens;
      totalOutput += result.outputTokens;
      reservationSettled = true;
      await settleBudget(reservedDay, result.inputTokens, result.outputTokens, reserve, estimateCost(result.inputTokens, result.outputTokens, input.policy));
      if (result.blocked) return { answer: "Tôi chưa thể xử lý nội dung này. Bạn có thể hỏi về sản phẩm, ánh sáng, đơn hàng hoặc chính sách của cửa hàng.", limitedMode: false, tokensIn: totalInput, tokensOut: totalOutput, toolCalls };
      if (result.calls.length === 0) {
        if (result.text) return { answer: result.text, limitedMode: false, tokensIn: totalInput, tokensOut: totalOutput, toolCalls };
        return { answer: "Tôi chưa có câu trả lời phù hợp. Bạn có thể diễn đạt cụ thể hơn hoặc liên hệ nhân viên.", limitedMode: false, tokensIn: totalInput, tokensOut: totalOutput, toolCalls };
      }
      const remainingCalls = 4 - toolCallCount;
      const acceptedCalls = result.calls.slice(0, remainingCalls);
      if (acceptedCalls.length === 0) return { answer: await limitedAnswer(input.context, input.message), limitedMode: true, tokensIn: totalInput, tokensOut: totalOutput, toolCalls };
      toolCallCount += acceptedCalls.length;
      contents.push({ role: "model", parts: acceptedCalls.map((call) => ({ functionCall: call })) });
      const executed = await executeCalls(acceptedCalls, input.context, catalog);
      toolCalls.push(...executed.callLog);
      contents.push({ role: "user", parts: executed.responses });
    } catch (error) {
      if (!reservationSettled) await settleBudget(reservedDay, 0, 0, reserve, 0);
      const status = typeof error === "object" && error !== null && "status" in error ? (error as { status: number }).status : undefined;
      if (status === 429 || status === 503 || error instanceof Error) {
        return { answer: await limitedAnswer(input.context, input.message), limitedMode: true, tokensIn: totalInput, tokensOut: totalOutput, toolCalls };
      }
      throw error;
    }
  }
  return { answer: await limitedAnswer(input.context, input.message), limitedMode: true, tokensIn: totalInput, tokensOut: totalOutput, toolCalls };
}

export async function saveChatMessages(input: {
  sessionId: string;
  userMessage: string;
  answer: string;
  toolCalls: unknown[];
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
}) {
  const safeCalls = redactPersonalData(JSON.stringify(input.toolCalls));
  return prisma.$transaction(async (tx) => {
    await tx.chatMessage.create({ data: { sessionId: input.sessionId, role: "USER", content: redactPersonalData(input.userMessage) } });
    return tx.chatMessage.create({
      data: {
        sessionId: input.sessionId,
        role: "ASSISTANT",
        content: redactPersonalData(input.answer),
        toolCalls: safeCalls === "[]" ? Prisma.JsonNull : JSON.parse(safeCalls) as Prisma.InputJsonValue,
        tokensIn: input.tokensIn,
        tokensOut: input.tokensOut,
        latencyMs: input.latencyMs,
      },
      select: { id: true },
    });
  });
}
