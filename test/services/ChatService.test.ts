import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { DefaultChatService } from "../../services/ChatService.ts";
import { container } from "../../lib/container.ts";

const originalFetch = globalThis.fetch;

describe("ChatService Tests", () => {
  let chatService: DefaultChatService;
  let mockProviderService: any;
  let mockConfigService: any;
  let fetchCalls: Array<{ url: string; init: RequestInit }>;
  let fetchImpl: () => Response | Promise<Response>;

  const okBody = (content: string) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
    });

  const errBody = (status: number, message: string) =>
    new Response(JSON.stringify({ error: { message } }), { status });

  beforeEach(() => {
    process.env.DEEPSEEK_API_KEY = "sk-deepseek-test-key";
    fetchCalls = [];
    fetchImpl = () => okBody("ok");
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      fetchCalls.push({ url, init });
      return fetchImpl();
    }) as typeof fetch;

    mockProviderService = {
      getProviderModel: (provider: string, model: string) => ({
        provider,
        model,
        baseUrl: `https://${provider}.example.test/v1`,
      }),
      getAvailableProviders: () => ["openai", "deepseek", "openrouter"],
      validateProvider: (provider: string) =>
        ["openai", "deepseek", "openrouter"].includes(provider),
    };

    mockConfigService = {
      getProviderConfig: (_provider: string) => ({
        name: "Mock Provider",
        models: ["mock-model"],
        defaultModel: "mock-model",
      }),
    };

    chatService = new DefaultChatService(
      mockProviderService,
      mockConfigService
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.DEEPSEEK_API_KEY;
  });

  const messages = [{ role: "user" as const, content: "Hello" }];

  describe("processMessage() method", () => {
    test("should call the provider endpoint and return rendered HTML", async () => {
      fetchImpl = () => okBody("**bold** text");

      const result = await chatService.processMessage(
        messages,
        "deepseek",
        "deepseek-chat"
      );

      assert.strictEqual(fetchCalls.length, 1);
      assert.strictEqual(
        fetchCalls[0].url,
        "https://deepseek.example.test/v1/chat/completions"
      );
      const headers = fetchCalls[0].init.headers as Record<string, string>;
      assert.strictEqual(headers.Authorization, "Bearer sk-deepseek-test-key");
      const body = JSON.parse(fetchCalls[0].init.body as string);
      assert.strictEqual(body.model, "deepseek-chat");
      assert.strictEqual(body.max_tokens, 1000);
      assert.deepStrictEqual(body.messages, messages);

      assert.match(result.response, /<strong>bold<\/strong>/);
      assert.strictEqual(result.provider, "deepseek");
      assert.strictEqual(result.providerName, "Mock Provider");
      assert.strictEqual(result.model, "deepseek-chat");
      assert.ok(result.timestamp);
    });

    test("should highlight fenced code blocks", async () => {
      fetchImpl = () => okBody("```js\nconst a = 1;\n```");
      const result = await chatService.processMessage(
        messages,
        "deepseek",
        "deepseek-chat"
      );
      assert.match(result.response, /class="hljs language-js"/);
    });

    test("should default to the first available provider", async () => {
      mockProviderService.getAvailableProviders = () => ["openrouter"];
      mockProviderService.validateProvider = () => true;
      process.env.OPENROUTER_API_KEY = "sk-or-test-key-123";
      try {
        const result = await chatService.processMessage(messages);
        assert.strictEqual(result.provider, "openrouter");
        assert.strictEqual(result.model, "mock-model");
      } finally {
        delete process.env.OPENROUTER_API_KEY;
      }
    });

    test("should handle invalid provider", async () => {
      await assert.rejects(
        chatService.processMessage(messages, "invalid-provider", "m"),
        /not available/
      );
      assert.strictEqual(fetchCalls.length, 0);
    });

    test("should use correct model for provider", async () => {
      let calledProvider = "";
      let calledModel = "";
      mockProviderService.getProviderModel = (p: string, m: string) => {
        calledProvider = p;
        calledModel = m;
        throw new Error("Test error to verify call");
      };

      await assert.rejects(
        chatService.processMessage(messages, "openrouter", "some/model"),
        /Test error to verify call/
      );
      assert.strictEqual(calledProvider, "openrouter");
      assert.strictEqual(calledModel, "some/model");
    });

    test("should pass getProviderModel errors through unwrapped", async () => {
      mockProviderService.getProviderModel = () => {
        throw new Error("Model x not supported by Mock Provider.");
      };
      await assert.rejects(
        chatService.processMessage(messages, "deepseek", "x"),
        (err: Error) => {
          assert.strictEqual(
            err.message,
            "Model x not supported by Mock Provider."
          );
          return true;
        }
      );
      assert.strictEqual(fetchCalls.length, 0);
    });

    test("should send all message roles as-is", async () => {
      const all = [
        { role: "system" as const, content: "You are helpful" },
        { role: "user" as const, content: "What is 2+2?" },
        { role: "assistant" as const, content: "4." },
        { role: "user" as const, content: "Thanks" },
      ];
      await chatService.processMessage(all, "deepseek", "deepseek-chat");
      const body = JSON.parse(fetchCalls[0].init.body as string);
      assert.deepStrictEqual(body.messages, all);
    });
  });

  describe("error mapping (status based)", () => {
    for (const status of [401, 403]) {
      test(`status ${status} is an API key issue`, async () => {
        fetchImpl = () => errBody(status, "denied");
        await assert.rejects(
          chatService.processMessage(messages, "deepseek", "deepseek-chat"),
          (err: Error) => {
            assert.strictEqual(
              err.message,
              `Mock Provider API key issue: HTTP ${status}: denied`
            );
            return true;
          }
        );
      });
    }

    test("status 404 is a model error", async () => {
      fetchImpl = () => errBody(404, "no such thing");
      await assert.rejects(
        chatService.processMessage(messages, "deepseek", "deepseek-chat"),
        /^Error: Model error for Mock Provider: HTTP 404: no such thing$/
      );
    });

    test("status 429 is a generic API error", async () => {
      fetchImpl = () => errBody(429, "slow down");
      await assert.rejects(
        chatService.processMessage(messages, "deepseek", "deepseek-chat"),
        /^Error: Mock Provider API error: HTTP 429: slow down$/
      );
    });

    test("a 429 mentioning 'model' is not labelled a model error", async () => {
      fetchImpl = () => errBody(429, "Rate limit reached per model");
      await assert.rejects(
        chatService.processMessage(messages, "deepseek", "deepseek-chat"),
        (err: Error) => {
          assert.ok(err.message.startsWith("Mock Provider API error:"));
          assert.ok(!err.message.startsWith("Model error"));
          return true;
        }
      );
    });

    test("a 401 mentioning 'model' is still an API key issue", async () => {
      fetchImpl = () => errBody(401, "key not allowed for this model");
      await assert.rejects(
        chatService.processMessage(messages, "deepseek", "deepseek-chat"),
        /API key issue/
      );
    });

    test("timeout is a generic API error", async () => {
      fetchImpl = () => {
        throw new DOMException("timed out", "TimeoutError");
      };
      await assert.rejects(
        chatService.processMessage(messages, "deepseek", "deepseek-chat"),
        /^Error: Mock Provider API error: Request timed out after 60s$/
      );
    });

    test("empty reply is a generic API error", async () => {
      fetchImpl = () => okBody("");
      await assert.rejects(
        chatService.processMessage(messages, "deepseek", "deepseek-chat"),
        /Mock Provider API error: .*empty response/
      );
    });
  });

  describe("Integration with DI Container", () => {
    test("should be resolvable from DI container", async () => {
      await import("../../lib/services.ts"); // Initialize DI container
      const service = container.resolve<DefaultChatService>("ChatService");

      assert.ok(service);
      assert.ok(typeof service.processMessage === "function");
      assert.strictEqual((service as any).streamMessage, undefined);

      // Verify conversation methods are removed (moved to ConversationService)
      assert.strictEqual((service as any).createConversation, undefined);
      assert.strictEqual((service as any).getConversation, undefined);
      assert.strictEqual((service as any).listConversations, undefined);
      assert.strictEqual((service as any).updateConversationTitle, undefined);
      assert.strictEqual((service as any).deleteConversation, undefined);
      assert.strictEqual((service as any).saveMessageToConversation, undefined);
      assert.strictEqual((service as any).cleanupOldConversations, undefined);
      assert.strictEqual((service as any).branchConversation, undefined);
    });
  });
});
