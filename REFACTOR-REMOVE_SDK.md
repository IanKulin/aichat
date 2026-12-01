# REFACTOR: Remove the Vercel AI SDK

## Goal

Replace the Vercel AI SDK (`ai` plus five provider packages) with a small
`fetch`-based client that talks to OpenAI-compatible `/chat/completions`
endpoints. At the same time, drop the Anthropic provider (Anthropic models stay
available through OpenRouter).

After this change:

- Providers: **openai, google, deepseek, openrouter** (4, down from 5)
- Runtime dependencies removed: `ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`,
  `@ai-sdk/google`, `@ai-sdk/deepseek`, `@openrouter/ai-sdk-provider`
- New runtime dependencies: none

## Findings from the code review

- The SDK is used in four places:
  - `services/ChatService.ts` (`generateText`, `streamText`)
  - `repositories/ProviderRepository.ts` (provider packages)
  - `types/repositories.ts` (`LanguageModel` type import)
  - `services/SettingsService.ts:122` (`await import("ai")` then `generateText`,
    used by `testApiCall` to validate a key when it is saved). This is a dynamic
    import, so a grep for `from "ai"` does not find it.
- Tests also import `ai/test` (`MockLanguageModelV2`) in
  `test/ai-client-mocks.test.ts` and `test/services/SettingsService.test.ts`.
- Only `generateText` is actually used. **`ChatService.streamMessage` is dead
  code**: no route or controller calls it, and the frontend never streams. It
  only exists in `ChatService`, its abstract class (`types/services.ts`), and
  tests (`ChatService.test.ts`, and a mock in `ChatController.test.ts`). Remove
  it rather than port it.
- The SDK usage is just: messages in, text out, `maxOutputTokens: 1000`,
  `temperature: 0.7`. The key-validation call sends a bare `prompt: "test"`.
- `ModelRepository.validateModelsConfig` iterates `SUPPORTED_PROVIDERS`, so an
  existing user `models.json` that still contains an `anthropic` entry will
  keep loading (extra keys are ignored). No forced migration.
- API keys are stored in the settings table as `api_key_<provider>`; a leftover
  `api_key_anthropic` row is harmless, since nothing reads it once the provider
  is removed.
- `data/` is in `.gitignore`, so `data/config/models.json` is **not tracked**.
  Editing it is a local change that will not appear in the diff. The `Dockerfile`
  does `COPY data/`, so the image uses whatever is local at build time.
- **`npm test` does not run most of the tests.** The script is
  `test/*.test.ts test/middleware/**/*.test.ts`. Without globstar the shell
  treats `**` as `*`, so `test/services/`, `test/repositories/`,
  `test/controllers/` and `test/lib/` are never matched. A green `npm test`
  currently says nothing about the files this refactor touches. This must be
  fixed first (step 0).
- The frontend already falls back correctly: `loadUserSelection` in
  `public/js/app.js` only applies the saved provider if it is in the available
  list, and `loadProviders` sets the server default first. No change needed.

## Design

### 1. New module: `lib/llm-client.ts`

One function and one small error class:

```ts
export class LlmError extends Error {
  status?: number; // HTTP status; undefined for timeouts, network errors, empty replies
}

export type LlmRequest = {
  provider: SupportedProvider;
  baseUrl: string;       // e.g. https://api.openai.com/v1
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
};

export async function createChatCompletion(req: LlmRequest): Promise<string>
```

Behaviour:

- `POST {baseUrl}/chat/completions` with `Authorization: Bearer <key>`,
  `Content-Type: application/json`, body
  `{ model, messages, max_tokens | max_completion_tokens, temperature? }`
  (see section 3 for the two quirks).
- Timeout: `AbortSignal.timeout(60_000)`. No caller-supplied signal (nothing in
  the app needs one).
- **No retries.** A failed request fails once and the error is surfaced. This is
  a deliberate behaviour change from the SDK, which retried 429 and 5xx twice.
  Record it in the changelog.
- On non-2xx: read the body, extract `error.message` (OpenAI-style) falling back
  to the status text if the body is not JSON or has no message, and throw
  `new LlmError("HTTP <status>: <message>")` with `status` set.
- Timeout or network failure: throw an `LlmError` with no `status` and a clear
  message (e.g. `Request timed out after 60s`).
- Return `choices[0].message.content`. If it is null or empty, throw an
  `LlmError` with no `status` and a clear message (reasoning models can exhaust
  the token budget and return nothing).
