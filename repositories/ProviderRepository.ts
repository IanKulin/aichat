// repositories/ProviderRepository.ts - Data access layer for provider instantiation

import {
  SUPPORTED_PROVIDERS,
  getProviderDisplayName,
  getProviderEnvVar,
  getProviderBaseUrl,
  isValidProvider,
} from "../lib/provider-constants.ts";
import type {
  SupportedProvider,
  ApiKeyValidation,
  ProviderInstance,
} from "../types/index.ts";
import type { ISettingsRepository } from "../types/repositories.ts";
import { ProviderRepository } from "../types/repositories.ts";

export type { ProviderInstance } from "../types/repositories.ts";
export { ProviderRepository };

export class DefaultProviderRepository extends ProviderRepository {
  private providerCache = new Map<string, ProviderInstance>();
  private settingsRepository: ISettingsRepository;

  constructor(settingsRepository: ISettingsRepository) {
    super();
    this.settingsRepository = settingsRepository;
    // Load API keys from database into process.env on startup
    this.syncKeysToEnvironment();
  }

  getProvider(provider: SupportedProvider, model: string): ProviderInstance {
    const cacheKey = `${provider}:${model}`;

    if (this.providerCache.has(cacheKey)) {
      return this.providerCache.get(cacheKey);
    }

    const providerInstance = this.createProviderInstance(provider, model);
    this.providerCache.set(cacheKey, providerInstance);

    return providerInstance;
  }

  validateApiKey(provider: SupportedProvider): ApiKeyValidation {
    // Handle invalid providers gracefully (can happen at runtime despite type checking)
    if (!isValidProvider(provider)) {
      return {
        valid: false,
        message: `Unknown provider: ${provider}`,
      };
    }

    const envVarName = getProviderEnvVar(provider);
    const apiKey = process.env[envVarName];
    const providerName = getProviderDisplayName(provider);

    if (!apiKey || apiKey.length < 10) {
      return {
        valid: false,
        message: `${providerName} API key not configured`,
      };
    }

    return { valid: true, message: `${providerName} API key configured` };
  }

  hasValidApiKey(provider: SupportedProvider): boolean {
    return this.validateApiKey(provider).valid;
  }

  clearCache(): void {
    this.providerCache.clear();
  }

  reloadApiKeys(): void {
    // Clear cached provider instances
    this.providerCache.clear();

    // Reload keys from database into process.env
    this.syncKeysToEnvironment();
  }

  /**
   * Synchronizes API keys from database to process.env.
   *
   * When a key exists in the database, it is set in process.env.
   * When a key is null/undefined in the database, it is explicitly deleted from process.env.
   *
   * This ensures database deletions immediately affect runtime behavior and the LLM
   * client reads up-to-date credentials.
   *
   * @private
   */
  private syncKeysToEnvironment(): void {
    const keys = this.settingsRepository.getAllApiKeys();

    // For each provider, set or delete the environment variable
    SUPPORTED_PROVIDERS.forEach((provider) => {
      const envVarName = getProviderEnvVar(provider);
      const apiKey = keys[provider];

      if (apiKey) {
        process.env[envVarName] = apiKey;
      } else {
        delete process.env[envVarName];
      }
    });
  }

  private createProviderInstance(
    provider: SupportedProvider,
    model: string
  ): ProviderInstance {
    // Ensure API key is available before creating instance
    if (!this.hasValidApiKey(provider)) {
      throw new Error(
        `Provider ${provider} is not configured (API key missing)`
      );
    }

    return { provider, model, baseUrl: getProviderBaseUrl(provider) };
  }
}
