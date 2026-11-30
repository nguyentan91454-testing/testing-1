import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../config/env.js", () => ({ env: {
  OPENAI_API_KEY: "test-key",
  OPENAI_MODEL: "gpt-4o-mini",
  GROQ_API_KEY: "test-groq-key",
  GROQ_MODEL: "openai/gpt-oss-120b",
  GROQ_FALLBACK_MODELS: ["openai/gpt-oss-20b"],
} }));
const { requestGroq, requestOpenAI } = await import("./chatbot.openai.provider.js");

afterEach(() => vi.unstubAllGlobals());

describe("OpenAI provider adapter", () => {
  it("sends the configured model and parses text and usage", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: "Xin chào!" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 5 },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestOpenAI({ system: "system", contents: [{ role: "user", parts: [{ text: "chào" }] }] });
    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as {
      model: string;
      messages: Array<{ role: string; content?: string }>;
      tools: Array<{ type: string; function: { name: string; parameters: unknown } }>;
    };

    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    expect(request.headers).toMatchObject({ authorization: "Bearer test-key" });
    expect(body.model).toBe("gpt-4o-mini");
    expect(body.messages).toEqual([{ role: "system", content: "system" }, { role: "user", content: "chào" }]);
    expect(body.tools).toHaveLength(7);
    expect(body.tools[0]?.type).toBe("function");
    expect(result).toMatchObject({ text: "Xin chào!", calls: [], inputTokens: 12, outputTokens: 5, blocked: false });
  });

  it("maps assistant tool calls and tool results into OpenAI history", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: null, tool_calls: [{ id: "call_next", type: "function", function: { name: "get_product_details", arguments: "{\"slug\":\"lamp-1\"}" } }] }, finish_reason: "tool_calls" }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestOpenAI({ system: "system", contents: [
      { role: "user", parts: [{ text: "Tìm đèn" }] },
      { role: "model", parts: [{ functionCall: { name: "search_products", args: { q: "đèn" } } }] },
      { role: "user", parts: [{ functionResponse: { name: "search_products", response: { result: { products: [] } } } }] },
    ] });
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body)) as { messages: Array<Record<string, unknown>> };

    expect(body.messages[2]).toMatchObject({
      role: "assistant",
      content: null,
      tool_calls: [{ id: "call_1", type: "function", function: { name: "search_products", arguments: "{\"q\":\"đèn\"}" } }],
    });
    expect(body.messages[3]).toMatchObject({ role: "tool", tool_call_id: "call_1" });
    expect(result.calls).toEqual([{ name: "get_product_details", args: { slug: "lamp-1" } }]);
  });

  it("surfaces rate limits and rejects malformed responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 429 })));
    await expect(requestOpenAI({ system: "system", contents: [] })).rejects.toMatchObject({ status: 429 });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 42 } }] }), { status: 200 })));
    await expect(requestOpenAI({ system: "system", contents: [] })).rejects.toThrow("OpenAI returned an invalid response");
  });

  it("rejects malformed function arguments", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { tool_calls: [{ function: { name: "search_products", arguments: "{" } }] } }],
    }), { status: 200 })));

    await expect(requestOpenAI({ system: "system", contents: [] })).rejects.toThrow("OpenAI returned invalid function arguments");
  });
});

describe("Groq provider adapter", () => {
  it("looks up a store product and sends the tool result with Groq's call ID", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ choices: [{
        message: { tool_calls: [{ id: "call_groq1", function: { name: "search_products", arguments: '{"q":"đèn","maxPrice":500000}' } }] },
        finish_reason: "tool_calls",
      }] }))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: "Đèn Bàn Gỗ có giá 450.000 đồng." } }],
        usage: { prompt_tokens: 65, completion_tokens: 12 },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const user = { role: "user" as const, parts: [{ text: "Tìm đèn dưới 500.000 ₫" }] };
    const first = await requestGroq({ system: "Tư vấn mua sắm", contents: [user] });
    expect(first.calls).toEqual([{ id: "call_groq1", name: "search_products", args: { q: "đèn", maxPrice: 500000 } }]);
    const products = [{ name: "Đèn Bàn Gỗ", minPriceVnd: 450000 }];
    const final = await requestGroq({ system: "Tư vấn mua sắm", contents: [
      user,
      { role: "model", parts: [{ functionCall: first.calls[0] }] },
      { role: "user", parts: [{ functionResponse: { name: "search_products", response: { products } } }] },
    ] });

    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const followup = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    const body = JSON.parse(String(request.body));
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(request.headers).toMatchObject({ authorization: "Bearer test-groq-key" });
    expect(body.model).toBe("openai/gpt-oss-120b");
    expect(body.tools).toContainEqual({
      type: "function",
      function: { name: "search_products", description: expect.any(String), parameters: expect.objectContaining({ type: "object" }) },
    });
    expect(followup.messages[2].tool_calls[0].id).toBe("call_groq1");
    expect(followup.messages[3]).toEqual({
      role: "tool", name: "search_products", tool_call_id: "call_groq1", content: JSON.stringify({ products }),
    });
    expect(final).toMatchObject({ text: "Đèn Bàn Gỗ có giá 450.000 đồng.", inputTokens: 65, outputTokens: 12 });
  });

  it("tries the fallback model after a rate limit and stops on an invalid key", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "Xin chào" } }] }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const input = { system: "Tư vấn mua sắm", contents: [] };
    await expect(requestGroq(input)).resolves.toMatchObject({ text: "Xin chào" });
    const fallback = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(fallback.model).toBe("openai/gpt-oss-20b");
    await expect(requestGroq(input)).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
