---
name: spain-daily-mcp
description: Look up hourly electricity prices, fuel stations, traffic, weather, air quality and pollen in Spain. Explore free events in Madrid.
---

# Spain Daily MCP

## Setup

From the repository root with Node.js 20 or later, run `npm ci` and `npm run build`. Register `node` with the absolute path to `dist/index.js` as its argument over stdio. Preserve existing client settings. Check that `tools/list` includes `get_daily_briefing`.

With terminal access only, run `node dist/index.js tools` to inspect input schemas. Run `node dist/index.js call get_daily_briefing -` with `{"location":"Madrid","province":"Madrid","fuel_type":"gasoleoA"}` on stdin. Check `isError` before using `structuredContent`.

## Answering questions

- For a daily summary, use `get_daily_briefing` with a municipality in `location`. Madrid is the default. Provide `province` or `road` for traffic and optionally `fuel_type` for local fuel prices.
- Use individual tools for specific questions. Fuel results are sorted by price. Only Madrid city has municipal event coverage.
- Preserve dates, units and sources. Report warnings and missing data. A failed traffic query does not mean roads are clear.
- Ask for the least precise location needed. A municipality usually suffices. Location queries go to external providers.

Reply in the user's language. Schedule recurring checks only when requested and supported by the client. The server is read-only.
