import assert from "node:assert/strict";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { strToU8, zipSync } from "fflate";
import { loadConfig, type AppConfig } from "../src/config.js";
import { createMcpServer } from "../src/mcp/server.js";
import { SpainDailyService } from "../src/service.js";
import { startHttpServer } from "../src/transports/http.js";

function createMockFetch(): typeof fetch {
  return async (input) => {
    const url = String(input);

    if (url.includes("apidatos.ree.es")) {
      return new Response(
        JSON.stringify({
          included: [
            {
              id: "1001",
              attributes: {
                title: "PVPC 2.0TD",
                values: [
                  { value: 90.0, datetime: "2026-05-10T03:00:00.000+02:00" },
                  { value: 110.0, datetime: "2026-05-10T04:00:00.000+02:00" },
                  { value: 200.0, datetime: "2026-05-10T20:00:00.000+02:00" },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("ServiciosRESTCarburantes")) {
      return new Response(
        JSON.stringify({
          Fecha: "10/05/2026 10:00:00",
          ListaEESSPrecio: [
            {
              IDEESS: "101",
              Rótulo: "REPSOL",
              Dirección: "C/ ALCALA 200",
              Municipio: "Madrid",
              Provincia: "MADRID",
              IDProvincia: "28",
              "C.P.": "28028",
              "Precio Gasolina 95 E5": "1,499",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("nap.dgt.es")) {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<d2:payload xmlns:d2="http://datex2.eu/schema/3/d2Payload"
            xmlns:sit="http://datex2.eu/schema/3/situation"
            xmlns:com="http://datex2.eu/schema/3/common"
            xmlns:loc="http://datex2.eu/schema/3/locationReferencing"
            xmlns:lse="http://datex2.eu/schema/3/locationReferencingSpanishExtension">
  <sit:situation id="SIT-10">
    <sit:overallSeverity>high</sit:overallSeverity>
    <sit:situationRecord id="REC-10">
      <sit:cause>
        <sit:causeType>roadMaintenance</sit:causeType>
      </sit:cause>
      <sit:locationReference>
        <loc:roadName>M-30</loc:roadName>
        <lse:province>Madrid</lse:province>
      </sit:locationReference>
    </sit:situationRecord>
  </sit:situation>
</d2:payload>`;
      return new Response(xml, {
        status: 200,
        headers: { "Content-Type": "application/xml" },
      });
    }

    if (url.includes("geocoding-api.open-meteo.com")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              name: "Madrid",
              latitude: 40.4165,
              longitude: -3.7026,
              country_code: "ES",
              country: "Spain",
              admin1: "Madrid",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("api.open-meteo.com")) {
      return new Response(
        JSON.stringify({
          latitude: 40.4165,
          longitude: -3.7026,
          timezone: "Europe/Madrid",
          current: {
            time: "2026-05-10T12:00",
            temperature_2m: 22.5,
            apparent_temperature: 21.8,
            relative_humidity_2m: 40,
            wind_speed_10m: 10.2,
            weather_code: 0,
          },
          daily: {
            time: ["2026-05-10"],
            weather_code: [0],
            temperature_2m_min: [12.0],
            temperature_2m_max: [25.0],
            precipitation_probability_max: [5],
            uv_index_max: [7.0],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("air-quality-api.open-meteo.com")) {
      return new Response(
        JSON.stringify({
          current: {
            european_aqi: 20,
            pm2_5: 6.5,
            pm10: 12.0,
            uv_index: 5.5,
            grass_pollen: 10,
            olive_pollen: 25,
            birch_pollen: 0,
            ragweed_pollen: 0,
            alder_pollen: 0,
            mugwort_pollen: 1,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("datos.madrid.es")) {
      return new Response(
        JSON.stringify({
          "@graph": [
            {
              id: "100",
              title: "Cine de Verano",
              free: 1,
              dtstart: "2026-05-10 21:00:00.0",
              dtend: "2026-05-10 23:00:00.0",
              "event-location": "Matadero Madrid",
              address: {
                district: {
                  "@id": "https://datos.madrid.es/egob/kos/Provincia/Madrid/Municipio/Madrid/Distrito/Arganzuela",
                },
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("trip_updates.json")) {
      return new Response(
        JSON.stringify({
          entity: [
            {
              id: "tu-1",
              tripUpdate: {
                trip: {
                  tripId: "00042",
                  routeId: "10T0001C5",
                  scheduleRelationship: "SCHEDULED",
                },
                delay: 180,
                stopTimeUpdate: [
                  {
                    stopId: "0012",
                    arrival: { time: Math.floor(Date.now() / 1000), delay: 180 },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("fomento_transit.zip")) {
      const zip = zipSync({
        "agency.txt": strToU8("agency_id,agency_name\n01,Renfe Cercanias\n"),
        "routes.txt": strToU8(
          "route_id,route_short_name,route_long_name\n10T0001C5,C5,Atocha - Humanes\n",
        ),
        "stops.txt": strToU8("stop_id,stop_name\n0012,Sol\n"),
        "trips.txt": strToU8("route_id,trip_id\n10T0001C5,00042\n"),
      });
      return new Response(zip, { status: 200 });
    }

    return new Response("Not found", { status: 404 });
  };
}

function buildTestHttpConfig(authToken?: string): AppConfig {
  const base = loadConfig();
  return {
    ...base,
    transport: "http",
    http: {
      ...base.http,
      host: "127.0.0.1",
      port: 0,
      path: "/mcp",
      ...(authToken ? { authToken } : {}),
    },
  };
}

function getBoundBaseUrl(server: http.Server): string {
  const address = server.address() as AddressInfo | null;
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

async function closeHttpServer(server: http.Server): Promise<void> {
  server.closeAllConnections?.();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function buildDiscoverRequestInit(token?: string): RequestInit {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": "server/discover",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  return {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "server/discover",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  };
}

describe("MCP Server (InMemoryTransport)", () => {
  it("lists all 10 read-only tools and executes tool calls returning Markdown + structuredContent", async () => {
    const config = loadConfig();
    const service = new SpainDailyService(config, undefined, createMockFetch());
    const mcpServer = createMcpServer(service);
    const client = new Client({ name: "test-client", version: "1.0.0" });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await Promise.all([
      mcpServer.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const { tools } = await client.listTools();
      const expectedToolNames = [
        "get_electricity_prices",
        "find_cheapest_fuel",
        "get_dgt_traffic_incidents",
        "get_weather_and_air_quality",
        "search_cultural_events",
        "get_daily_briefing",
        "get_weather_alerts",
        "get_public_holidays",
        "get_renfe_alerts",
        "get_renfe_trains",
      ];

      assert.equal(tools.length, 10);
      assert.deepEqual(
        tools.map((t) => t.name).sort(),
        [...expectedToolNames].sort(),
      );

      for (const tool of tools) {
        assert.equal(tool.annotations?.readOnlyHint, true);
        assert.equal(tool.annotations?.destructiveHint, false);
        assert.equal(tool.annotations?.idempotentHint, true);
      }

      // 1. get_electricity_prices
      const electricityResult = await client.callTool({
        name: "get_electricity_prices",
        arguments: { date: "2026-05-10" },
      });
      assert.notEqual(electricityResult.isError, true);
      const electricityText =
        electricityResult.content[0]?.type === "text"
          ? electricityResult.content[0].text
          : "";
      assert.match(electricityText, /## Spain PVPC Electricity Prices/);
      assert.match(electricityText, /### Sources/);
      assert.ok(electricityResult.structuredContent);
      assert.equal(
        (electricityResult.structuredContent as Record<string, unknown>).date,
        "2026-05-10",
      );

      // 2. get_dgt_traffic_incidents
      const trafficResult = await client.callTool({
        name: "get_dgt_traffic_incidents",
        arguments: { province: "Madrid" },
      });
      assert.notEqual(trafficResult.isError, true);
      const trafficText =
        trafficResult.content[0]?.type === "text"
          ? trafficResult.content[0].text
          : "";
      assert.match(trafficText, /## DGT Live Road Traffic Incidents/);
      assert.match(trafficText, /M-30/);
      assert.ok(trafficResult.structuredContent);
      assert.equal(
        (trafficResult.structuredContent as Record<string, unknown>)
          .totalMatches,
        1,
      );

      // 3. get_daily_briefing
      const briefingResult = await client.callTool({
        name: "get_daily_briefing",
        arguments: { location: "Madrid", province: "Madrid", fuel_type: "gasolina95" },
      });
      assert.notEqual(briefingResult.isError, true);
      const briefingText =
        briefingResult.content[0]?.type === "text"
          ? briefingResult.content[0].text
          : "";
      assert.match(briefingText, /## Daily briefing for Madrid/);
      assert.match(briefingText, /### Weather and air quality/);
      assert.match(briefingText, /### Electricity prices/);
      assert.match(briefingText, /### Traffic/);
      assert.match(briefingText, /### Today's free events/);
      assert.ok(briefingResult.structuredContent);
      const briefingStructured = briefingResult.structuredContent as Record<
        string,
        unknown
      >;
      assert.ok(briefingStructured.electricity);
      assert.ok(briefingStructured.weatherAir);
      assert.ok(briefingStructured.traffic);
      assert.ok(briefingStructured.culture);
      assert.match(briefingText, /### Fuel/);
      const report = briefingResult.structuredContent as unknown as
        import("../src/types.js").DailyBriefingReport;
      assert.equal(report.fuel?.stations[0]?.brand, "REPSOL");
      assert.equal(report.culture?.filters.fromDate, report.date);
      assert.equal(report.culture?.filters.toDate, report.date);

      // 4. get_renfe_trains
      const trainsResult = await client.callTool({
        name: "get_renfe_trains",
        arguments: { network: "Madrid", line: "C-5", delayed_only: true },
      });
      assert.notEqual(trainsResult.isError, true);
      const trainsText =
        trainsResult.content[0]?.type === "text"
          ? trainsResult.content[0].text
          : "";
      assert.match(trainsText, /# Renfe live trains & delays/);
      assert.match(trainsText, /C5/);
      assert.match(trainsText, /\+3 min delay/);
      assert.ok(trainsResult.structuredContent);
      assert.equal(
        (trainsResult.structuredContent as Record<string, unknown>)
          .totalMatches,
        1,
      );
    } finally {
      await Promise.all([client.close(), mcpServer.close()]);
    }
  });
});

describe("Streamable HTTP transport", () => {
  it("serves GET /health and modern MCP 2026-07-28 POST /mcp server/discover without auth", async () => {
    const config = buildTestHttpConfig();
    const service = new SpainDailyService(config, undefined, createMockFetch());
    config.http.allowedOrigin = loadConfig({}, {
      SPAIN_MCP_ALLOWED_ORIGIN: "https://agent.example",
    }).http.allowedOrigin;
    const httpServer = await startHttpServer(service, config);

    try {
      const baseUrl = getBoundBaseUrl(httpServer);

      const preflight = await fetch(`${baseUrl}/mcp`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://agent.example",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Mcp-Method,Mcp-Name,MCP-Protocol-Version",
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), "https://agent.example");
      const allowed = preflight.headers.get("access-control-allow-headers") ?? "";
      for (const header of ["Mcp-Method", "Mcp-Name", "MCP-Protocol-Version"]) {
        assert.ok(allowed.split(", ").includes(header));
      }
      const denied = await fetch(`${baseUrl}/mcp`, {
        method: "POST", headers: { Origin: "https://other.example" },
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get("access-control-allow-origin"), null);

      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(healthBody.status, "ok");
      assert.equal(healthBody.name, "spain-daily-mcp");
      assert.equal(healthBody.version, "0.4.2");
      assert.equal(healthBody.authEnabled, false);

      const discoverRes = await fetch(
        `${baseUrl}/mcp`,
        buildDiscoverRequestInit(),
      );
      assert.equal(discoverRes.status, 200);
      const discoverText = await discoverRes.text();
      assert.match(discoverText, /spain-daily-mcp/);
    } finally {
      await closeHttpServer(httpServer);
    }
  });

  it("enforces Bearer authentication on POST /mcp while keeping GET /health public", async () => {
    const config = buildTestHttpConfig("secret-token");
    const service = new SpainDailyService(config, undefined, createMockFetch());
    const httpServer = await startHttpServer(service, config);

    try {
      const baseUrl = getBoundBaseUrl(httpServer);

      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(healthBody.authEnabled, true);

      const noAuthRes = await fetch(
        `${baseUrl}/mcp`,
        buildDiscoverRequestInit(),
      );
      assert.equal(noAuthRes.status, 401);
      assert.equal(noAuthRes.headers.get("www-authenticate"), "Bearer");

      const wrongAuthRes = await fetch(
        `${baseUrl}/mcp`,
        buildDiscoverRequestInit("wrong-token"),
      );
      assert.equal(wrongAuthRes.status, 401);
      assert.equal(wrongAuthRes.headers.get("www-authenticate"), "Bearer");

      const validAuthRes = await fetch(
        `${baseUrl}/mcp`,
        buildDiscoverRequestInit("secret-token"),
      );
      assert.equal(validAuthRes.status, 200);
      const discoverText = await validAuthRes.text();
      assert.match(discoverText, /spain-daily-mcp/);
    } finally {
      await closeHttpServer(httpServer);
    }
  });
});

it("skips unscoped traffic and optional sources for a municipality", async () => {
  const service = new SpainDailyService(loadConfig(), undefined, createMockFetch());
  const report = await service.getDailyBriefing({ location: "Alcalá de Henares" });
  assert.equal(report.traffic, undefined);
  assert.equal(report.culture, undefined);
  assert.equal(report.fuel, undefined);
  assert.match(report.warnings.join(" "), /province/);
  const scoped = await service.getDailyBriefing({
    location: "Alcalá de Henares", province: "Madrid",
  });
  assert.equal(scoped.traffic?.filters.province, "Madrid");
});

it("keeps the rest of the briefing when fuel is unavailable", async () => {
  const mock = createMockFetch();
  const service = new SpainDailyService(loadConfig(), undefined, async (input, init) =>
    String(input).includes("ServiciosRESTCarburantes")
      ? new Response(null, { status: 503 })
      : mock(input, init),
  );
  const report = await service.getDailyBriefing({ fuelType: "gasoleoA" });
  assert.equal(report.fuel, undefined);
  assert.ok(report.electricity);
  assert.ok(report.traffic);
  assert.match(report.warnings.join(" "), /MITECO.*503/);
});

it("limits briefing requests to selected modules and preserves partial results", async () => {
  const calls: string[] = [];
  const mock = createMockFetch();
  const service = new SpainDailyService(loadConfig({}, {}), undefined, async (input, init) => {
    calls.push(String(input));
    return mock(input, init);
  });
  const result = await service.getDailyBriefing({modules:["electricity","alerts"]});
  assert.equal(calls.length, 1);
  assert.ok(result.electricity);
  assert.equal(result.traffic, undefined);
  assert.equal(result.weatherAir, undefined);
  assert.match(result.warnings.join(" "), /AEMET_API_KEY/);
});
