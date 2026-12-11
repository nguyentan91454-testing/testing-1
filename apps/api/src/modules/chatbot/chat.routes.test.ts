import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import type { AddressInfo } from "node:net";
import { errorHandler } from "../../http/errors.js";

const { prismaMock, aiEnv } = vi.hoisted(() => ({
  aiEnv: {
    AI_PROVIDER: "mock",
    GROQ_API_KEY: "",
    OPENAI_API_KEY: "",
    GROQ_MODEL: "openai/gpt-oss-120b",
    GROQ_FALLBACK_MODELS: [],
  },
  prismaMock: {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
    chatSession: { findUnique: vi.fn(), create: vi.fn() },
    chatMessage: { count: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    setting: { findUnique: vi.fn() },
    aiUsage: { findUnique: vi.fn(), aggregate: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    lightingRule: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    space: { findMany: vi.fn() },
    style: { findMany: vi.fn() },
    product: { findMany: vi.fn() },
    contactRequest: { create: vi.fn() },
  },
}));
vi.mock("../../config/env.js", async (importOriginal) => {
  const config = await importOriginal<typeof import("../../config/env.js")>();
  return { ...config, env: {
    ...config.env,
    get AI_PROVIDER() { return aiEnv.AI_PROVIDER; },
    get GROQ_API_KEY() { return aiEnv.GROQ_API_KEY; },
    get OPENAI_API_KEY() { return aiEnv.OPENAI_API_KEY; },
    GROQ_MODEL: aiEnv.GROQ_MODEL,
    GROQ_FALLBACK_MODELS: aiEnv.GROQ_FALLBACK_MODELS,
  } };
});
vi.mock("../../lib/prisma.js", () => ({ prisma: prismaMock }));
vi.mock("../../http/customer-auth.js", () => ({ optionalCustomer: (_request: unknown, _response: unknown, next: () => void) => next() }));
const { chatRouter } = await import("./chat.routes.js");

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/chat", chatRouter);
app.use(errorHandler);

let server: ReturnType<typeof app.listen>;
let baseUrl: string;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

beforeEach(() => {
  prismaMock.$transaction.mockReset();
  prismaMock.$queryRaw.mockReset();
  prismaMock.$queryRaw.mockResolvedValue([{ id: "product-id", score: 5 }]);
  prismaMock.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock));
  prismaMock.chatSession.findUnique.mockReset();
  prismaMock.chatSession.create.mockReset();
  prismaMock.chatMessage.count.mockReset();
  prismaMock.chatMessage.findMany.mockReset();
  prismaMock.chatMessage.create.mockReset();
  prismaMock.setting.findUnique.mockReset();
  prismaMock.aiUsage.findUnique.mockReset();
  prismaMock.aiUsage.aggregate.mockReset();
  prismaMock.aiUsage.aggregate.mockResolvedValue({ _sum: { estCostMicroUsd: null } });
  prismaMock.lightingRule.findMany.mockResolvedValue([]);
  prismaMock.category.findMany.mockResolvedValue([{ slug: "home-decor", name: "Home Decor" }]);
  prismaMock.space.findMany.mockResolvedValue([{ slug: "phong-khach", name: "Phòng khách" }]);
  prismaMock.style.findMany.mockResolvedValue([{ slug: "hien-dai", name: "Hiện đại" }]);
  prismaMock.product.findMany.mockReset();
  prismaMock.contactRequest.create.mockReset();
  prismaMock.chatSession.findUnique.mockResolvedValue(null);
  prismaMock.chatSession.create.mockImplementation(({ data }: { data: { sessionId: string; userId: null } }) => Promise.resolve({ id: "session-db-id", ...data }));
  prismaMock.chatMessage.count.mockResolvedValue(0);
  prismaMock.chatMessage.findMany.mockResolvedValue([]);
  prismaMock.chatMessage.create.mockResolvedValue({ id: "assistant-message-id" });
  prismaMock.setting.findUnique.mockResolvedValue(null);
  prismaMock.product.findMany.mockResolvedValue([{
    id: "product-id", slug: "den-op-tran", name: "Đèn ốp trần", description: "Đèn mẫu", minPriceVnd: 1000000,
    categories: [], spaces: [], styles: [], images: [], attributes: [],
    variants: [{ id: "variant-id", sku: "OT-1", priceVnd: 1000000, stockQty: 2, attributes: [] }],
  }]);
  prismaMock.contactRequest.create.mockResolvedValue({ id: "contact-request-id", status: "NEW" });
});

