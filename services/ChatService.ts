// services/ChatService.ts - Chat processing service

import { marked } from "marked";
import hljs from "highlight.js";
import type { ProviderService, ChatResponse } from "../types/services.ts";
import type { ConfigService } from "../types/services.ts";
import { ChatService } from "../types/services.ts";
import { createChatCompletion, LlmError } from "../lib/llm-client.ts";
import { getProviderApiKey } from "../lib/provider-constants.ts";

// Configure marked with highlight.js
marked.use({
  renderer: {
    code(token) {
      const code = token.text;
      const lang = token.lang;
      const language = lang && hljs.getLanguage(lang) ? lang : "plaintext";
      const highlighted = hljs.highlight(code, { language }).value;
      return `<pre><code class="hljs language-${language}">${highlighted}</code></pre>`;
    },
  },
});

// Import shared types
import type { SupportedProvider, ChatMessage } from "../types/index.ts";

export type { ChatResponse } from "../types/services.ts";
export { ChatService };

export class DefaultChatService extends ChatService {
  private providerService: ProviderService;
  private configService: ConfigService;

  constructor(providerService: ProviderService, configService: ConfigService) {
    super();
    this.providerService = providerService;
    this.configService = configService;
  }

  async processMessage(
    messages: ChatMessage[],
    provider?: string,
    model?: string
  ): Promise<ChatResponse> {
    // Default to first available provider if none specified
    const availableProviders = this.providerService.getAvailableProviders();
    const selectedProvider = (provider ||
      availableProviders[0]) as SupportedProvider;

    if (!this.providerService.validateProvider(selectedProvider)) {
      throw new Error(
        `Provider '${selectedProvider}' is not available. Available providers: ${availableProviders.join(", ")}`
      );
    }

    const providerConfig =
      this.configService.getProviderConfig(selectedProvider);
    const actualModel = model || providerConfig.defaultModel;

    // Errors here (unsupported model, key not configured) are already descriptive
    const providerModel = this.providerService.getProviderModel(
      selectedProvider,
      actualModel
    );

    try {
      const text = await createChatCompletion({
        provider: providerModel.provider,
        baseUrl: providerModel.baseUrl,
        apiKey: getProviderApiKey(selectedProvider) ?? "",
        model: providerModel.model,
        messages,
        maxTokens: 1000,
      });

      // Convert markdown response to HTML with syntax highlighting
      const htmlResponse = await marked(text);

      return {
        response: htmlResponse,
        timestamp: new Date().toISOString(),
        provider: selectedProvider,
        providerName: providerConfig.name,
        model: actualModel,
      };
    } catch (error) {
      if (error instanceof Error) {
        const status = error instanceof LlmError ? error.status : undefined;
        if (status === 401 || status === 403) {
          throw new Error(
            `${providerConfig.name} API key issue: ${error.message}`
          );
        }
        if (status === 404) {
          throw new Error(
            `Model error for ${providerConfig.name}: ${error.message}`
          );
        }
        throw new Error(`${providerConfig.name} API error: ${error.message}`);
      }
      throw error;
    }
  }
}
