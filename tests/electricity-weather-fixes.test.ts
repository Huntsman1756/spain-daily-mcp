import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppConfigSchema } from "../src/config.js";
import { SpainDailyService } from "../src/service.js";

const config = AppConfigSchema.parse({});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const ree = (values: Array<{ datetime: string; value: number }>) => ({
  included: [{ id: "1001", attributes: { title: "PVPC", values } }],
});
const serviceWith = (fetchFn: typeof fetch) =>
  new SpainDailyService(config, undefined, fetchFn);

describe("weather cache TTL", () => {
  it("retries a partial report after 60 s and keeps full reports for the full TTL", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 0 });
    let airQualityUp = false;
    let calls = 0;
    const service = serviceWith(async (input) => {
      calls += 1;
      if (!String(input).includes("air-quality")) return json({});
      return airQualityUp ? json({ current: {} }) : json({}, 502);
    });
    const get = () =>
      service.getWeatherAndAirQuality({ latitude: 40, longitude: -3 });

    assert.equal((await get()).airQuality, null);
    airQualityUp = true;
    t.mock.timers.tick(59_000);
    assert.equal((await get()).airQuality, null);
    assert.equal(calls, 2);

    t.mock.timers.tick(1_000);
    assert.notEqual((await get()).airQuality, null);
    assert.equal(calls, 4);

    t.mock.timers.tick((config.cache.weatherTtlSeconds - 1) * 1000);
    await get();
    assert.equal(calls, 4);
  });
});

describe("electricity without usable prices", () => {
  it("throws for a past day or today and does not cache the failure", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-05-10T12:00:00Z"),
    });
    for (const date of ["2026-05-09", "2026-05-10"]) {
      let published = false;
      const service = serviceWith(async () =>
        json(
          ree(published ? [{ datetime: `${date}T00:00:00+02:00`, value: 0 }] : []),
        ),
      );

      await assert.rejects(() => service.getElectricityPrices({ date }), {
        message: `REE returned no PVPC prices for ${date}. Try again later.`,
      });
      published = true;
      const report = await service.getElectricityPrices({ date });
      assert.equal(report.averageEurKwh, 0);
      assert.equal(report.cheapestHour?.priceEurMwh, 0);
    }
  });

  it("accepts negative prices", async () => {
    const service = serviceWith(async () =>
      json(ree([{ datetime: "2026-01-01T00:00:00+01:00", value: -5 }])),
    );
    const report = await service.getElectricityPrices({ date: "2026-01-01" });
    assert.equal(report.averageEurKwh, -0.005);
  });
});

describe("electricity geo", () => {
  it("maps peninsular aliases to one cache entry and rejects other zones before fetching", async () => {
    let calls = 0;
    const service = serviceWith(async () => {
      calls += 1;
      return json(ree([{ datetime: "2026-01-01T00:00:00+01:00", value: 100 }]));
    });
    const date = "2026-01-01";

    for (const geo of ["canarias", "Baleares", "Ceuta", "melilla"]) {
      await assert.rejects(
        () => service.getElectricityPrices({ date, geo }),
        /Only peninsular PVPC prices are available/,
      );
    }
    assert.equal(calls, 0);

    for (const geo of [
      undefined,
      "Peninsular",
      "peninsula",
      "PENÍNSULA",
      " España  Peninsular ",
    ]) {
      const report = await service.getElectricityPrices({ date, geo });
      assert.equal(report.geo, "peninsular");
    }
    assert.equal(calls, 1);
  });
});
