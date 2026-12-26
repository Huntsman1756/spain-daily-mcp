# spain-daily-mcp

[![npm](https://img.shields.io/npm/v/spain-daily-mcp.svg)](https://www.npmjs.com/package/spain-daily-mcp)
[![CI](https://github.com/Huntsman1756/spain-daily-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Huntsman1756/spain-daily-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933.svg)](https://nodejs.org/)
[![MCP 2026-07-28](https://img.shields.io/badge/MCP-2026--07--28-6e40c9.svg)](https://modelcontextprotocol.io/docs/2026-07-28/getting-started/intro)

Check electricity prices, fuel, traffic, live Cercanías trains & alerts, holidays, weather, air quality and pollen in Spain. Explore free events in Madrid.

[Quick start](#quick-start) · [npm package](https://www.npmjs.com/package/spain-daily-mcp) · [Agent instructions](SKILL.md) · [Automation examples](examples/automations.md) · [MCP catalog](https://huntsman1756.github.io/spain-daily-mcp/)

## Try it before installing

The [Glama listing](https://glama.ai/mcp/servers/Huntsman1756/spain-daily-mcp) lets you browse the tools, check the quality score and test the server online with MCP Inspector.

[![spain-daily-mcp MCP server](https://glama.ai/mcp/servers/Huntsman1756/spain-daily-mcp/badges/score.svg)](https://glama.ai/mcp/servers/Huntsman1756/spain-daily-mcp)

## Example

Ask your assistant: *“When should I run a 2-hour wash that uses 2 kWh?”*

![Electricity prices for 24 December 2026: the best 2-hour window is 14:00 to 16:00 at 0.1464 euros per kWh, and the most expensive hour is 18:00 to 19:00 at 0.3799](docs/img/electricity-example.png)

The figures are from a real call on 24 December 2026. The server returns text and JSON; the chart is drawn from that JSON.

## Connect your agent

Use a municipality instead of a street address. Weather requests send the location to Open-Meteo. Source links may contain location queries or coordinates.

Give an agent with terminal access and permission to configure your MCP client this prompt.

> Configure `spain-daily-mcp` over stdio using `npx -y spain-daily-mcp` (requires Node.js 20 or later; see `SKILL.md`). Keep existing servers, verify the tool list and answer this question. When is electricity cheapest today in Madrid?

> **Independence Notice:** `spain-daily-mcp` is an independent, community-maintained, open-source, read-only project. It has **no official affiliation, sponsorship, or endorsement** with Red Eléctrica de España (REE), Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO), Dirección General de Tráfico (DGT), Renfe Operadora, Agencia Estatal de Meteorología (AEMET), Ayuntamiento de Madrid, Nager.Date, or Open-Meteo.

---

## Highlights

- **Optional API key (BYOK)** — 9 of 10 tools work with zero keys; only official AEMET weather warnings (`get_weather_alerts` / `alerts` module) require a server-side `AEMET_API_KEY`.
- **Zero web scraping** — consumes structured JSON, GTFS/GTFS-RT, CAP, and DATEX II XML feeds with full source attribution and timestamps in every tool response.
- **10 read-only tools** — every MCP tool sets `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: true`.
- **Dual transport support** — run locally over `stdio` or remotely over stateless **Streamable HTTP** (`MCP 2026-07-28` with `2025-*` fallback), complete with a public `/health` endpoint and optional timing-safe Bearer authentication.
- **Built-in TTL caching** — reduces load on upstream public servers with configurable per-domain cache TTLs and built-in TTLs for rail, holiday, and alert feeds.

---

## Official Data Sources & Modules

| Module | Provider | Data Coverage | Upstream Endpoint | Default Cache TTL |
| --- | --- | --- | --- | ---: |
| `ree-pvpc` | Red Eléctrica de España (REE) | Hourly PVPC regulated electricity prices (€/kWh & €/MWh), daily average, cheapest/peak hours, best 2h window, optional window cost estimate | `https://apidatos.ree.es/es/datos/mercados/precios-mercados-tiempo-real` | `1800s` (30 min) |
| `miteco-fuel` | Ministerio para la Transición Ecológica (MITECO) | Official fuel station prices across Spain (`gasolina95`, `gasolina98`, `gasoleoA`, `gasoleoPremium`, `glp`) with optional local distance filtering | `https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres` | `1800s` (30 min) |
| `dgt-traffic` | Dirección General de Tráfico (DGT) | Live national road traffic incidents via DATEX II v3.6 XML feed | `https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml` | `300s` (5 min) |
| `open-meteo` | Open-Meteo | Geocoding, current weather, 1–7 day forecast, European AQI, PM2.5/PM10, UV index, and 6 pollen types | `https://api.open-meteo.com/v1/forecast` & `https://air-quality-api.open-meteo.com/v1/air-quality` | `900s` (15 min) |
| `madrid-culture` | Ayuntamiento de Madrid (Datos Abiertos) | Municipal cultural events agenda (keyword, free entry, district, and date-range filters) | `https://datos.madrid.es/egob/catalogo/206974-0-agenda-eventos-culturales-100.json` | `3600s` (60 min) |
| `renfe` | Renfe Operadora (Cercanías) | Live commuter rail service alerts and real-time train arrivals/delays across all Spanish Cercanías networks (CC BY 4.0) enriched with static GTFS schedule references | `https://gtfsrt.renfe.com/alerts.json`, `https://gtfsrt.renfe.com/trip_updates.json` & `https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip` | `30s` realtime / `86400s` (24 h) GTFS |
| `nager-date` | Nager.Date | Spanish national and autonomous community public holidays & Monday–Friday leave suggestions | `https://date.nager.at/api/v3/PublicHolidays` | `86400s` (24 h) |
| `aemet` | Agencia Estatal de Meteorología (AEMET OpenData, optional BYOK) | Official CAP weather warnings by AEMET area code (enabled when `AEMET_API_KEY` is configured) | `https://opendata.aemet.es/opendata/api/avisos_cap/ultimoelaborado/area/{area}` | `300s` (5 min) |

---

## Requirements

- **Node.js** `>=20.0.0` (tested on Node 20 and Node 22)
- **npm**

---

## Quick Start

Run the MCP server directly over `stdio` (the default transport for desktop clients and CLI agents) with zero manual installation:

```bash
npx -y spain-daily-mcp
```

### Terminal access without an MCP client

```bash
npx -y spain-daily-mcp tools
echo '{"location":"Madrid","province":"Madrid","fuel_type":"gasoleoA"}' | npx -y spain-daily-mcp call get_daily_briefing -
```

The CLI prints JSON. Pass an object as the last argument or use `-` to read UTF-8 JSON from stdin. Errors return a nonzero exit code.

For browser clients, set `SPAIN_MCP_ALLOWED_ORIGIN` to the exact origin, such as `https://agent.example`, without a trailing slash. Clients without an Origin header need no origin setting.

### Remote Mode (Stateless Streamable HTTP)

Start the HTTP server (defaults to `127.0.0.1:3000/mcp`):

```bash
npx -y spain-daily-mcp --transport http
# or with custom host/port/auth:
npx -y spain-daily-mcp --transport http --host 0.0.0.0 --port 3000 --path /mcp --auth-token "your-secret-token"
```

Or via environment variables:

```bash
SPAIN_MCP_TRANSPORT=http \
SPAIN_MCP_HOST=0.0.0.0 \
SPAIN_MCP_PORT=3000 \
SPAIN_MCP_HTTP_PATH=/mcp \
SPAIN_MCP_AUTH_TOKEN=your-secret-token \
npx -y spain-daily-mcp
```

#### Endpoints in HTTP Mode

- **`POST /mcp`** (configurable via `SPAIN_MCP_HTTP_PATH` or `--path`): Streamable HTTP MCP endpoint. When `SPAIN_MCP_AUTH_TOKEN` is set, requests must include `Authorization: Bearer <token>`.
- **`GET /health`**: Public health check returning JSON status, protocol version, auth state, and enabled modules:

```json
{
  "status": "ok",
  "name": "spain-daily-mcp",
  "version": "0.4.2",
  "protocol": "2026-07-28 (with 2025-* fallback)",
  "authEnabled": false,
  "modules": [
    "ree-pvpc",
    "miteco-fuel",
    "dgt-traffic",
    "open-meteo",
    "madrid-culture",
    "renfe",
    "nager-date"
  ]
}
```

When `AEMET_API_KEY` is configured on the server, `"aemet"` is also included in `modules`.

### For Developers (From Source)

If you want to contribute or run a local checkout instead of `npx`:

```bash
git clone https://github.com/Huntsman1756/spain-daily-mcp.git
cd spain-daily-mcp
npm install
npm run build
```

Then run locally with `npm start`, `npm run start:http`, or `node dist/index.js tools`.

---

## Client Configuration Examples

### Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "spain-daily": {
      "command": "npx",
      "args": ["-y", "spain-daily-mcp"],
      "env": {
        "SPAIN_MCP_TIMEZONE": "Europe/Madrid"
      }
    }
  }
}
```

### Cursor / VS Code

Add to `.cursor/mcp.json` or `.vscode/mcp.json`:

```json
{
  "mcpServers": {
    "spain-daily": {
      "command": "npx",
      "args": ["-y", "spain-daily-mcp"]
    }
  }
}
```

For remote Streamable HTTP in Cursor/VS Code:

```json
{
  "mcpServers": {
    "spain-daily": {
      "url": "https://your-mcp-host.example.com/mcp",
      "headers": {
        "Authorization": "Bearer your-secret-token"
      }
    }
  }
}
```

### OpenAI / ChatGPT (Remote MCP Connector)

Deploy `spain-daily-mcp` in `--transport http` mode behind HTTPS, set `SPAIN_MCP_AUTH_TOKEN`, and register your Streamable HTTP endpoint URL:

- **Server URL:** `https://your-mcp-host.example.com/mcp`
- **Authentication:** Bearer token (`SPAIN_MCP_AUTH_TOKEN`)

### Generic MCP Agents (Hermes, Instinct, Dots, etc.)

**Local `stdio` manifest:**

```json
{
  "name": "spain-daily",
  "transport": "stdio",
  "command": "npx",
  "args": ["-y", "spain-daily-mcp"],
  "env": {
    "SPAIN_MCP_TIMEZONE": "Europe/Madrid"
  }
}
```

**Remote `streamable-http` manifest:**

```json
{
  "name": "spain-daily",
  "transport": "streamable-http",
  "url": "http://127.0.0.1:3000/mcp",
  "headers": {
    "Authorization": "Bearer your-secret-token"
  }
}
```

---

## MCP Tools Reference

All tools return both formatted Markdown text (`content`) and machine-readable JSON (`structuredContent`), and carry the MCP annotation `readOnlyHint: true` (`destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true`).

| Tool Name | Annotations | Key Parameters | Description |
| --- | --- | --- | --- |
| `get_electricity_prices` | `readOnlyHint: true` | `date` (`YYYY-MM-DD`), `duration_hours` (1–24), `consumption_kwh`, `geo` (`Peninsula`, `Canarias`, `Baleares`, `Ceuta`, `Melilla`) | Official hourly Spanish PVPC electricity prices (€/kWh and €/MWh) from REE, including daily average, cheapest/peak hours, best 2-hour window, and optional contiguous window cost estimate. |
| `find_cheapest_fuel` | `readOnlyHint: true` | `fuel_type` (`gasolina95`, `gasolina98`, `gasoleoA`, `gasoleoPremium`, `glp`), `province`, `municipality`, `postal_code`, `latitude`, `longitude`, `radius_km`, `sort_by` (`price`, `distance`), `limit` (1–50, default 10) | Searches official MITECO fuel station prices sorted by price or straight-line distance. |
| `get_dgt_traffic_incidents` | `readOnlyHint: true` | `road` (e.g., `A-1`, `M-30`), `province`, `severity` (`high`, `highest`, `medium`, `low`), `cause`, `limit` (1–100, default 20) | Fetches live Spanish road traffic incidents from DGT DATEX II, most severe and newest first, with roadworks last. |
| `get_weather_and_air_quality` | `readOnlyHint: true` | `location`, `latitude`, `longitude`, `days` (1–7, default 3) | Current weather, multi-day forecast, European Air Quality Index (PM2.5/PM10/UV), and 6 pollen types via Open-Meteo. |
| `search_cultural_events` | `readOnlyHint: true` | `query`, `city` (default `Madrid`), `free_only`, `from_date`, `to_date`, `district`, `limit` (1–50, default 15) | Searches municipal open-data cultural events (currently Madrid Datos Abiertos). |
| `get_renfe_alerts` | `readOnlyHint: true` | `network`, `line`, `station`, `limit` (1–50, default 20) | [Renfe alerts](https://data.renfe.com/es/dataset/incidencias-avisos) (CC BY 4.0, cached 30 s) with [GTFS references](https://data.renfe.com/dataset/horarios-cercanias) cached for 24 h. Stations require explicit stop references. Network filters use route prefixes and can miss station-only alerts. |
| `get_renfe_trains` | `readOnlyHint: true` | `network`, `line`, `station`, `delayed_only`, `limit`, `timezone` | Nationwide live Renfe Cercanías trains, upcoming stops, estimated arrival times, and reported delays/cancellations across all Spanish Cercanías networks (Madrid, Barcelona/Rodalies, Valencia, Sevilla, Málaga, Bilbao, Asturias, Cádiz, Murcia/Alicante, Zaragoza, etc.) using Renfe's public `trip_updates.json` feed and [static GTFS catalog](https://data.renfe.com/dataset/horarios-cercanias) (CC BY 4.0, no API key). |
| `get_public_holidays` | `readOnlyHint: true` | `date` (`YYYY-MM-DD`), `region` (e.g., `ES-MD`), `vacation_days` (0–15, default 5) | [Nager.Date](https://date.nager.at/) national and optional regional holidays, next holiday and leave dates for a Monday–Friday schedule. Excludes local holidays. Verify against the applicable official calendar. |
| `get_weather_alerts` | `readOnlyHint: true` | `area` (default `esp`, e.g., `72` for Madrid), `limit` (1–50, default 20) | [AEMET OpenData](https://opendata.aemet.es/dist/) CAP warnings, cached for 5 minutes. Requires server-side `AEMET_API_KEY`. Missing data means unavailable coverage. |
| `get_daily_briefing` | `readOnlyHint: true` | `location` (default `Madrid`), `province`, `road`, `fuel_type`, `renfe` (`network`, `line`, `station`), `region`, `area`, `modules` (1–8 items) | Defaults to electricity, weather, scoped traffic and free Madrid events when applicable. Optional filters or `modules` enable fuel, rail, holidays or alerts. |

Set `modules` to request only specific sections. Supported values are `electricity`, `weather`, `traffic`, `culture`, `fuel`, `renfe`, `holidays` and `alerts`. Each provider can fail independently. See [examples](examples/automations.md).

For electricity, pass `duration_hours` (1–24) and total `consumption_kwh` for the cheapest contiguous window. The estimate assumes uniform consumption and excludes fixed charges and taxes. For fuel, pass `latitude` and `longitude` with optional `radius_km` and `sort_by` (`price` or `distance`). Straight-line distances are calculated locally before applying the limit, and coordinates are never sent upstream or shared in cache keys.

---

## Configuration

Configuration is resolved in this precedence order: **CLI flags > Environment variables > JSON config file (`--config` / `SPAIN_MCP_CONFIG`) > Built-in defaults**.

### Environment Variables

See [`.env.example`](.env.example) for a ready-to-use template.

| Variable | Default | Description |
| --- | --- | --- |
| `SPAIN_MCP_TRANSPORT` | `stdio` | Transport mode: `stdio` or `http` |
| `SPAIN_MCP_HOST` | `127.0.0.1` | HTTP bind host |
| `SPAIN_MCP_PORT` | `3000` | HTTP bind port (`1`–`65535`) |
| `SPAIN_MCP_HTTP_PATH` | `/mcp` | HTTP MCP endpoint path (must start with `/`) |
| `SPAIN_MCP_AUTH_TOKEN` | *(empty)* | Optional Bearer token for protecting the HTTP MCP endpoint |
| `SPAIN_MCP_ALLOWED_ORIGIN` | *(empty)* | Optional exact HTTP(S) `Origin` allowed for browser CORS requests (no trailing slash) |
| `SPAIN_MCP_TIMEZONE` | `Europe/Madrid` | Default IANA timezone |
| `AEMET_API_KEY` | *(empty)* | Optional BYOK OpenData key for official AEMET weather warnings (`get_weather_alerts` and `alerts` briefing module). Keep it server-side only; never pass it in chat. |
| `SPAIN_MCP_CACHE_TTL_TRAFFIC` | `300` | Traffic cache TTL in seconds (min `30`) |
| `SPAIN_MCP_CACHE_TTL_ENERGY` | `1800` | Electricity & fuel cache TTL in seconds (min `60`) |
| `SPAIN_MCP_CACHE_TTL_WEATHER` | `900` | Weather & air quality cache TTL in seconds (min `60`) |
| `SPAIN_MCP_CACHE_TTL_CULTURE` | `3600` | Cultural events cache TTL in seconds (min `60`) |
| `SPAIN_MCP_CONFIG` | *(empty)* | Path to a JSON config file overriding defaults |
| `REE_PVPC_BASE_URL` | `https://apidatos.ree.es/es/datos/mercados/precios-mercados-tiempo-real` | Override REE PVPC endpoint |
| `MITECO_FUEL_BASE_URL` | `https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres` | Override MITECO fuel endpoint |
| `DGT_DATEX2_URL` | `https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml` | Override DGT DATEX II feed URL |
| `MADRID_CULTURE_URL` | `https://datos.madrid.es/egob/catalogo/206974-0-agenda-eventos-culturales-100.json` | Override Madrid open-data cultural feed URL |

The JSON config file (`SPAIN_MCP_CONFIG` / `--config`) also supports `cache.maxEntries` (default `500`, min `50`), `aemetApiKey`, `http.allowedOrigin`, and Open-Meteo endpoint overrides (`endpoints.openMeteoForecastUrl`, `endpoints.openMeteoAirQualityUrl`, `endpoints.openMeteoGeocodingUrl`). The `renfe` (`30s` realtime feeds / `86400s` GTFS), `nager-date` (`86400s`), and `aemet` (`300s`) modules use fixed built-in cache TTLs.

### CLI Flags

```text
Usage:
  spain-daily-mcp [options]

  tools                  List tools and input schemas as JSON
  call <name> [json|-]   Run once with JSON arguments (- reads stdin)

Options:
  --transport <stdio|http>   Transport mode (default: stdio)
  --host <host>              HTTP bind host (default: 127.0.0.1)
  --port <port>              HTTP bind port (default: 3000)
  --path <path>              HTTP MCP endpoint path (default: /mcp)
  --auth-token <token>       Bearer token required on HTTP MCP endpoint
  --config <file>            Path to JSON configuration file
  --timezone <tz>            Default IANA timezone (default: Europe/Madrid)
  -h, --help                 Show this help message and exit
```

---

## Development & Testing

```bash
npm run check       # Type-check source and tests without emitting
npm run build       # Compile TypeScript to dist/
npm run test:build  # Compile test suite to dist-tests/
npm test            # Run unit & integration tests via node:test
```

---

## Legal & Data Attribution

All data returned by `spain-daily-mcp` originates from third-party public APIs and open-data portals. Every tool response includes provider metadata, attribution text, source URL, and retrieval timestamp (`SourceAttribution`):

- **Electricity (PVPC):** Red Eléctrica de España (REE) — `apidatos.ree.es`
- **Fuel Stations:** Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO) — `energia.serviciosmin.gob.es` (fallback: `sedeaplicaciones.minetur.gob.es`)
- **Road Traffic:** Dirección General de Tráfico (DGT) Punto de Acceso Nacional — `nap.dgt.es` (DATEX II)
- **Commuter Rail (Alerts & Live Trains):** Renfe Operadora — `gtfsrt.renfe.com` & `ssl.renfe.com` (CC BY 4.0)
- **Public Holidays:** [Nager.Date](https://date.nager.at/) — `date.nager.at`
- **Weather, Air Quality & Pollen:** [Open-Meteo](https://open-meteo.com/) (open-source weather API)
- **Official Weather Warnings (optional BYOK):** Agencia Estatal de Meteorología (AEMET OpenData) — `opendata.aemet.es`
- **Cultural Agenda:** Ayuntamiento de Madrid Portal de Datos Abiertos — `datos.madrid.es`

Users deploying this server are responsible for complying with the terms of use and attribution requirements of each upstream public data provider. Data is provided as-is for informational purposes only.

---

## License

[MIT](LICENSE) © 2026 spain-daily-mcp contributors
