# Changelog

All notable changes to `spain-daily-mcp` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.2] - 2026-12-26

### Fixed

- **Traffic**: `road` now matches the exact road. Asking for `A-1` no longer returns `A-15`, `CA-183` or `Ma-11`.
- **Fuel**: `municipality` now matches the exact town, so `Madrid` no longer returns Humanes de Madrid. Names such as `Las Rozas`, `A Coruña` and `Alicante` find their official spelling. Partial names still work, with a warning.
- **Electricity**: `geo` values other than the peninsula now return an error. They used to return peninsular prices labelled as another zone.
- **Electricity**: a day without prices from REE is now an error instead of an average of 0 €/kWh.
- **Renfe alerts**: filtering by network now includes alerts that only name a station, and says how many alerts could not be assigned to a network.
- **Renfe trains**: trains whose last reported stop time is more than 10 minutes old are left out.
- **Weather**: if air quality is unavailable, the server tries again after a minute instead of waiting 15.
- **Traffic, fuel and culture**: an invalid response from the source is now an error instead of "0 results".
- **Culture**: searches without dates leave out events that have already ended.

### Added

- `server.json` and automatic publishing to the official MCP Registry.

## [0.4.1] - 2026-12-23

### Fixed

- **Fuel prices (`find_cheapest_fuel`)**: the default MITECO endpoint is now `energia.serviciosmin.gob.es` because the previous host returned HTTP 503. If one official host fails, the server tries the other. Custom `MITECO_FUEL_BASE_URL` values are used as is.
- **Traffic (`get_dgt_traffic_incidents` and the daily briefing)**: incidents are now sorted by severity and then newest first, with roadworks last. Previously the feed order could put years-old roadworks ahead of accidents.
- **Electricity (`get_electricity_prices`)**: asking for a day REE has not published yet now says so and gives the usual publication time, instead of reporting `HTTP 502`.

### Added

- `roadworksMatches` in the traffic report: how many of the matches are roadworks.

## [0.4.0] - 2026-12-20

### Added

- **10th read-only MCP tool — `get_renfe_trains`**: nationwide live Renfe Cercanías trains, upcoming stops, estimated arrival times, and reported delays/cancellations across all Spanish Cercanías networks (Madrid, Barcelona/Rodalies, Valencia, Sevilla, Málaga, Bilbao, Asturias, Cádiz, Murcia/Alicante, Zaragoza, etc.) powered by Renfe's public `trip_updates.json` feed and static GTFS catalog (CC BY 4.0, no API key), with `network`, `line`, `station`, `delayed_only`, `limit`, and `timezone` filters.

### Changed

- Updated documentation and web catalog (`README.md`, `SKILL.md`, `llms.txt`, `examples/automations.md`, and `docs/index.html`) to `0.4.0` and **10 read-only tools**.

## [0.3.0] - 2026-12-20

### Added

- **Three new read-only MCP tools** (bringing the server to **9 read-only tools**):
  - `get_renfe_alerts`: Renfe Cercanías GTFS Realtime service alerts (CC BY 4.0, 30s cache) enriched with static GTFS schedule references (24h cache), filterable by `network`, `line`, `station`, and `limit`.
  - `get_public_holidays`: Spanish national and autonomous community public holidays via Nager.Date (24h cache), next holiday lookup, and Monday–Friday bridge/leave recommendations (`date`, `region`, `vacation_days`).
  - `get_weather_alerts`: Official AEMET OpenData CAP weather warnings (5m cache) by AEMET area code (`area`, `limit`) using optional server-side BYOK (`AEMET_API_KEY`).
- **Modular daily briefing (`get_daily_briefing`)**: added `modules` selector (`electricity`, `weather`, `traffic`, `culture`, `fuel`, `renfe`, `holidays`, `alerts`) plus optional `renfe`, `region`, and `area` parameters.
- **Electricity cost optimization (`get_electricity_prices`)**: added `duration_hours` (1–24) and `consumption_kwh` to find the cheapest contiguous window and estimate energy cost.
- **Local fuel radius & distance sorting (`find_cheapest_fuel`)**: added `latitude`, `longitude`, `radius_km`, and `sort_by` (`price` | `distance`) calculated locally without sending coordinates upstream or sharing them in cache keys.

### Changed

- Updated server metadata to `0.3.0` and `/health` `modules` reporting (`renfe`, `nager-date`, and `aemet` when `AEMET_API_KEY` is configured).
- Updated `README.md`, `SKILL.md`, `llms.txt`, `examples/automations.md`, `.env.example`, and `docs/index.html` to document all 9 tools, `AEMET_API_KEY`, cache/module options, and `npx -y spain-daily-mcp` usage.
- Added unit and integration tests for Renfe, Nager.Date holidays, AEMET CAP alerts, and PVPC/fuel distance options.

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
