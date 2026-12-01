import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import { DefaultProviderService } from "../../services/ProviderService.ts";
import { container } from "../../lib/container.ts";

describe("ProviderService Tests", () => {
  let providerService: DefaultProviderService;
  let mockConfigService: any;
  let mockProviderRepository: any;

  const setupService = () => {
    // Create mock ConfigService
    mockConfigService = {
      getProviderConfigs: () => ({
        openai: {
          name: "OpenAI",
          models: ["gpt-4o", "gpt-4o-mini"],
          defaultModel: "gpt-4o-mini",
        },
        google: {
          name: "Google",
          models: [
            "gemini-2.5-flash-lite",
            "gemini-2.5-flash",
            "gemini-2.5-pro",
          ],
          defaultModel: "gemini-2.5-flash-lite",
        },
        deepseek: {
          name: "DeepSeek",
          models: ["deepseek-chat"],
          defaultModel: "deepseek-chat",
        },
        openrouter: {
          name: "OpenRouter",
          models: ["openrouter/auto"],
          defaultModel: "openrouter/auto",
        },
      }),
      getProviderConfig: (provider: string) => {
        const configs = mockConfigService.getProviderConfigs();
        return configs[provider] || null;
      },
    };

    // Create mock ProviderRepository
    mockProviderRepository = {
      validateApiKey: (provider: string) => {
        const validKeys = {
          openai: { valid: true, message: "OpenAI API key configured" },
          google: { valid: true, message: "Google API key configured" },
          deepseek: {
            valid: false,
            message: "DeepSeek API key not configured",
          },
          openrouter: {
            valid: false,
            message: "OpenRouter API key not configured",
          },
        };
        return (
          validKeys[provider] || { valid: false, message: "Unknown provider" }
        );
      },
      hasValidApiKey: (provider: string) => {
        return mockProviderRepository.validateApiKey(provider).valid;
      },
      getProvider: (provider: string, model: string) => {
        return {
          provider,
          model,
          baseUrl: `https://${provider}.example.test/v1`,
        };
      },
    };

    // Create service with mocked dependencies
    providerService = new DefaultProviderService(
      mockConfigService,
      mockProviderRepository
    );
  };

  describe("getAvailableProviders() method", () => {
    test("should return providers with valid API keys", () => {
      setupService();

      const available = providerService.getAvailableProviders();

      assert.ok(Array.isArray(available));
      assert.ok(available.includes("openai"));
      assert.ok(available.includes("google"));
      assert.ok(!available.includes("deepseek")); // No valid API key
    });

    test("should return empty array when no valid API keys", () => {
      setupService();

      // Override mock to return all invalid
      mockProviderRepository.validateApiKey = () => ({
        valid: false,
        message: "No API key",
      });

      const available = providerService.getAvailableProviders();

      assert.ok(Array.isArray(available));
      assert.strictEqual(available.length, 0);
    });
  });

  describe("getProviderInfo() method", () => {
    test("should return provider information", () => {
      setupService();

      const info = providerService.getProviderInfo();

      assert.ok(Array.isArray(info));
      // Only providers with valid API keys are returned (openai and google from our mock)
      assert.strictEqual(info.length, 2);

      const openaiInfo = info.find((p) => p.id === "openai");
      assert.ok(openaiInfo);
      assert.strictEqual(openaiInfo.name, "OpenAI");
      assert.ok(Array.isArray(openaiInfo.models));
      assert.strictEqual(openaiInfo.defaultModel, "gpt-4o-mini");

      const googleInfo = info.find((p) => p.id === "google");
      assert.ok(googleInfo);
      assert.strictEqual(googleInfo.name, "Google");
      assert.ok(Array.isArray(googleInfo.models));
      assert.strictEqual(googleInfo.defaultModel, "gemini-2.5-flash-lite");

      // DeepSeek is not included because it doesn't have a valid API key
      const deepseekInfo = info.find((p) => p.id === "deepseek");
      assert.ok(
        !deepseekInfo,
        "DeepSeek should not be included without valid API key"
      );
    });

    test("should handle empty provider configs", () => {
      setupService();

      // Override mock to return empty configs and no valid API keys
      mockConfigService.getProviderConfigs = () => ({});
      mockProviderRepository.validateApiKey = () => ({
        valid: false,
        message: "No config",
      });

      const info = providerService.getProviderInfo();

      assert.ok(Array.isArray(info));
      assert.strictEqual(info.length, 0);
    });
  });

  describe("validateProvider() method", () => {
    test("should validate available providers only", () => {
      setupService();

      // Only openai and google have valid API keys in our mock
      assert.strictEqual(providerService.validateProvider("openai"), true);
      assert.strictEqual(providerService.validateProvider("deepseek"), false); // No valid API key
      assert.strictEqual(providerService.validateProvider("google"), true);
    });

    test("should reject unknown providers", () => {
      setupService();

      assert.strictEqual(providerService.validateProvider("unknown"), false);
      assert.strictEqual(providerService.validateProvider("invalid"), false);
      assert.strictEqual(providerService.validateProvider(""), false);
    });

    test("should handle null/undefined provider", () => {
      setupService();

      assert.strictEqual(providerService.validateProvider(null as any), false);
      assert.strictEqual(
        providerService.validateProvider(undefined as any),
        false
      );
    });
  });

  describe("getProviderModel() method", () => {
    test("should return provider model", () => {
      setupService();

      const model = providerService.getProviderModel("openai", "gpt-4o-mini");

      assert.ok(model);
      assert.strictEqual(model.model, "gpt-4o-mini");
      assert.strictEqual(model.provider, "openai");
    });

    test("should handle different providers", () => {
      setupService();

      const deepseekModel = providerService.getProviderModel(
        "deepseek",
        "deepseek-chat"
      );
      assert.ok(deepseekModel);
      assert.strictEqual(deepseekModel.model, "deepseek-chat");

      const googleModel = providerService.getProviderModel(
        "google",
        "gemini-2.5-flash-lite"
      );
      assert.ok(googleModel);
      assert.strictEqual(googleModel.model, "gemini-2.5-flash-lite");
    });
  });

  describe("validateApiKey() method", () => {
    test("should validate API keys", () => {
      setupService();

      const openaiResult = providerService.validateApiKey("openai");
      assert.strictEqual(openaiResult.valid, true);
      assert.strictEqual(openaiResult.message, "OpenAI API key configured");

      const deepseekResult = providerService.validateApiKey("deepseek");
      assert.strictEqual(deepseekResult.valid, false);
      assert.strictEqual(
        deepseekResult.message,
        "DeepSeek API key not configured"
      );

      const googleResult = providerService.validateApiKey("google");
      assert.strictEqual(googleResult.valid, true);
      assert.strictEqual(googleResult.message, "Google API key configured");
    });

    test("should handle unknown providers", () => {
      setupService();

      const result = providerService.validateApiKey("unknown" as any);
      assert.strictEqual(result.valid, false);
      assert.strictEqual(result.message, "Unknown provider");
    });
  });

  describe("validateAllProviders() method", () => {
    test("should validate all configured providers", () => {
      setupService();

      const results = providerService.validateAllProviders();

      assert.ok(typeof results === "object");
      assert.ok("openai" in results);
      assert.ok("google" in results);
      assert.ok("deepseek" in results);
      assert.ok("openrouter" in results);
      assert.ok(!("anthropic" in results));

      assert.strictEqual(results.openai.valid, true);
      assert.strictEqual(results.google.valid, true);
      assert.strictEqual(results.deepseek.valid, false);
      assert.strictEqual(results.openrouter.valid, false);

      assert.ok(results.openai.message);
      assert.ok(results.deepseek.message);
      assert.ok(results.google.message);
    });

    test("should validate all supported providers regardless of config", () => {
      setupService();

      // Even with empty configs, validates all supported providers
      mockConfigService.getProviderConfigs = () => ({});

      const results = providerService.validateAllProviders();

      assert.ok(typeof results === "object");
      // All 4 supported providers should be checked
      assert.strictEqual(Object.keys(results).length, 4);
      assert.ok("openai" in results);
      assert.ok("google" in results);
      assert.ok("deepseek" in results);
      assert.ok("openrouter" in results);
      assert.ok(!("anthropic" in results));
    });
  });

  describe("Real services via DI container (env-based keys)", () => {
    const envVars = [
      "OPENAI_API_KEY",
      "GOOGLE_GENERATIVE_AI_API_KEY",
      "DEEPSEEK_API_KEY",
      "OPENROUTER_API_KEY",
    ];
    let saved: Record<string, string | undefined>;

    beforeEach(() => {
      saved = Object.fromEntries(envVars.map((v) => [v, process.env[v]]));
    });

    afterEach(() => {
      for (const v of envVars) {
        if (saved[v] === undefined) delete process.env[v];
        else process.env[v] = saved[v];
      }
    });

    const resolve = async () => {
      await import("../../lib/services.ts"); // Initialize DI container
      return {
        providerService:
          container.resolve<DefaultProviderService>("ProviderService"),
        configService: container.resolve<any>("ConfigService"),
      };
    };

    test("validateApiKey reflects process.env", async () => {
      const { providerService } = await resolve();

      process.env.OPENAI_API_KEY = "sk-1234567890abcdef";
      assert.deepStrictEqual(providerService.validateApiKey("openai"), {
        valid: true,
        message: "OpenAI API key configured",
      });

      process.env.OPENAI_API_KEY = "";
      assert.deepStrictEqual(providerService.validateApiKey("openai"), {
        valid: false,
        message: "OpenAI API key not configured",
      });

      delete process.env.OPENAI_API_KEY;
      assert.strictEqual(providerService.validateApiKey("openai").valid, false);

      process.env.GOOGLE_GENERATIVE_AI_API_KEY = "valid-google-key";
      assert.strictEqual(providerService.validateApiKey("google").valid, true);

      process.env.DEEPSEEK_API_KEY = "valid-deepseek-key";
      assert.strictEqual(
        providerService.validateApiKey("deepseek").message,
        "DeepSeek API key configured"
      );
    });

    test("validateAllProviders covers exactly the four providers", async () => {
      const { providerService } = await resolve();
      for (const v of envVars) delete process.env[v];

      const results = providerService.validateAllProviders();
      assert.deepStrictEqual(Object.keys(results).sort(), [
        "deepseek",
        "google",
        "openai",
        "openrouter",
      ]);
      for (const r of Object.values(results))
        assert.strictEqual(r.valid, false);

      for (const v of envVars) process.env[v] = "valid-key-1234567890";
      for (const r of Object.values(providerService.validateAllProviders())) {
        assert.strictEqual(r.valid, true);
      }
    });

    test("ConfigService returns provider configs", async () => {
      const { configService } = await resolve();

      const openai = configService.getProviderConfig("openai");
      assert.strictEqual(openai.name, "OpenAI");
      assert.strictEqual(openai.defaultModel, "gpt-4o-mini");
      assert.ok(Array.isArray(openai.models));

      const google = configService.getProviderConfig("google");
      assert.strictEqual(google.name, "Google");
      assert.strictEqual(google.defaultModel, "gemini-2.5-flash-lite");

      const deepseek = configService.getProviderConfig("deepseek");
      assert.strictEqual(deepseek.name, "DeepSeek");
      assert.strictEqual(deepseek.defaultModel, "deepseek-chat");

      assert.throws(
        () => configService.getProviderConfig("unknown"),
        /Configuration not found for provider: unknown/
      );
    });
  });

  describe("Integration with DI Container", () => {
    test("should be resolvable from DI container", async () => {
      await import("../../lib/services.ts"); // Initialize DI container
      const service =
        container.resolve<DefaultProviderService>("ProviderService");

      assert.ok(service);
      assert.ok(typeof service.getAvailableProviders === "function");
      assert.ok(typeof service.getProviderInfo === "function");
      assert.ok(typeof service.validateProvider === "function");
      assert.ok(typeof service.validateApiKey === "function");
      assert.ok(typeof service.validateAllProviders === "function");
      assert.ok(typeof service.getProviderModel === "function");
    });
  });
});
