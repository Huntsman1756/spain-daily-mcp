import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppConfigSchema } from "../src/config.js";
import { DgtTrafficProvider } from "../src/providers/dgt-traffic.js";
import { MadridCultureProvider } from "../src/providers/madrid-culture.js";
import { MitecoFuelProvider } from "../src/providers/miteco-fuel.js";
import { SpainDailyService } from "../src/service.js";

const config = AppConfigSchema.parse({});
const reply = (body: unknown) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body));

const traffic = (body: string) =>
  new DgtTrafficProvider({ fetchFn: async () => reply(body) });

const station = (municipality: string, price = "1,500") => ({
  IDEESS: municipality,
  Municipio: municipality,
  Provincia: "MADRID",
  IDProvincia: "28",
  "Precio Gasolina 95 E5": price,
});
const fuel = (...stations: ReturnType<typeof station>[]) =>
  new MitecoFuelProvider({
    fetchFn: async () => reply({ ResultadoConsulta: "OK", ListaEESSPrecio: stations }),
  });
const municipalities = async (provider: MitecoFuelProvider, municipality: string) =>
  (await provider.findCheapestFuel({ municipality })).stations.map((s) => s.municipality);

describe("DGT road filter", () => {
  const roads = ["A-1", "A-15", "A-11", "CA-183", "Ma-11", "A-1604"];
  const xml = `<?xml version="1.0"?><d2:payload>${roads
    .map((road) => `<sit:situationRecord id="${road}"><loc:roadName>${road}</loc:roadName></sit:situationRecord>`)
    .join("")}</d2:payload>`;

  for (const road of ["A-1", "a1", "A 1"]) {
    it(`matches only A-1 for "${road}"`, async () => {
      const report = await traffic(xml).getTrafficIncidents({ road });
      assert.deepEqual(report.incidents.map((i) => i.road), ["A-1"]);
    });
  }
});

describe("MITECO municipality filter", () => {
  it("prefers the exact municipality over names containing it", async () => {
    const provider = fuel(station("Humanes de Madrid"), station("Rivas-Vaciamadrid"), station("Madrid"));
    const report = await provider.findCheapestFuel({ municipality: "madrid" });
    assert.deepEqual(report.stations.map((s) => s.municipality), ["Madrid"]);
    assert.equal(report.warnings, undefined);
  });

  it("accepts the article before or after the name", async () => {
    const provider = fuel(
      station("Rozas de Madrid (Las)"),
      station("Coruña (A)"),
      station("Hospitalet de Llobregat (L')"),
    );
    assert.deepEqual(await municipalities(provider, "Las Rozas de Madrid"), ["Rozas de Madrid (Las)"]);
    assert.deepEqual(await municipalities(provider, "A Coruña"), ["Coruña (A)"]);
    assert.deepEqual(await municipalities(provider, "L'Hospitalet de Llobregat"), ["Hospitalet de Llobregat (L')"]);
  });

  it("matches either part of a bilingual name", async () => {
    const provider = fuel(station("Alicante/Alacant"), station("San Vicente de Alicante"));
    for (const name of ["Alicante", "Alacant"]) {
      assert.deepEqual(await municipalities(provider, name), ["Alicante/Alacant"]);
    }
  });

  it("finds short names listed with a trailing article, with a warning", async () => {
    const provider = fuel(
      station("Rozas de Madrid (Las)"),
      station("Rozas de Puerto Real"),
      station("Coruña (A)"),
      station("Madrid"),
    );
    for (const [asked, official] of [
      ["Las Rozas", "Rozas de Madrid (Las)"],
      ["La Coruña", "Coruña (A)"],
    ]) {
      const report = await provider.findCheapestFuel({ municipality: asked });
      assert.deepEqual(report.stations.map((s) => s.municipality), [official]);
      assert.match(report.warnings?.[0] ?? "", /partial matches/);
    }
    assert.deepEqual(await municipalities(provider, "La Nada"), []);
  });

  it("falls back to partial names with a warning", async () => {
    const report = await fuel(station("Humanes de Madrid")).findCheapestFuel({ municipality: "Humanes" });
    assert.equal(report.totalMatches, 1);
    assert.match(report.warnings?.[0] ?? "", /"Humanes".*Humanes de Madrid/);
  });

  it("does not switch town when the exact one does not sell the fuel", async () => {
    const provider = fuel(station("Madrid", ""), station("Humanes de Madrid"));
    const report = await provider.findCheapestFuel({ municipality: "Madrid" });
    assert.equal(report.totalMatches, 0);
    assert.equal(report.warnings, undefined);
  });
});

describe("invalid HTTP 200 payloads", () => {
  for (const [name, body] of [
    ["an HTML page", "<!DOCTYPE html><html><body>Maintenance</body></html>"],
    ["an empty body", ""],
    ["a truncated document", "<d2:payload><sit:situation>"],
  ]) {
    it(`rejects ${name} from DGT`, async () => {
      await assert.rejects(() => traffic(body).getTrafficIncidents(), /invalid response/);
    });
  }

  it("accepts a DATEX II document with no incidents", async () => {
    const report = await traffic('<?xml version="1.0"?><d2:payload xmlns:d2="x"></d2:payload>').getTrafficIncidents();
    assert.equal(report.totalMatches, 0);
  });

  for (const [name, body] of [
    ["no station list", {}],
    ["a failed query result", { ResultadoConsulta: "ERROR", ListaEESSPrecio: [] }],
    ["an HTML page", "<html></html>"],
  ] as const) {
    it(`tries the other MITECO host, then fails, on ${name}`, async () => {
      let calls = 0;
      const provider = new MitecoFuelProvider({
        fetchFn: async () => {
          calls += 1;
          return reply(body);
        },
      });
      await assert.rejects(() => provider.findCheapestFuel(), /invalid response/);
      assert.equal(calls, 2);
    });
  }

  for (const body of [{}, "<html></html>"]) {
    it(`rejects Madrid culture payload ${JSON.stringify(body)}`, async () => {
      const provider = new MadridCultureProvider({ fetchFn: async () => reply(body) });
      await assert.rejects(() => provider.searchCulturalEvents(), /invalid JSON payload/);
    });
  }
});

describe("cultural events without dates", () => {
  const fetchFn: typeof fetch = async () =>
    reply({
      "@graph": [
        { id: "ended", dtstart: "2026-01-01", dtend: "2026-01-02" },
        { id: "running", dtstart: "2026-01-01", dtend: "2999-01-01" },
      ],
    });
  const ids = async (options?: { toDate?: string }) =>
    (await new SpainDailyService(config, undefined, fetchFn).searchCulturalEvents(options))
      .events.map((e) => e.id);

  it("starts today, but leaves explicit dates alone", async () => {
    assert.deepEqual(await ids(), ["running"]);
    assert.deepEqual(await ids({ toDate: "2026-01-31" }), ["ended", "running"]);
  });

  it("does not serve yesterday's cached result after midnight", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-05-10T12:00:00Z") });
    const service = new SpainDailyService(
      { ...config, cache: { ...config.cache, cultureTtlSeconds: 172_800 } },
      undefined,
      fetchFn,
    );
    assert.equal((await service.searchCulturalEvents()).filters.fromDate, "2026-05-10");
    t.mock.timers.setTime(Date.parse("2026-05-11T12:00:00Z"));
    assert.equal((await service.searchCulturalEvents()).filters.fromDate, "2026-05-11");
  });
});
