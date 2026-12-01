// lib/llm-client.ts - Minimal fetch-based client for OpenAI-compatible /chat/completions endpoints

import type { SupportedProvider } from "../types/provider.ts";
import type { ChatMessage } from "../types/core.ts";

const TIMEOUT_MS = 60_000;
const TEMPERATURE = 0.7;

export class LlmError extends Error {
  /** HTTP status; undefined for timeouts, network errors and empty replies */
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "LlmError";
    this.status = status;
  }
}

export type LlmRequest = {
  provider: SupportedProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
};

// OpenAI reasoning-model families that reject a non-default temperature
const NO_TEMPERATURE_PREFIXES = ["gpt-5", "o1", "o3", "o4"];

/**
 * Builds the request body, applying per-provider/model quirks:
 * - OpenAI takes max_completion_tokens; everyone else max_tokens
 * - OpenAI reasoning models do not accept a custom temperature
 */
function buildBody(req: LlmRequest): Record<string, unknown> {
  const isOpenAI = req.provider === "openai";
  const body: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
  };

  if (isOpenAI) {
    body.max_completion_tokens = req.maxTokens;
  } else {
    body.max_tokens = req.maxTokens;
  }

  const omitTemperature =
    isOpenAI && NO_TEMPERATURE_PREFIXES.some((p) => req.model.startsWith(p));
  if (!omitTemperature) {
    body.temperature = TEMPERATURE;
  }

  return body;
}

/**
 * Extracts error.message from an OpenAI-style error body. Tolerates Google's
 * array form ([{ error: { message } }]). Returns undefined if none is found.
 */
function extractErrorMessage(text: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    const message = (first as { error?: { message?: unknown } } | null)?.error
      ?.message;
    return typeof message === "string" && message ? message : undefined;
  } catch {
    return undefined;
  }
}

export async function createChatCompletion(req: LlmRequest): Promise<string> {
  const url = `${req.baseUrl}/chat/completions`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${req.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildBody(req)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new LlmError(`Request timed out after ${TIMEOUT_MS / 1000}s`);
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new LlmError(`Network error: ${detail}`);
  }

  if (!response.ok) {
    let message: string | undefined;
    try {
      message = extractErrorMessage(await response.text());
    } catch {
      // fall through to status text
    }
    throw new LlmError(
      `HTTP ${response.status}: ${message || response.statusText || "Request failed"}`,
      response.status
    );
  }

  let content: unknown;
  try {
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    content = data.choices?.[0]?.message?.content;
  } catch {
    throw new LlmError("Invalid response from provider");
  }

  if (typeof content !== "string" || content.length === 0) {
    throw new LlmError(
      "Provider returned an empty response (the token limit may have been consumed by reasoning)"
    );
  }

  return content;
}