- Do not log request bodies or the Authorization header.

### 2. Provider endpoints in `lib/provider-constants.ts`

Add a `baseUrl` to `PROVIDER_METADATA`:

| Provider   | baseUrl                                                    |
| ---------- | ---------------------------------------------------------- |
| openai     | `https://api.openai.com/v1`                                |
| google     | `https://generativelanguage.googleapis.com/v1beta/openai`  |
| deepseek   | `https://api.deepseek.com`                                 |
| openrouter | `https://openrouter.ai/api/v1`                             |

Add two helpers next to the existing ones:

- `getProviderBaseUrl(provider)`
- `getProviderApiKey(provider)`: returns `process.env[getProviderEnvVar(provider)]`.
  Keys are read at call time and are **not** stored in the cached descriptor, so
  there is no staleness question when a key is changed or deleted.

Do not derive the `/models` URL in `scripts/check-models.ts` from `baseUrl`
(DeepSeek's models endpoint is `/v1/models`, its chat base has no `/v1`). Keep
that script's own endpoint table.

### 3. Per-model request quirks (inside `lib/llm-client.ts`)

Two rules, in one function that builds the request body:

- `provider === "openai"`: send `max_completion_tokens` (OpenAI accepts it for
  every current chat model). All other providers send `max_tokens`.
- `provider === "openai"` and the model starts with `gpt-5`, `o1`, `o3` or
  `o4`: **omit `temperature`** (these models reject non-default values).
  Everything else sends `temperature: 0.7`.

Notes:

- OpenRouter model IDs (e.g. `openai/gpt-5`) do not match, which is intended:
  OpenRouter normalizes the parameters itself.
- `deepseek-reasoner` ignores `temperature` and returns the answer in
  `content` (reasoning is a separate field), so it needs no special handling.
- Known risk, unchanged from today: 1000 tokens can be consumed entirely by
  reasoning on `gpt-5`, giving an empty reply. Handled by the empty-content
  error above. Raising the limit for reasoning models is a follow-up, not part
  of this refactor.
- Messages are sent as-is (`system`, `user`, `assistant`). OpenAI's newer
  `developer` role is not needed; `system` is still accepted.

### 4. `ProviderRepository`

- `ProviderInstance` becomes a plain descriptor instead of the SDK
  `LanguageModel`:
  `{ provider: SupportedProvider; model: string; baseUrl: string }`
  (no `apiKey`).
- `createProviderInstance` replaces the `switch` with a lookup:
  validate the key exists (`hasValidApiKey`), then return the descriptor using
  `getProviderBaseUrl`.
- Keep the cache, `clearCache`, `reloadApiKeys` and `syncKeysToEnvironment` as
  they are (removing the now-unnecessary cache is a separate cleanup). Update
  the `syncKeysToEnvironment` doc comment, which mentions the AI SDK.
- Remove all `@ai-sdk/*` and `@openrouter/*` imports.
- `types/repositories.ts`: drop `import type { LanguageModel } from "ai"` and
  define `ProviderInstance` as the descriptor.

### 5. `ChatService`

- `processMessage`: replace `generateText` with `createChatCompletion`, using the
  descriptor from `providerService.getProviderModel(...)` and
  `getProviderApiKey(provider)`, with `maxTokens: 1000`. Keep the provider and
  model selection logic, the markdown to HTML step (`marked` + `highlight.js`),
  and the response shape (`ChatResponse`).
- **Error enhancement uses `LlmError.status`, not string matching.** The old
  `message.includes("API key")` / `includes("model")` checks would mislabel
  messages such as "rate limit ... per model". New rules, keeping the existing
  wording of the wrapped messages:
  - `status` 401 or 403: `<Provider> API key issue: <message>`
  - `status` 404: `Model error for <Provider>: <message>`
  - anything else (other statuses, timeout, empty reply, unexpected errors):
    `<Provider> API error: <message>`
  - Non-`Error` throws are rethrown unchanged, as today.
- **Call `providerService.getProviderModel(...)` before the `try` block.** Today
  it sits inside the `try`, and its errors (unsupported model, key not
  configured) only got a "Model error" label by accident, because their text
  contains "model". They are already descriptive, so let them pass through
  unwrapped; only errors from `createChatCompletion` get the status-based
  wrapping. Update any tests that expect the old wrapped text.
- Remove `streamMessage` (dead code) from `DefaultChatService` and from the
  abstract `ChatService` in `types/services.ts`.
- `ProviderService.getProviderModel` is unchanged apart from its return type
  (the name is now slightly off; leave it, renaming is out of scope).

### 6. `SettingsService.testApiCall`

- Replace the dynamic `import("ai")` + `generateText({ prompt: "test" })` with
  `createChatCompletion` using the provider's `testModel`,
  `messages: [{ role: "user", content: "test" }]` and a small `maxTokens` (16).
- All current `testModel` values (`gpt-4o-mini`, `gemini-2.5-flash-lite`,
  `deepseek-chat`, `deepseek/deepseek-chat`) are non-reasoning, so the
  empty-content error will not fire. If a reasoning model is ever set as a
  `testModel`, raise the limit.
- Keep the existing result shape (`valid` / `message`) and logging. Make sure
  the logged error does not include the key.

### 7. Remove Anthropic

- `types/provider.ts`: remove `"anthropic"` from `SupportedProvider`, and
  `lib/provider-constants.ts`: remove the `anthropic` entry (both done in
  step 2 of the implementation order).
- `data/config/models.json`: remove the `anthropic` block. **This file is
  gitignored/untracked**, so it is a local edit only; it will not show up in the
  commit. Check whether a default config is shipped anywhere else.
- `public/js/settings.js`: remove the `anthropic: "Anthropic"` label.
- `scripts/check-models.ts`: remove the anthropic endpoint config and the
  `ANTHROPIC_API_KEY` missing-key check. Re-check the skip logic
  (`key.toLowerCase().includes(provider)`) still works for
  `GOOGLE_GENERATIVE_AI_API_KEY` against provider `google`.
- `scripts/add-model.ts`: update the help text (example and provider list).
- `server.ts`: update the startup "set at least one of" message. It currently
  lists OpenAI, Anthropic, Google and DeepSeek and **omits `OPENROUTER_API_KEY`**;
  add it.
- Docs: `README.md` (provider list, env var, `add-model` example),
  `CLAUDE.md` (overview, env vars, and the `lib/ai-client.ts` references at the
  architecture and code structure sections, which are already stale because that
  file no longer exists; describe `lib/llm-client.ts` instead), `CHANGELOG.md`
  (include the "no retries" note and the Anthropic removal).
- Frontend: no change needed (see findings). A saved `anthropic` selection falls
  back to the server default.

### 8. Dependencies

`npm uninstall ai @ai-sdk/openai @ai-sdk/anthropic @ai-sdk/google @ai-sdk/deepseek @openrouter/ai-sdk-provider`

Then confirm this returns nothing outside `node_modules`:

`grep -rnE "@ai-sdk|ai-sdk-provider|from \"ai\"|import\(\"ai|ai/test" . --include='*.ts' --include='*.js' --include='*.json' --exclude-dir=node_modules --exclude=package-lock.json`

## Tests

- **Fix the test glob first** (step 0): quote the pattern so Node expands it,
  e.g. `node --experimental-strip-types --test "test/**/*.test.ts"` (Node 22+).
  Run it **before** any other change and record which tests already fail, so
  pre-existing failures are not blamed on the refactor.
- **New `test/lib/llm-client.test.ts`**: stub `globalThis.fetch` and cover:
  - request URL, headers and body shape;
  - OpenAI sends `max_completion_tokens`; other providers send `max_tokens`;
  - `temperature` omitted for OpenAI `gpt-5*`, `o1*`, `o3*`, `o4*`, sent as 0.7
    otherwise (including OpenRouter `openai/gpt-5`);
  - an error body with `error.message` (and `LlmError.status` set);
  - a non-JSON error body (falls back to status text, `status` set);
  - null or empty content (`status` undefined);
  - timeout (`status` undefined);
  - no retry: a 429 or 500 results in exactly one `fetch` call.
- **`test/services/ChatService.test.ts`**: mock `fetch` (or the llm-client
  module) instead of relying on SDK behaviour. Delete the `streamMessage` tests.
  Replace the `anthropic` fixtures with `deepseek` or `openrouter`. Add cases for
  the status-based error mapping (401 and 403 key issue, 404 model error, 429
  and timeout generic API error, and a message containing the word "model" with
  status 429 is **not** labelled a model error).
- **`test/controllers/ChatController.test.ts`**: remove the `streamMessage` mock.
- **`test/services/SettingsService.test.ts`**: replace `MockLanguageModelV2` with
  a mocked `fetch` or llm-client; cover valid key, 401 response and timeout.
- **`test/repositories/ProviderRepository.test.ts`**: assert that `getProvider`
  returns the descriptor (`provider`, `model`, `baseUrl`; and no `apiKey`) for
  each of the four providers. Remove the Anthropic cases and keep the cache and
  unknown-provider cases.
- **`test/ai-client-mocks.test.ts`**: **delete.** It only tests the SDK's own
  mock helpers (`MockLanguageModelV2`, `generateText`, `streamText`), not this
  app.
- **`test/ai-client.test.ts`**: despite the name it tests `ProviderService`
  through the DI container. Merge its cases into
  `test/services/ProviderService.test.ts` (drop duplicates) and delete the file.
- **`test/error-handling.test.ts`**: it hand-copies the old `includes("API key")`
  logic; update it to the status-based mapping or fold it into the ChatService
  tests.
- **Anthropic references** (~165 across `test/`): update the fixtures in
  `test/config.test.ts`, `test/server.test.ts`, `test/controllers/*`,
  `test/services/*`, `test/repositories/*`, `test/lib/provider-metadata.test.ts`
  and `test/middleware/validators/settings.test.ts`.

## Implementation order

0. Fix the `npm test` glob and record the baseline (which tests pass or fail
   before any change).
1. Add `lib/llm-client.ts` (with `LlmError`) and its tests (no behaviour change
   yet).
2. In the provider constants and types, add `baseUrl`, `getProviderBaseUrl` and
   `getProviderApiKey`, and **remove the `anthropic` entry and the
   `"anthropic"` member of `SupportedProvider` in the same step** (otherwise the
   remaining entry has no `baseUrl` and typecheck fails). Typecheck and tests are
   only expected to be green again after step 3, so land steps 2 and 3 together.
3. Switch `ProviderRepository`, `ChatService` and `SettingsService` to the new
   client and remove `streamMessage`. Update their tests; delete
   `ai-client-mocks.test.ts` and merge `ai-client.test.ts`.
4. Finish removing Anthropic: `models.json` (local), scripts, frontend label,
   server message and the remaining test fixtures.
5. Uninstall the SDK packages, run the grep check, and update the docs and
   changelog.
6. Run `npm run sanity-check` against the real providers that have keys
   configured (Google first).

## Verification

- `npm test` (now covering all test directories), `npm run typecheck`,
  `npm run lint` and `npm run format` all pass (per CLAUDE.md).
- The grep in section 8 returns nothing.
- `npm run sanity-check` returns a response from each configured provider
  (OpenAI, Google, DeepSeek, OpenRouter).
- Manual check in the UI via Playwright or a browser:
  - send a message with `gpt-4o-mini`, `gpt-5`, `gemini-2.5-flash-lite` and
    `deepseek-chat`, and check that markdown and code highlighting still render;
  - a bad API key shows a readable error ("API key issue");
  - title generation still works;
  - saving a key in the settings UI validates it (exercises
    `SettingsService.testApiCall`), and saving a bad key reports a failure.
- Start the app with an old `models.json` that still has an `anthropic` block
  and confirm it boots. Also with `anthropic` saved as the preferred provider in
  `localStorage`, confirm the UI falls back to the default.
- The Docker image builds and starts (`npm run docker:build`).

## Out of scope

- Streaming responses to the frontend (can be added later with a small SSE
  parser on top of `llm-client.ts`).
- Raising token limits for reasoning models.
- Retries (explicitly decided against; see section 1).
- Removing the provider cache or renaming `getProviderModel`.
- Removing the `provider-metadata.ts` compatibility re-exports.
- Deleting stale `api_key_anthropic` rows from existing databases.

## Risks

- **Google's OpenAI-compatible endpoint** is the most likely source of surprises
  (error shapes and model-name handling). Check it first in the sanity check.
  Its error bodies are sometimes arrays (`[{ error: { message } }]`); make the
  `error.message` extraction tolerate that, and fall back to the status text.
- **Reasoning-model parameter rules** change as OpenAI releases models. The
  quirk check matches `gpt-5`, `o1`, `o3` and `o4`, and new families will need an
  entry.
- **Behaviour loss: no retries.** The SDK retried 429 and 5xx responses twice.
  Users may now see transient 429s (OpenRouter and Google in particular) that
  were previously hidden. Accepted; documented in the changelog.
- **Pre-existing test failures.** Because most test directories were never run by
  `npm test`, fixing the glob may expose failures unrelated to this work. The
  step 0 baseline separates those from regressions.
