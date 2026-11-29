import { env } from "../../config/env.js";
import { z } from "zod";
import { chatToolDeclarations } from "./chat.tools.js";
import type { AIProvider, ProviderMessage, ProviderResult, ProviderToolCall } from "./chatbot.provider.js";

type OpenAIMessage =
  | { role: "system"; content: string }
  | { role: "user" | "assistant"; content: string | null; tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> }
  | { role: "tool"; tool_call_id: string; content: string };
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

function providerMessages(system: string, contents: ProviderMessage[]): OpenAIMessage[] {
  const messages: OpenAIMessage[] = [{ role: "system", content: system }];
  const toolIds = new Map<string, string[]>();
  let callNumber = 0;

  for (const item of contents) {
    const textParts = item.parts.flatMap((part) => typeof part.text === "string" ? [part.text] : []);
    if (item.role === "model") {
      const calls = item.parts.flatMap((part) => {
        const call = part.functionCall;
        if (!call || typeof call !== "object") return [];
        const functionCall = call as { name?: unknown; args?: unknown };
        if (typeof functionCall.name !== "string") return [];
        callNumber += 1;
        const id = "call_" + callNumber;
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
      messages.push({ role: "tool", tool_call_id: toolCallId, content: JSON.stringify(functionResponse.response ?? {}) });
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
    strict: false,
  },
}));

export async function requestOpenAI(input: { system: string; contents: ProviderMessage[] }): Promise<ProviderResult> {
  if (!env.OPENAI_API_KEY) throw new Error("OpenAI provider is not configured");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + env.OPENAI_API_KEY,
    },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      model: env.OPENAI_MODEL,
      messages: providerMessages(input.system, input.contents),
      tools,
      tool_choice: "auto",
      parallel_tool_calls: false,
      max_completion_tokens: 700,
      temperature: 0.3,
    }),
  });

  if (!response.ok) throw Object.assign(new Error("OpenAI request failed with status " + response.status), { status: response.status });
  const parsed = responseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("OpenAI returned an invalid response");
  const payload = parsed.data;
  const choice = payload.choices?.[0];
  if (!choice?.message) throw new Error("OpenAI returned an invalid response");

  const calls: ProviderToolCall[] = [];
  for (const toolCall of choice.message.tool_calls ?? []) {
    const name = toolCall.function?.name;
    if (!name) continue;
    let args: unknown;
    try {
      args = JSON.parse(toolCall.function?.arguments ?? "{}");
    } catch {
      throw new Error("OpenAI returned invalid function arguments");
    }
    calls.push({ name, args });
  }

  return {
    text: choice.message.content?.trim() ?? "",
    calls,
    inputTokens: payload.usage?.prompt_tokens ?? 0,
    outputTokens: payload.usage?.completion_tokens ?? 0,
    blocked: choice.finish_reason === "content_filter",
  };
}

export const openAIProvider: AIProvider = { chat: requestOpenAI };

