// lib/provider-constants.ts - Provider runtime constants and helper functions

import type { SupportedProvider } from "../types/provider.ts";

/**
 * Provider metadata constant - single source of truth for all provider configuration
 */
export const PROVIDER_METADATA = {
  openai: {
    name: "OpenAI",
    envVar: "OPENAI_API_KEY",
    baseUrl: "https://api.openai.com/v1",
  },
  google: {
    name: "Google",
    envVar: "GOOGLE_GENERATIVE_AI_API_KEY",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  deepseek: {
    name: "DeepSeek",
    envVar: "DEEPSEEK_API_KEY",
    baseUrl: "https://api.deepseek.com",
  },
  openrouter: {
    name: "OpenRouter",
    envVar: "OPENROUTER_API_KEY",
    baseUrl: "https://openrouter.ai/api/v1",
  },
} as const;

/**
 * Array of all supported provider IDs
 */
export const SUPPORTED_PROVIDERS = Object.keys(PROVIDER_METADATA) as Array<
  keyof typeof PROVIDER_METADATA
>;

/**
 * Get the display name for a provider
 */
export function getProviderDisplayName(provider: SupportedProvider): string {
  return PROVIDER_METADATA[provider].name;
}

/**
 * Get the environment variable name for a provider's API key
 */
export function getProviderEnvVar(provider: SupportedProvider): string {
  return PROVIDER_METADATA[provider].envVar;
}

/**
 * Get the OpenAI-compatible base URL for a provider
 */
export function getProviderBaseUrl(provider: SupportedProvider): string {
  return PROVIDER_METADATA[provider].baseUrl;
}

/**
 * Get a provider's API key from the environment (read at call time, never cached)
 */
export function getProviderApiKey(
  provider: SupportedProvider
): string | undefined {
  return process.env[getProviderEnvVar(provider)];
}

/**
 * Type guard to check if a string is a valid provider ID
 */
export function isValidProvider(
  provider: string
): provider is SupportedProvider {
  return provider in PROVIDER_METADATA;
}
