// test/lib/llm-client.test.ts - Tests for the fetch-based LLM client

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { createChatCompletion, LlmError } from "../../lib/llm-client.ts";
import type { LlmRequest } from "../../lib/llm-client.ts";

const originalFetch = globalThis.fetch;

type Call = { url: string; init: RequestInit };
let calls: Call[];

function stubFetch(impl: () => Response | Promise<Response>) {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return impl();
  }) as typeof fetch;
}

function okResponse(content: unknown = "hello") {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
  });
}

function req(overrides: Partial<LlmRequest> = {}): LlmRequest {
  return {
    provider: "deepseek",
    baseUrl: "https://example.test/v1",
    apiKey: "sk-test-key-123",
    model: "deepseek-chat",
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 1000,
    ...overrides,
  };
}

function lastBody(): Record<string, unknown> {
  return JSON.parse(calls[calls.length - 1].init.body as string);
}

describe("llm-client", () => {
  beforeEach(() => {
    calls = [];
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("sends the expected URL, headers and body", async () => {
    stubFetch(() => okResponse("hi there"));
    const result = await createChatCompletion(req());

    assert.strictEqual(result, "hi there");
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(
      calls[0].url,
      "https://example.test/v1/chat/completions"
    );
    assert.strictEqual(calls[0].init.method, "POST");
    const headers = calls[0].init.headers as Record<string, string>;
    assert.strictEqual(headers.Authorization, "Bearer sk-test-key-123");
    assert.strictEqual(headers["Content-Type"], "application/json");
    assert.deepStrictEqual(lastBody(), {
      model: "deepseek-chat",
      messages: [{ role: "user", content: "hi" }],
      max_tokens: 1000,
      temperature: 0.7,
    });
    assert.ok(calls[0].init.signal);
  });

  it("OpenAI sends max_completion_tokens; others send max_tokens", async () => {
    stubFetch(() => okResponse());
    await createChatCompletion(
      req({ provider: "openai", model: "gpt-4o-mini" })
    );
    assert.strictEqual(lastBody().max_completion_tokens, 1000);
    assert.strictEqual("max_tokens" in lastBody(), false);

    for (const provider of ["google", "deepseek", "openrouter"] as const) {
      await createChatCompletion(req({ provider }));
      assert.strictEqual(lastBody().max_tokens, 1000, provider);
      assert.strictEqual("max_completion_tokens" in lastBody(), false);
    }
  });

  it("omits temperature for OpenAI reasoning model families", async () => {
    stubFetch(() => okResponse());
    for (const model of ["gpt-5", "gpt-5-mini", "o1-mini", "o3", "o4-mini"]) {
      await createChatCompletion(req({ provider: "openai", model }));
      assert.strictEqual("temperature" in lastBody(), false, model);
    }
  });

  it("sends temperature 0.7 otherwise, including OpenRouter openai/gpt-5", async () => {
    stubFetch(() => okResponse());
    await createChatCompletion(
      req({ provider: "openai", model: "gpt-4o-mini" })
    );
    assert.strictEqual(lastBody().temperature, 0.7);
    await createChatCompletion(
      req({ provider: "openrouter", model: "openai/gpt-5" })
    );
    assert.strictEqual(lastBody().temperature, 0.7);
  });

  it("surfaces error.message and status from an error body", async () => {
    stubFetch(
      () =>
        new Response(JSON.stringify({ error: { message: "Bad key" } }), {
          status: 401,
        })
    );
    await assert.rejects(createChatCompletion(req()), (err: LlmError) => {
      assert.ok(err instanceof LlmError);
      assert.strictEqual(err.status, 401);
      assert.strictEqual(err.message, "HTTP 401: Bad key");
      return true;
    });
  });

  it("tolerates Google's array-shaped error body", async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify([{ error: { message: "API key invalid" } }]),
          {
            status: 400,
          }
        )
    );
    await assert.rejects(createChatCompletion(req()), (err: LlmError) => {
      assert.strictEqual(err.status, 400);
      assert.match(err.message, /API key invalid/);
      return true;
    });
  });

  it("falls back to status text for a non-JSON error body", async () => {
    stubFetch(
      () =>
        new Response("<html>oops</html>", {
          status: 502,
          statusText: "Bad Gateway",
        })
    );
    await assert.rejects(createChatCompletion(req()), (err: LlmError) => {
      assert.strictEqual(err.status, 502);
      assert.strictEqual(err.message, "HTTP 502: Bad Gateway");
      return true;
    });
  });

  it("throws without status on null or empty content", async () => {
    for (const content of [null, ""]) {
      stubFetch(() => okResponse(content));
      await assert.rejects(createChatCompletion(req()), (err: LlmError) => {
        assert.ok(err instanceof LlmError);
        assert.strictEqual(err.status, undefined);
        assert.match(err.message, /empty response/);
        return true;
      });
    }
  });

  it("throws without status on timeout", async () => {
    stubFetch(() => {
      throw new DOMException("timed out", "TimeoutError");
    });
    await assert.rejects(createChatCompletion(req()), (err: LlmError) => {
      assert.strictEqual(err.status, undefined);
      assert.match(err.message, /timed out after 60s/);
      return true;
    });
  });

  it("throws without status on network failure", async () => {
    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await assert.rejects(createChatCompletion(req()), (err: LlmError) => {
      assert.strictEqual(err.status, undefined);
      assert.match(err.message, /Network error/);
      return true;
    });
  });

  it("does not retry on 429 or 500", async () => {
    for (const status of [429, 500]) {
      calls = [];
      stubFetch(() => new Response("{}", { status }));
      await assert.rejects(createChatCompletion(req()));
      assert.strictEqual(calls.length, 1, `status ${status}`);
    }
  });

  it("does not leak the API key in error messages", async () => {
    stubFetch(() => new Response("{}", { status: 401 }));
    await assert.rejects(createChatCompletion(req()), (err: LlmError) => {
      assert.ok(!err.message.includes("sk-test-key-123"));
      return true;
    });
  });
});
