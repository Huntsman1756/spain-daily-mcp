# spain-daily-mcp

[![CI](https://github.com/Huntsman1756/spain-daily-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Huntsman1756/spain-daily-mcp/actions/workflows/ci.yml)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-339933.svg)](https://nodejs.org/)
[![MCP 2026-07-28](https://img.shields.io/badge/MCP-2026--07--28-6e40c9.svg)](https://modelcontextprotocol.io/docs/2026-07-28/getting-started/intro)

Consulta el tiempo, el precio de la luz, las gasolineras, el tráfico y la agenda cultural de Madrid.

> Cada mañana a las 8, resume el tiempo en Alcalá de Henares, las incidencias de la A-2 en Madrid, las horas de luz más baratas y el precio del diésel.

[Catálogo de servidores MCP](https://huntsman1756.github.io/spain-daily-mcp/)

### Conecta tu agente

Copia este mensaje en un agente con acceso a la terminal y a la configuración MCP de tu equipo.

> Instala https://github.com/Huntsman1756/spain-daily-mcp siguiendo su [guía para agentes](SKILL.md). Compila con Node.js 20 o superior, registra el servidor local por stdio sin modificar los demás servidores y verifica las herramientas disponibles.

Los avisos recurrentes dependen del programador del agente. Consulta los [ejemplos de automatización](examples/automations.md) y el [índice de documentación](llms.txt).

<details>
<summary>Uso desde terminal sin cliente MCP</summary>

```bash
git clone https://github.com/Huntsman1756/spain-daily-mcp.git
cd spain-daily-mcp
npm ci
npm run build
node dist/index.js tools
echo '{"location":"Alcalá de Henares","province":"Madrid","fuel_type":"gasoleoA"}' | node dist/index.js call get_daily_briefing -
```

En PowerShell usa `'{"location":"Alcalá de Henares","province":"Madrid","fuel_type":"gasoleoA"}' | node dist/index.js call get_daily_briefing -` con entrada UTF-8. También puedes pasar el objeto JSON como argumento en lugar de `-`. La salida incluye el resultado MCP en JSON. Un error de validación o ejecución devuelve un código de salida distinto de cero.

</details>

### Paquete local y conexión HTTP

Con Node.js 20 o superior, ejecuta `npm ci` y `npm pack` desde el repositorio. El segundo comando compila el servidor y genera un archivo `.tgz`. Usa su ruta absoluta con `npx --yes --package="/ruta/al/paquete.tgz" spain-daily-mcp tools` para comprobar la instalación. Para iniciar MCP por stdio omite `tools`. No necesitas publicar en npm.

Se usa [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) con `server/discover` y peticiones independientes. En [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), los clientes web que envían `Origin` requieren configurar `SPAIN_MCP_ALLOWED_ORIGIN` con el origen exacto del cliente, por ejemplo `https://agente.example` sin barra final. Los clientes sin `Origin` siguen funcionando. Para acceso remoto configura también HTTPS y autenticación.


An open-source, read-only **Model Context Protocol (MCP)** server for official Spanish daily public data: hourly PVPC electricity prices, cheapest fuel stations, live road traffic incidents, weather, air quality, pollen, and municipal cultural events.

> **Independence Notice:** `spain-daily-mcp` is an independent, community-maintained, open-source, read-only project. It has **no official affiliation, sponsorship, or endorsement** with Red Eléctrica de España (REE), Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO), Dirección General de Tráfico (DGT), Ayuntamiento de Madrid, or Open-Meteo.

---

## Highlights

- **Zero API keys required out of the box** — connects directly to public official APIs and open-data feeds.
- **Zero web scraping** — consumes structured JSON and DATEX II XML feeds with full source attribution and timestamps in every tool response.
- **100% read-only tools** — every MCP tool sets `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: true`.
- **Dual transport support** — run locally over `stdio` or remotely over stateless **Streamable HTTP** (`MCP 2026-07-28` with `2025-*` fallback), complete with a public `/health` endpoint and optional timing-safe Bearer authentication.
- **Built-in TTL caching** — reduces load on upstream public servers with configurable per-domain cache TTLs.

---

## Official Data Sources & Modules

| Module | Provider | Data Coverage | Upstream Endpoint | Default Cache TTL |
| --- | --- | --- | --- | ---: |
| `ree-pvpc` | Red Eléctrica de España (REE) | Hourly PVPC regulated electricity prices (€/kWh & €/MWh), daily average, cheapest/peak hours, best 2h window | `https://apidatos.ree.es/es/datos/mercados/precios-mercados-tiempo-real` | `1800s` (30 min) |
| `miteco-fuel` | Ministerio para la Transición Ecológica (MITECO) | Official fuel station prices across Spain (`gasolina95`, `gasolina98`, `gasoleoA`, `gasoleoPremium`, `glp`) | `https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres` | `1800s` (30 min) |
| `dgt-traffic` | Dirección General de Tráfico (DGT) | Live national road traffic incidents via DATEX II v3.6 XML feed | `https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml` | `300s` (5 min) |
| `open-meteo` | Open-Meteo | Geocoding, current weather, 1–7 day forecast, European AQI, PM2.5/PM10, UV index, and 6 pollen types | `https://api.open-meteo.com/v1/forecast` & `https://air-quality-api.open-meteo.com/v1/air-quality` | `900s` (15 min) |
| `madrid-culture` | Ayuntamiento de Madrid (Datos Abiertos) | Municipal cultural events agenda (keyword, free entry, district, and date-range filters) | `https://datos.madrid.es/egob/catalogo/206974-0-agenda-eventos-culturales-100.json` | `3600s` (60 min) |

---

## Requirements

- **Node.js** `>=20.0.0` (tested on Node 20 and Node 22)
- **npm**

---

## Quick Start

### 1. Install and Build

```bash
git clone https://github.com/Huntsman1756/spain-daily-mcp.git
cd spain-daily-mcp
npm install
npm run build
```

### 2. Local Mode (`stdio`)

`stdio` is the default transport for local desktop clients and CLI agents:

```bash
npm start
# or directly:
node /path/to/spain-daily-mcp/dist/index.js
```

### 3. Remote Mode (Stateless Streamable HTTP)

Start the HTTP server (defaults to `127.0.0.1:3000/mcp`):

```bash
npm run start:http
# or with custom host/port/auth:
node dist/index.js --transport http --host 0.0.0.0 --port 3000 --path /mcp --auth-token "your-secret-token"
```

Or via environment variables:

```bash
SPAIN_MCP_TRANSPORT=http \
SPAIN_MCP_HOST=0.0.0.0 \
SPAIN_MCP_PORT=3000 \
SPAIN_MCP_HTTP_PATH=/mcp \
SPAIN_MCP_AUTH_TOKEN=your-secret-token \
npm start
```

#### Endpoints in HTTP Mode

- **`POST /mcp`** (configurable via `SPAIN_MCP_HTTP_PATH` or `--path`): Streamable HTTP MCP endpoint. When `SPAIN_MCP_AUTH_TOKEN` is set, requests must include `Authorization: Bearer <token>`.
- **`GET /health`**: Public health check returning JSON status, protocol version, auth state, and enabled modules:

```json
{
  "status": "ok",
  "name": "spain-daily-mcp",
  "version": "0.2.0",
  "protocol": "2026-07-28 (with 2025-* fallback)",
  "authEnabled": false,
  "modules": [
    "ree-pvpc",
    "miteco-fuel",
    "dgt-traffic",
    "open-meteo",
    "madrid-culture"
  ]
}
```

---

## Client Configuration Examples

Replace `/path/to/spain-daily-mcp/dist/index.js` with the path to your built installation (or use `npx -y spain-daily-mcp` once published).

### Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "spain-daily": {
      "command": "node",
      "args": ["/path/to/spain-daily-mcp/dist/index.js"],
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
      "command": "node",
      "args": ["/path/to/spain-daily-mcp/dist/index.js"]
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
  "command": "node",
  "args": ["/path/to/spain-daily-mcp/dist/index.js"],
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
| `get_electricity_prices` | `readOnlyHint: true` | `date` (`YYYY-MM-DD`), `geo` (`Peninsula`, `Canarias`, `Baleares`, `Ceuta`, `Melilla`) | Official hourly Spanish PVPC electricity prices (€/kWh and €/MWh) from REE, including daily average, cheapest/peak hours, and best 2-hour window. |
| `find_cheapest_fuel` | `readOnlyHint: true` | `fuel_type` (`gasolina95`, `gasolina98`, `gasoleoA`, `gasoleoPremium`, `glp`), `province`, `municipality`, `postal_code`, `limit` (1–50, default 10) | Searches official MITECO fuel station prices sorted from cheapest to most expensive. |
| `get_dgt_traffic_incidents` | `readOnlyHint: true` | `road` (e.g., `A-1`, `M-30`), `province`, `severity` (`high`, `highest`, `medium`, `low`), `cause`, `limit` (1–100, default 20) | Fetches live Spanish road traffic incidents from DGT DATEX II. |
| `get_weather_and_air_quality` | `readOnlyHint: true` | `location`, `latitude`, `longitude`, `days` (1–7, default 3) | Current weather, multi-day forecast, European Air Quality Index (PM2.5/PM10/UV), and 6 pollen types via Open-Meteo. |
| `search_cultural_events` | `readOnlyHint: true` | `query`, `city` (default `Madrid`), `free_only`, `from_date`, `to_date`, `district`, `limit` (1–50, default 15) | Searches municipal open-data cultural events (currently Madrid Datos Abiertos). |
| `get_daily_briefing` | `readOnlyHint: true` | `location` (default `Madrid`), `province`, `road`, optional `fuel_type` for municipal prices | Combined daily briefing across weather/air quality, PVPC electricity prices, DGT traffic incidents, and today's free Madrid events (with graceful partial degradation if an upstream source fails). |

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
| `SPAIN_MCP_TIMEZONE` | `Europe/Madrid` | Default IANA timezone |
| `SPAIN_MCP_CACHE_TTL_TRAFFIC` | `300` | Traffic cache TTL in seconds (min `30`) |
| `SPAIN_MCP_CACHE_TTL_ENERGY` | `1800` | Electricity & fuel cache TTL in seconds (min `60`) |
| `SPAIN_MCP_CACHE_TTL_WEATHER` | `900` | Weather & air quality cache TTL in seconds (min `60`) |
| `SPAIN_MCP_CACHE_TTL_CULTURE` | `3600` | Cultural events cache TTL in seconds (min `60`) |
| `SPAIN_MCP_CONFIG` | *(empty)* | Path to a JSON config file overriding defaults |
| `REE_PVPC_BASE_URL` | `https://apidatos.ree.es/es/datos/mercados/precios-mercados-tiempo-real` | Override REE PVPC endpoint |
| `MITECO_FUEL_BASE_URL` | `https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres` | Override MITECO fuel endpoint |
| `DGT_DATEX2_URL` | `https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml` | Override DGT DATEX II feed URL |
| `MADRID_CULTURE_URL` | `https://datos.madrid.es/egob/catalogo/206974-0-agenda-eventos-culturales-100.json` | Override Madrid open-data cultural feed URL |

### CLI Flags

```text
Usage:
  spain-daily-mcp [options]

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
- **Fuel Stations:** Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO) — `sedeaplicaciones.minetur.gob.es`
- **Road Traffic:** Dirección General de Tráfico (DGT) Punto de Acceso Nacional — `nap.dgt.es` (DATEX II)
- **Weather, Air Quality & Pollen:** [Open-Meteo](https://open-meteo.com/) (open-source weather API)
- **Cultural Agenda:** Ayuntamiento de Madrid Portal de Datos Abiertos — `datos.madrid.es`

Users deploying this server are responsible for complying with the terms of use and attribution requirements of each upstream public data provider. Data is provided as-is for informational purposes only.

---

## License

[MIT](LICENSE) © 2026 spain-daily-mcp contributors
