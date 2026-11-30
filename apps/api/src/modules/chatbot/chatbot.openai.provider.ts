import { env } from "../../config/env.js";
import { z } from "zod";
import { chatToolDeclarations } from "./chat.tools.js";
import type { AIProvider, ProviderMessage, ProviderResult, ProviderToolCall } from "./chatbot.provider.js";

type OpenAIMessage =
  | { role: "system"; content: string }
  | { role: "user" | "assistant"; content: string | null; tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> }
  | { role: "tool"; tool_call_id: string; content: string; name?: string };

type ChatInput = Parameters<AIProvider["chat"]>[0];
type CompletionConfig = {
  provider: "OpenAI" | "Groq";
  endpoint: string;
  apiKey: string;
  model: string;
};
const responseSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    message: z.object({
      content: z.string().nullable().optional(),
      tool_calls: z.array(z.object({
        id: z.string().optional(),
        type: z.string().optional(),
        function: z.object({ name: z.string().optional(), arguments: z.string().optional() }).optional(),
      })).optional(),
    }).optional(),
  })).optional(),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative().optional(),
    completion_tokens: z.number().int().nonnegative().optional(),
  }).optional(),
}).passthrough();

function openAISchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(openAISchema);
  if (!value || typeof value !== "object") {
    if (value === "OBJECT") return "object";
    if (value === "STRING") return "string";
    if (value === "NUMBER") return "number";
    if (value === "INTEGER") return "integer";
    if (value === "BOOLEAN") return "boolean";
    if (value === "ARRAY") return "array";
    return value;
  }

  const entries = Object.entries(value as Record<string, unknown>);
  return Object.fromEntries(entries.map(([key, entry]) => [key, key === "type" && typeof entry === "string" ? openAISchema(entry) : openAISchema(entry)]));
}

function providerMessages(system: string, contents: ProviderMessage[], includeToolName: boolean): OpenAIMessage[] {
  const messages: OpenAIMessage[] = [{ role: "system", content: system }];
  const toolIds = new Map<string, string[]>();
  let callNumber = 0;

  for (const item of contents) {
    const textParts = item.parts.flatMap((part) => typeof part.text === "string" ? [part.text] : []);
    if (item.role === "model") {
      const calls = item.parts.flatMap((part) => {
        const call = part.functionCall;
        if (!call || typeof call !== "object") return [];
        const functionCall = call as { name?: unknown; args?: unknown; id?: unknown };
        if (typeof functionCall.name !== "string") return [];
        callNumber += 1;
        const id = typeof functionCall.id === "string" && functionCall.id ? functionCall.id : "call_" + callNumber;
        const queue = toolIds.get(functionCall.name) ?? [];
        queue.push(id);
        toolIds.set(functionCall.name, queue);
        return [{
          id,
          type: "function" as const,
          function: { name: functionCall.name, arguments: JSON.stringify(functionCall.args ?? {}) },
        }];
      });
      if (textParts.length || calls.length) {
        messages.push({ role: "assistant", content: textParts.join("\n") || null, ...(calls.length ? { tool_calls: calls } : {}) });
      }
      continue;
    }

    if (textParts.length) messages.push({ role: "user", content: textParts.join("\n") });
    for (const part of item.parts) {
      const response = part.functionResponse;
      if (!response || typeof response !== "object") continue;
      const functionResponse = response as { name?: unknown; response?: unknown };
      if (typeof functionResponse.name !== "string") continue;
      const queue = toolIds.get(functionResponse.name) ?? [];
      const toolCallId = queue.shift();
      if (!toolCallId) continue;
      toolIds.set(functionResponse.name, queue);
      messages.push({
        role: "tool",
        tool_call_id: toolCallId,
        content: JSON.stringify(functionResponse.response ?? {}),
        ...(includeToolName ? { name: functionResponse.name } : {}),
      });
    }
  }

  return messages;
}

const tools = chatToolDeclarations.map((declaration) => ({
  type: "function" as const,
  function: {
    name: declaration.name,
    description: declaration.description,
    parameters: openAISchema(declaration.parameters),
  },
}));
const openAITools = tools.map((tool) => ({ ...tool, function: { ...tool.function, strict: false } }));

async function requestCompletion(input: ChatInput, config: CompletionConfig): Promise<ProviderResult> {
  const { provider, endpoint, apiKey, model } = config;
  if (!apiKey) throw new Error(provider + " provider is not configured");

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + apiKey,
    },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      model,
      messages: providerMessages(input.system, input.contents, provider === "Groq"),
      tools: provider === "OpenAI" ? openAITools : tools,
      tool_choice: "auto",
      parallel_tool_calls: false,
      max_completion_tokens: 700,
      temperature: 0.3,
    }),
  });

  if (!response.ok) throw Object.assign(new Error(provider + " request failed with status " + response.status), { status: response.status });
  const parsed = responseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error(provider + " returned an invalid response");
  const payload = parsed.data;
  const choice = payload.choices?.[0];
  if (!choice?.message) throw new Error(provider + " returned an invalid response");

  const calls: ProviderToolCall[] = [];
  for (const toolCall of choice.message.tool_calls ?? []) {
    const name = toolCall.function?.name;
    if (!name) continue;
    let args: unknown;
    try {
      args = JSON.parse(toolCall.function?.arguments ?? "{}");
    } catch {
      throw new Error(provider + " returned invalid function arguments");
    }
    calls.push({ name, args, ...(provider === "Groq" && toolCall.id ? { id: toolCall.id } : {}) });
  }

  return {
    text: choice.message.content?.trim() ?? "",
    calls,
    inputTokens: payload.usage?.prompt_tokens ?? 0,
    outputTokens: payload.usage?.completion_tokens ?? 0,
    blocked: choice.finish_reason === "content_filter",
  };
}

export function requestOpenAI(input: ChatInput): Promise<ProviderResult> {
  return requestCompletion(input, {
    provider: "OpenAI",
    endpoint: "https://api.openai.com/v1/chat/completions",
    apiKey: env.OPENAI_API_KEY,
    model: env.OPENAI_MODEL,
  });
}

export async function requestGroq(input: ChatInput): Promise<ProviderResult> {
  const models = [...new Set([env.GROQ_MODEL, ...env.GROQ_FALLBACK_MODELS])];
  for (const [index, model] of models.entries()) {
    try {
      return await requestCompletion(input, {
        provider: "Groq",
        endpoint: "https://api.groq.com/openai/v1/chat/completions",
        apiKey: env.GROQ_API_KEY,
        model,
      });
    } catch (error) {
      const status = error instanceof Error && "status" in error ? error.status : undefined;
      const canFallback = typeof status === "number" && (status === 404 || status === 429 || status >= 500);
      if (!canFallback || index === models.length - 1) throw error;
    }
  }
  throw new Error("Groq model is not configured");
}

export const openAIProvider: AIProvider = { chat: requestOpenAI };
export const groqProvider: AIProvider = { chat: requestGroq };

