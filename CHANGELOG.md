# Changelog

0.0.01 MVP AI Chat (GTP 3.5)
0.0.02 Implement Vercel AI SDK
0.0.03 Clear chat, provider/model choice, logger
0.0.04 Script for checking model names
0.0.05 ai package: v4.3.17 → v5.0.8
0.0.06 Refactor to middleware/dependency injection
0.0.07 markdown responses with syntax highlighting
0.0.08 CSS and frontend tidy
0.0.09 SQLite chat history
0.0.10 
- Refactor js out of index.html
- Rate limiting
- Docker
- Graceful shutdown
- Old chat management
- Chat branching
0.0.11
- User Settings
0.1.00
- remove vercel SDK




Unreleased
- Remove the Vercel AI SDK; replace with a small fetch-based client for OpenAI-compatible endpoints (no new dependencies)
- Remove the Anthropic provider (Anthropic models remain available via OpenRouter)
- No more automatic retries: the SDK retried 429/5xx responses twice; a failed request now fails once and the error is shown
- Remove unused ChatService.streamMessage
- Fix `npm test` glob so all test directories run (serially, as they share one test database)
