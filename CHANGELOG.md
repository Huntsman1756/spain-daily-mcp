# Changelog

All notable changes to `spain-daily-mcp` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.1] - 2026-12-20

- Make `npx -y spain-daily-mcp` the primary installation and execution method across `README.md`, `SKILL.md`, `llms.txt`, `examples/automations.md`, and the shared web catalog (`docs/index.html`).
- Update MCP client configuration examples to use `npx -y spain-daily-mcp` without local paths and move source builds to a secondary developer section.
- Add npm package badge and direct npm links.

## [0.2.0] - 2026-12-20

- Add JSON commands `tools` and `call`, agent instructions and automation examples.
- Add optional municipal fuel prices, scope traffic queries and limit Madrid events to today in the daily briefing.
- Validate browser origins. Set `SPAIN_MCP_ALLOWED_ORIGIN` to the exact client origin for HTTP requests carrying Origin.
- Test MCP 2026-07-28 discovery and verify the packaged CLI in CI.

## [0.1.0] - 2026-12-20

### Added

- Initial open-source release of `spain-daily-mcp` (MIT License).
- **Five official public data providers** (zero API keys required, zero scraping, full `SourceAttribution`):
  - `ree-pvpc`: Hourly PVPC electricity prices from Red Eléctrica de España (REE).
  - `miteco-fuel`: Nationwide fuel station prices from MITECO (`gasolina95`, `gasolina98`, `gasoleoA`, `gasoleoPremium`, `glp`).
  - `dgt-traffic`: Live Spanish road traffic incidents from DGT DATEX II v3.6 XML.
  - `open-meteo`: Geocoding, weather forecast, European AQI, PM2.5/PM10, UV index, and 6 pollen types via Open-Meteo.
  - `madrid-culture`: Cultural agenda from Ayuntamiento de Madrid Datos Abiertos.
- **Six read-only MCP tools** (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true`):
  - `get_electricity_prices`
  - `find_cheapest_fuel`
  - `get_dgt_traffic_incidents`
  - `get_weather_and_air_quality`
  - `search_cultural_events`
  - `get_daily_briefing` (with graceful partial failure warnings)
- **Dual MCP transports**:
  - Local `stdio` transport (default).
  - Stateless Streamable HTTP transport (`MCP 2026-07-28` with `2025-*` fallback), `/health` endpoint, CORS support, and optional timing-safe Bearer authentication (`SPAIN_MCP_AUTH_TOKEN`).
- **Configuration & Caching**:
  - Precedence: CLI flags > environment variables (`SPAIN_MCP_*` and endpoint overrides) > JSON config file (`--config`) > defaults.
  - In-memory TTL cache with per-domain TTL settings.