afterEach(() => {
  aiEnv.AI_PROVIDER = "mock";
  aiEnv.GROQ_API_KEY = "";
  aiEnv.OPENAI_API_KEY = "";
  vi.unstubAllGlobals();
});

describe("audio transcription endpoint", () => {
  it("requests Vietnamese transcription with shopping context", async () => {
    aiEnv.OPENAI_API_KEY = "test-openai-key";
    const realFetch = globalThis.fetch;
    const providerFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: "Đèn phòng khách" }), { status: 200 }));
    vi.stubGlobal("fetch", providerFetch);
    const audio = new FormData();
    audio.append("audio", new Blob(["test audio"], { type: "audio/webm" }), "recording.webm");

    const response = await realFetch(`${baseUrl}/chat/transcribe`, { method: "POST", body: audio });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { text: "Đèn phòng khách" } });
    const [url, request] = providerFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    const form = request.body as FormData;
    expect(form.get("language")).toBe("vi");
    expect(form.get("prompt")).toContain("Tiếng Việt có dấu");
    expect(form.get("file")).toBeInstanceOf(Blob);
  });
});

describe("chat message endpoint", () => {
  it("continues the bestseller conversation for both lamp styles without calling Groq", async () => {
    aiEnv.AI_PROVIDER = "groq";
    aiEnv.GROQ_API_KEY = "test-groq-key";
    const realFetch = globalThis.fetch;
    const providerFetch = vi.fn().mockRejectedValue(new Error("Unexpected provider request"));
    vi.stubGlobal("fetch", providerFetch);
    const post = (message: string) => realFetch(`${baseUrl}/chat/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message }),
    });
    const askBestSellers = "shop mình có món nào bán chạy không ?";
    prismaMock.$queryRaw.mockResolvedValueOnce([{ productId: "product-id", quantity: 3 }]);
    const initial = await post(askBestSellers);
    await expect(initial.json()).resolves.toMatchObject({
      data: { limitedMode: false, answer: expect.stringContaining("đơn đã giao"), products: [{ slug: "den-op-tran" }] },
    });
    prismaMock.chatMessage.findMany.mockResolvedValue([{ role: "USER", content: askBestSellers }]);
    const chooseLamps = await post("đèn cổ điển");
    const clarification = "Bạn muốn xem đèn Indochine, đèn Bắc Âu hay cả hai?";
    await expect(chooseLamps.json()).resolves.toMatchObject({ data: { limitedMode: false, answer: clarification } });

    prismaMock.chatMessage.findMany.mockResolvedValue([
      { role: "USER", content: "đèn cổ điển" },
      { role: "ASSISTANT", content: clarification },
    ]);
    prismaMock.$queryRaw.mockResolvedValue([]);
    const baseProduct = (await prismaMock.product.findMany())[0];
    const lamp = (slug: string, name: string) => ({ ...baseProduct, id: slug, slug, name });
    const indochine = lamp("den-indochine", "Đèn gỗ Indochine");
    const scandinavian = lamp("den-bac-au", "Đèn tre Bắc Âu");
    prismaMock.product.findMany.mockImplementation(async ({ where }: {
      where: { styles: { some: { style: { slug: { in: string[] } } } } };
    }) => [where.styles.some.style.slug.in.includes("indochine") ? indochine : scandinavian]);

    const both = await post("cả 2");
    expect(both.status).toBe(200);
    await expect(both.json()).resolves.toMatchObject({
      data: {
        limitedMode: false,
        answer: expect.stringContaining("chưa có đơn đèn đã giao"),
        products: [{ slug: "den-indochine" }, { slug: "den-bac-au" }],
      },
    });
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("uses the living-room request and budget even when Groq asks for an invalid style and too many products", async () => {
    aiEnv.AI_PROVIDER = "groq";
    aiEnv.GROQ_API_KEY = "test-groq-key";
    prismaMock.aiUsage.aggregate.mockResolvedValue({ _sum: { estCostMicroUsd: null } });
    prismaMock.lightingRule.findMany.mockResolvedValue([]);
    const initialMessage = "Gợi ý đồ trang trí phòng khách";
    const clarification = "Bạn thích phong cách nào và có ngân sách bao nhiêu?";
    const followupMessage = "phong cách tối giản , giá dưới 5 triệu";
    const groqFetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: clarification } }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: {
        tool_calls: [{ id: "call_catalog", function: {
          name: "search_products",
          arguments: '{"category":"trang-tri","space":"phong-khach","style":"toi-gian","maxPrice":5000000,"limit":20}',
        } }],
      } }] }))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: "Đèn ốp trần có giá 1.000.000 đồng. Catalog chưa có nhãn tối giản." } }],
        usage: { prompt_tokens: 50, completion_tokens: 12 },
      }));
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, options: RequestInit) =>
      url === "https://api.groq.com/openai/v1/chat/completions" ? groqFetch(url, options) : realFetch(url, options));

    const firstResponse = await realFetch(`${baseUrl}/chat/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: initialMessage }),
    });
    await expect(firstResponse.json()).resolves.toMatchObject({ data: { answer: clarification } });
    const cookie = firstResponse.headers.get("set-cookie")?.split(";")[0] ?? "";
    prismaMock.chatSession.findUnique.mockResolvedValue({ id: "session-db-id", userId: null });
    prismaMock.chatMessage.findMany.mockResolvedValue([
      { role: "USER", content: initialMessage },
      { role: "ASSISTANT", content: clarification },
    ]);
    const response = await realFetch(`${baseUrl}/chat/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ message: followupMessage }),
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { limitedMode: false, answer: expect.stringContaining("1.000.000 đồng"), products: [{ slug: "den-op-tran" }] },
    });
    expect(groqFetch).toHaveBeenCalledTimes(3);
    expect(prismaMock.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
      take: 5,
      where: expect.objectContaining({
        categories: { some: { category: { OR: [{ slug: "home-decor" }, { parent: { slug: "home-decor" } }] } } },
        spaces: { some: { space: { slug: "phong-khach" } } },
        variants: { some: { isAvailable: true, stockQty: { gt: 0 }, priceVnd: { lte: 5000000 } } },
      }),
    }));
    expect(prismaMock.product.findMany.mock.calls[0]?.[0].where).not.toHaveProperty("styles");
    const secondRequest = JSON.parse(String(groqFetch.mock.calls[1]?.[1]?.body));
    expect(secondRequest.messages[0].content).toContain("phong-khach (Phòng khách)");
    expect(secondRequest.messages.slice(1)).toEqual([
      { role: "user", content: initialMessage },
      { role: "assistant", content: clarification },
      { role: "user", content: followupMessage },
    ]);
    const followup = JSON.parse(String(groqFetch.mock.calls[2]?.[1]?.body));
    expect(followup.messages.at(-1)).toMatchObject({
      role: "tool", tool_call_id: "call_catalog", content: expect.stringContaining("den-op-tran"),
    });
    expect(JSON.parse(followup.messages.at(-1).content).note).toContain("chưa có các nhãn phong cách");
  });

  it("remembers older shopping preferences without sending the old message text to Groq", async () => {
    aiEnv.AI_PROVIDER = "groq";
    aiEnv.GROQ_API_KEY = "test-groq-key";
    prismaMock.aiUsage.aggregate.mockResolvedValue({ _sum: { estCostMicroUsd: null } });
    prismaMock.lightingRule.findMany.mockResolvedValue([]);
    prismaMock.chatSession.findUnique.mockResolvedValue({ id: "session-db-id", userId: null });

    const olderRequest = "Gợi ý đèn phòng khách phong cách hiện đại dưới 5 triệu, diện tích 20 m2, trần cao 2,8 m. Cụm cũ không gửi.";
    const recentHistory = Array.from({ length: 9 }, (_, index) => ({
      role: index % 2 === 0 ? "USER" as const : "ASSISTANT" as const,
      content: "Tin gần đây " + (index + 1),
    }));
    prismaMock.chatMessage.findMany.mockResolvedValue([
      { role: "USER" as const, content: olderRequest },
      { role: "ASSISTANT" as const, content: "Mình sẽ tìm theo yêu cầu." },
      ...recentHistory,
    ]);

    const realFetch = globalThis.fetch;
    const groqFetch = vi.fn().mockResolvedValue(Response.json({
      choices: [{ message: { content: "Mình sẽ tiếp tục tìm sản phẩm phù hợp." } }],
      usage: { prompt_tokens: 100, completion_tokens: 12 },
    }));
    vi.stubGlobal("fetch", (url: string, options: RequestInit) =>
      url === "https://api.groq.com/openai/v1/chat/completions" ? groqFetch(url, options) : realFetch(url, options));

    const response = await realFetch(baseUrl + "/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "chat_session=123e4567-e89b-42d3-a456-426614174000" },
      body: JSON.stringify({ message: "Có mẫu nào tương tự không?" }),
    });
    const body = await response.json() as { data: { answer: string; limitedMode: boolean } };

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ answer: "Mình sẽ tiếp tục tìm sản phẩm phù hợp.", limitedMode: false });
    const providerRequest = JSON.parse(String(groqFetch.mock.calls[0]?.[1]?.body)) as {
      messages: Array<{ content: string | null }>;
    };
    expect(providerRequest.messages[0]?.content).toContain("Loại sản phẩm: đèn");
    expect(providerRequest.messages[0]?.content).toContain("space: Phòng khách");
    expect(providerRequest.messages[0]?.content).toContain("style: Hiện đại");
    expect(providerRequest.messages[0]?.content).toContain("Ngân sách tối đa: 5000000 VND");
    expect(providerRequest.messages[0]?.content).toContain("Diện tích: 20 m2");
    expect(providerRequest.messages[0]?.content).toContain("Chiều cao trần: trần cao 2,8 m");
    expect(providerRequest.messages.map(({ content }) => content).join("\n")).not.toContain("Cụm cũ không gửi");
  });

  it("redacts personal data from persisted conversation messages", async () => {
    const response = await fetch(`${baseUrl}/chat/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Tìm đèn ốp trần. Gọi tôi 0912 345 678 hoặc demo@example.com" }),
    });
    const body = await response.json() as { success: boolean; data: { messageId: string; limitedMode: boolean; answer: string } };
    const saved = prismaMock.chatMessage.create.mock.calls.map((call) => call[0]);
    expect(response.status).toBe(200);
    expect(body.data.limitedMode).toBe(true);
    expect(body.data.messageId).toBe("assistant-message-id");
    expect(body.data.answer).toContain("Đèn ốp trần");
    expect(JSON.stringify(saved)).not.toContain("0912 345 678");
    expect(JSON.stringify(saved)).not.toContain("demo@example.com");
  });

  it("searches appliance products in limited mode", async () => {
    prismaMock.product.findMany.mockResolvedValue([{
      id: "air-filter-id", slug: "may-loc-khong-khi", name: "Máy lọc không khí", description: "Máy cho phòng ngủ", minPriceVnd: 1800000,
      categories: [], spaces: [], styles: [], images: [], attributes: [], variants: [],
    }]);
    const response = await fetch(`${baseUrl}/chat/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Tìm máy lọc không khí dưới 2 triệu" }),
    });
    const body = await response.json() as { data: { answer: string; limitedMode: boolean } };
    expect(response.status).toBe(200);
    expect(body.data.limitedMode).toBe(true);
    expect(body.data.answer).toContain("Máy lọc không khí");
    expect(prismaMock.$queryRaw).toHaveBeenCalledOnce();
  });

  it("rejects oversized user messages before creating a chat session", async () => {
    const response = await fetch(`${baseUrl}/chat/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "x".repeat(501) }),
    });
    expect(response.status).toBe(400);
    expect(prismaMock.chatSession.create).not.toHaveBeenCalled();
  });

  it("records a callback request directly without creating a chat session", async () => {
    const response = await fetch(`${baseUrl}/chat/contact-requests`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Nguyễn An", phone: "+84 912 345 678", message: "Tư vấn đèn cho phòng khách" }),
    });
    const body = await response.json() as { data: { id: string; status: string } };
    expect(response.status).toBe(201);
    expect(body.data).toEqual({ id: "contact-request-id", status: "NEW" });
    expect(prismaMock.contactRequest.create).toHaveBeenCalledWith({ data: { name: "Nguyễn An", phone: "0912345678", message: "Tư vấn đèn cho phòng khách" } });
    expect(prismaMock.chatSession.create).not.toHaveBeenCalled();
  });
});
