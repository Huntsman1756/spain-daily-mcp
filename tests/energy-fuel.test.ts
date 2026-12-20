import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppConfigSchema } from "../src/config.js";
import { SpainDailyService } from "../src/service.js";

const config = AppConfigSchema.parse({});
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
const ree = (values: Array<{ datetime: string; value: number }>) => ({
  included: [{ id: "1001", attributes: { title: "PVPC", values } }],
});
const station = (id: string, lat: string, lon: string, price: string) => ({
  IDEESS: id,
  Rótulo: id,
  Dirección: "Test",
  Provincia: "Madrid",
  Municipio: "Madrid",
  "C.P.": "28001",
  Latitud: lat,
  "Longitud (WGS84)": lon,
  "Precio Gasolina 95 E5": price,
});

describe("SpainDailyService energy and fuel options", () => {
  it("returns only contiguous requested electricity windows and estimates consumption cost", async () => {
    const fetchFn: typeof fetch = async () =>
      json(
        ree([
          { datetime: "2026-01-01T00:00:00+01:00", value: 100 },
          { datetime: "2026-01-01T01:00:00+01:00", value: 200 },
          { datetime: "2026-01-01T02:00:00+01:00", value: 300 },
          { datetime: "2026-01-01T03:00:00+01:00", value: 400 },
        ]),
      );
    const report = await new SpainDailyService(
      config,
      undefined,
      fetchFn,
    ).getElectricityPrices({
      date: "2026-01-01",
      durationHours: 2,
      consumptionKwh: 10,
    });
    assert.equal(report.requestedWindow?.durationHours, 2);
    assert.equal(report.requestedWindow?.estimatedCostEur, 1.5);
    assert.equal(report.requestedWindow?.start, "2026-01-01T00:00:00+01:00");
  });

  it("treats the DST skipped local hour as contiguous elapsed time", async () => {
    const fetchFn: typeof fetch = async () =>
      json(
        ree([
          { datetime: "2026-03-29T00:00:00+01:00", value: 100 },
          { datetime: "2026-03-29T01:00:00+01:00", value: 200 },
          { datetime: "2026-03-29T03:00:00+02:00", value: 300 },
        ]),
      );
    const report = await new SpainDailyService(
      config,
      undefined,
      fetchFn,
    ).getElectricityPrices({ date: "2026-03-29", durationHours: 3 });
    assert.equal(report.requestedWindow?.durationHours, 3);
    assert.equal(
      report.requestedWindow?.lastHourStart,
      "2026-03-29T03:00:00+02:00",
    );
  });

  it("returns null for sparse electricity data without a contiguous window", async () => {
    const fetchFn: typeof fetch = async () =>
      json(
        ree([
          { datetime: "2026-01-01T00:00:00+01:00", value: 100 },
          { datetime: "2026-01-01T02:00:00+01:00", value: 200 },
        ]),
      );
    const report = await new SpainDailyService(
      config,
      undefined,
      fetchFn,
    ).getElectricityPrices({ date: "2026-01-01", durationHours: 2 });
    assert.equal(report.requestedWindow, null);
  });

  it("applies radius and sorts by distance or price before applying the limit", async () => {
    const fetchFn: typeof fetch = async () =>
      json({
        ListaEESSPrecio: [
          station("near-expensive", "40,5000", "-3,5000", "1,80"),
          station("mid-price", "40,5100", "-3,5000", "1,50"),
          station("far-cheap", "41,0000", "-3,5000", "1,00"),
        ],
      });
    const service = new SpainDailyService(config, undefined, fetchFn);
    const nearest = await service.findCheapestFuel({
      latitude: 40.5,
      longitude: -3.5,
      radiusKm: 20,
      sortBy: "distance",
      limit: 1,
    });
    assert.equal(nearest.totalMatches, 2);
    assert.equal(nearest.stations[0].id, "near-expensive");
    const cheapest = await service.findCheapestFuel({
      latitude: 40.5,
      longitude: -3.5,
      radiusKm: 20,
      sortBy: "price",
      limit: 1,
    });
    assert.equal(cheapest.stations[0].id, "mid-price");
  });

  it("rejects a missing coordinate and never sends supplied coordinates upstream", async () => {
    const urls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      urls.push(String(input));
      return json({
        ListaEESSPrecio: [station("one", "40,5", "-3,5", "1,50")],
      });
    };
    const service = new SpainDailyService(config, undefined, fetchFn);
    await assert.rejects(
      () => service.findCheapestFuel({ latitude: 40.5 }),
      /both latitude and longitude/,
    );
    await service.findCheapestFuel({
      latitude: 40.5,
      longitude: -3.5,
      radiusKm: 5,
    });
    assert.equal(urls.length, 1);
    assert.doesNotMatch(urls[0], /40\.5|-3\.5|latitude|longitude/i);
  });
});
