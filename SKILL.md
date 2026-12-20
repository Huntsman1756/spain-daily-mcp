---
name: spain-daily-mcp
description: Look up hourly electricity prices, fuel stations, traffic, weather, air quality and pollen in Spain. Explore free events in Madrid.
---

# Spain Daily MCP

## Setup

With Node.js 20 or later, configure MCP over stdio using `"command": "npx"` and `"args": ["-y", "spain-daily-mcp"]`. Preserve existing client settings. Check that `tools/list` includes `get_daily_briefing`. (For local source development, clone the repository, run `npm install && npm run build`, and invoke `node dist/index.js`.)

With terminal access only, run `npx -y spain-daily-mcp tools` to inspect input schemas. Run `npx -y spain-daily-mcp call get_daily_briefing -` with `{"location":"Madrid","province":"Madrid","fuel_type":"gasoleoA"}` on stdin. Check `isError` before using `structuredContent`.

## Answering questions

- For a daily summary, use `get_daily_briefing` with a municipality in `location`. Madrid is the default. Provide `province` or `road` for traffic and optionally `fuel_type` for local fuel prices.
- Use individual tools for specific questions. Fuel results are sorted by price. Only Madrid city has municipal event coverage.
- Preserve dates, units and sources. Report warnings and missing data. A failed traffic query does not mean roads are clear.
- Ask for the least precise location needed. A municipality usually suffices. Location queries go to external providers.

Reply in the user's language. Schedule recurring checks only when requested and supported by the client. The server is read-only.
