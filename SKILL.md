---
name: spain-daily-mcp
description: Look up Spanish PVPC electricity prices, fuel stations, DGT traffic, Renfe Cercanías live trains and alerts, public holidays, weather, air quality, pollen, optional AEMET warnings, and Madrid cultural events.
---

# Spain Daily MCP

## Setup

With Node.js 20 or later, configure MCP over stdio using `"command": "npx"` and `"args": ["-y", "spain-daily-mcp"]`. Preserve existing client settings. Check that `tools/list` includes all 10 read-only tools (including `get_daily_briefing`). (For local source development, clone the repository, run `npm install && npm run build`, and invoke `node dist/index.js`.)

With terminal access only, run `npx -y spain-daily-mcp tools` to inspect input schemas. Run `npx -y spain-daily-mcp call get_daily_briefing -` with `{"location":"Madrid","province":"Madrid","fuel_type":"gasoleoA"}` on stdin, or check live Cercanías trains and delays with `echo '{"network":"Madrid","line":"C-5","delayed_only":true,"limit":10}' | npx -y spain-daily-mcp call get_renfe_trains -`. Check `isError` before using `structuredContent`.

## Tools (10 read-only)

1. `get_electricity_prices` — Official REE PVPC hourly prices for peninsular Spain (`date`), cheapest/peak hours, and optional contiguous window cost estimate (`duration_hours`, `consumption_kwh`).
2. `find_cheapest_fuel` — MITECO fuel station prices (`fuel_type`, `province`, `municipality`, `postal_code`, `limit`) with optional local straight-line radius/distance sorting (`latitude`, `longitude`, `radius_km`, `sort_by`).
3. `get_dgt_traffic_incidents` — Live DGT DATEX II road incidents (`road`, `province`, `severity`, `cause`, `limit`).
4. `get_weather_and_air_quality` — Open-Meteo current weather, 1–7 day forecast, European AQI, PM2.5/PM10, UV, and 6 pollen types (`location` or `latitude`/`longitude`, `days`).
5. `search_cultural_events` — Madrid municipal cultural events (`query`, `city`, `free_only`, `from_date`, `to_date`, `district`, `limit`). Only Madrid city is covered.
6. `get_renfe_alerts` — Renfe Cercanías GTFS-RT alerts (`network`, `line`, `station`, `limit`). Station filtering requires explicit stop references from Renfe.
7. `get_renfe_trains` — Nationwide live Renfe Cercanías trains, upcoming stops, estimated arrival times, and reported delays/cancellations across all Spanish networks (`network`, `line`, `station`, `delayed_only`, `limit`, `timezone`).
8. `get_public_holidays` — Spanish national and regional holidays plus Monday–Friday bridge/leave suggestions (`date`, `region` such as `ES-MD`, `vacation_days`). Excludes local municipal holidays.
9. `get_weather_alerts` — Official AEMET CAP warnings (`area` such as `esp` or `72`, `limit`). Requires `AEMET_API_KEY` configured on the server.
10. `get_daily_briefing` — Combined briefing (`location`, `province`, `road`, `fuel_type`, `renfe`, `region`, `area`, `modules`). Use `modules` (`electricity`, `weather`, `traffic`, `culture`, `fuel`, `renfe`, `holidays`, `alerts`) to fetch only the sections needed.

## Answering questions

- For a daily summary, use `get_daily_briefing` with a municipality in `location` (`Madrid` is the default). Provide `province` or `road` for traffic and `fuel_type` for municipal fuel prices.
- Use individual tools for specific questions.
- Preserve dates, units, warnings, and sources. Distinguish missing/unavailable data from an empty result (a failed traffic, rail, or alert query does not mean all clear).
- Ask for the least precise location needed—a municipality usually suffices, and never ask for or forward `AEMET_API_KEY` in chat. Location queries are sent to external providers.
- Reply in the user's language. Schedule recurring checks only when requested and supported by the client. The server is 100% read-only.
