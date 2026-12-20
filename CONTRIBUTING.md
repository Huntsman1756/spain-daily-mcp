# Contributing to spain-daily-mcp

Thank you for your interest in contributing to `spain-daily-mcp`! This project aims to provide a reliable, lightweight, read-only MCP interface to official Spanish public data sources.

## Core Principles

1. **Public Official APIs & Open Data Only:** Every data module must consume documented public APIs or official open-data portals (JSON, XML, CSV, etc.). **No web scraping** or bypassing authentication/rate limits.
2. **Zero Required API Keys:** Out-of-the-box functionality must remain zero-config without mandatory user API keys.
3. **Read-Only by Design:** All MCP tools must be strictly read-only (`readOnlyHint: true`, `destructiveHint: false`).
4. **Full Attribution:** Every response must attach `SourceAttribution` (`provider`, `attribution`, `sourceUrl`, `fetchedAt`).
5. **Minimal Dependencies:** Avoid adding heavy runtime dependencies when Node.js built-ins and `zod` suffice.

## Development Setup

```bash
git clone https://github.com/your-org/spain-daily-mcp.git
cd spain-daily-mcp
npm install
```

Run the full verification suite before submitting a pull request:

```bash
npm run check
npm run build
npm run test:build
npm test
```

## Coding Guidelines

- **ESM TypeScript with `.js` import specifiers:** The project uses `"type": "module"` and `"moduleResolution": "NodeNext"`. Always include `.js` extensions on relative imports (e.g., `import { ... } from "./types.js";`).
- **Strict TypeScript:** Avoid `any`; validate external payloads and configuration carefully.
- **No Personal Data or Local Paths:** Never commit `.env` files, tokens, personal usernames, or machine-specific paths.
- **Unit & Integration Tests:** All new providers and tools must include `node:test` coverage using mocked `fetch` responses (never make live network calls in unit tests).

## Adding a New Data Source

When proposing or implementing a new Spanish public data source:

1. Open a **New Data Source** issue first to confirm scope, upstream license, and stability.
2. Add the provider under `src/providers/<source-name>.ts` with injectable `fetchFn` support for deterministic testing.
3. Define clean TypeScript interfaces in `src/types.ts` including `SourceAttribution`.
4. Wire caching and configuration options in `src/config.ts` and `src/service.ts`.
5. Register a read-only MCP tool in `src/mcp/server.ts` with `READ_ONLY_ANNOTATIONS`.
6. Update `README.md`, `.env.example`, and `CHANGELOG.md`.

## Pull Request Process

1. Fork the repository and create a focused feature branch.
2. Ensure `npm run check`, `npm run build`, `npm run test:build`, and `npm test` all pass.
3. Fill out the pull request template completely.
