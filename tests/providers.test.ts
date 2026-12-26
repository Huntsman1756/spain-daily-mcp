import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DgtTrafficProvider,
  parseDgtDatex2Xml,
} from "../src/providers/dgt-traffic.js";
import { MadridCultureProvider } from "../src/providers/madrid-culture.js";
import {
  MitecoFuelProvider,
  parseSpanishDecimal,
} from "../src/providers/miteco-fuel.js";
import {
  classifyEuropeanAqi,
  describeWmoWeatherCode,
  OpenMeteoProvider,
} from "../src/providers/open-meteo.js";
import { ReeElectricityProvider } from "../src/providers/ree-electricity.js";

function jsonResponse(data: unknown, status = 200, statusText = "OK"): Response {
  return new Response(JSON.stringify(data), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

function textResponse(
  body: string,
  contentType = "application/xml",
  status = 200,
  statusText = "OK",
): Response {
  return new Response(body, {
    status,
    statusText,
    headers: { "Content-Type": contentType },
  });
}

describe("ReeElectricityProvider", () => {
  it("selects PVPC series id 1001, converts EUR/MWh to EUR/kWh, and computes summary metrics", async () => {
    let requestedUrl = "";
    const mockFetch: typeof fetch = async (input) => {
      requestedUrl = String(input);
      return jsonResponse({
        included: [
          {
            type: "Precio mercado spot diario",
            id: "1002",
            attributes: {
              title: "Mercado Spot",
              values: [
                { value: 999.0, datetime: "2026-05-10T00:00:00.000+02:00" },
                { value: 999.0, datetime: "2026-05-10T01:00:00.000+02:00" },
              ],
            },
          },
          {
            type: "PVPC (€/MWh)",
            id: "1001",
            attributes: {
              title: "Término de facturación de energía activa del PVPC 2.0TD",
              values: [
                { value: 120.5, datetime: "2026-05-10T02:00:00.000+02:00" },
                { value: 80.0, datetime: "2026-05-10T03:00:00.000+02:00" },
                { value: 70.0, datetime: "2026-05-10T04:00:00.000+02:00" },
                { value: 210.4, datetime: "2026-05-10T20:00:00.000+02:00" },
              ],
            },
          },
        ],
      });
    };

    const provider = new ReeElectricityProvider({ fetchFn: mockFetch });
    const report = await provider.getElectricityPrices({
      date: "2026-05-10",
      geo: "peninsular",
    });

    assert.match(requestedUrl, /start_date=2026-05-10T00:00/);
    assert.match(requestedUrl, /end_date=2026-05-10T23:59/);
    assert.equal(report.date, "2026-05-10");
    assert.equal(report.geo, "peninsular");
    assert.equal(report.currency, "EUR");
    assert.equal(report.hourly.length, 4);

    // Check EUR/MWh -> EUR/kWh conversion and ascending hour sort
    assert.equal(report.hourly[0].hour, 2);
    assert.equal(report.hourly[0].priceEurMwh, 120.5);
    assert.equal(report.hourly[0].priceEurKwh, 0.1205);

    assert.equal(report.cheapestHour?.hour, 4);
    assert.equal(report.cheapestHour?.priceEurKwh, 0.07);

    assert.equal(report.mostExpensiveHour?.hour, 20);
    assert.equal(report.mostExpensiveHour?.priceEurKwh, 0.2104);

    // Consecutive 2-hour windows: [2-3] avg (0.1205+0.08)/2 = 0.1003, [3-4] avg (0.08+0.07)/2 = 0.075
    assert.deepEqual(report.best2HourWindow, {
      startHour: 3,
      endHour: 5,
      averageEurKwh: 0.075,
    });

    assert.equal(report.source.provider, "ree-pvpc");
    assert.match(report.source.attribution, /Red Eléctrica de España/i);
  });
});

describe("ReeElectricityProvider unpublished days", () => {
  const noData = {
    errors: [
      { status: "502", description: "No hay datos para los filtros seleccionados." },
    ],
  };
  const providerReturning = (body: unknown, status: number) =>
    new ReeElectricityProvider({
      fetchFn: async () => jsonResponse(body, status, "Bad Gateway"),
    });

  it("explains that a future day is not published yet", async () => {
    for (const provider of [
      providerReturning(noData, 502),
      providerReturning({ included: [] }, 200),
    ]) {
      await assert.rejects(
        () => provider.getElectricityPrices({ date: "2999-01-01" }),
        /2999-01-01 are not published yet.*20:15/,
      );
    }
  });

  it("still reports real outages and errors for past days", async () => {
    await assert.rejects(
      () => providerReturning({}, 502).getElectricityPrices({ date: "2999-01-01" }),
      /HTTP 502/,
    );
    await assert.rejects(
      () => providerReturning(noData, 502).getElectricityPrices({ date: "2026-01-01" }),
      /HTTP 502/,
    );
  });
});

describe("MitecoFuelProvider", () => {
  it("parses Spanish decimal numbers accurately", () => {
    assert.equal(parseSpanishDecimal("1,499"), 1.499);
    assert.equal(parseSpanishDecimal(" 1.625 "), 1.625);
    assert.equal(parseSpanishDecimal("0,000"), null);
    assert.equal(parseSpanishDecimal(""), null);
    assert.equal(parseSpanishDecimal(undefined), null);
    assert.equal(parseSpanishDecimal("N/A"), null);
  });

  it("routes province queries to /FiltroProvincia/28, filters by municipality & postalCode, and sorts ascending", async () => {
    let requestedUrl = "";
    const mockFetch: typeof fetch = async (input) => {
      requestedUrl = String(input);
      return jsonResponse({
        Fecha: "10/05/2026 10:00:00",
        ListaEESSPrecio: [
          {
            IDEESS: "101",
            Rótulo: "CARREFOUR",
            Dirección: "AVDA. DE LA ALBUFERA 100",
            Municipio: "Madrid",
            Provincia: "MADRID",
            IDProvincia: "28",
            "C.P.": "28038",
            Horario: "L-D: 08:00-22:00",
            Latitud: "40,3910",
            "Longitud (WGS84)": "-3,6540",
            "Precio Gasolina 95 E5": "1,549",
          },
          {
            IDEESS: "102",
            Rótulo: "BALLENOIL",
            Dirección: "CALLE VALLECAS 12",
            Municipio: "Madrid",
            Provincia: "MADRID",
            IDProvincia: "28",
            "C.P.": "28038",
            Horario: "L-D: 24H",
            Latitud: "40,3820",
            "Longitud (WGS84)": "-3,6410",
            "Precio Gasolina 95 E5": "1,479",
          },
          {
            IDEESS: "103",
            Rótulo: "REPSOL",
            Dirección: "CTRA. CORUÑA KM 18",
            Municipio: "Las Rozas de Madrid",
            Provincia: "MADRID",
            IDProvincia: "28",
            "C.P.": "28230",
            "Precio Gasolina 95 E5": "1,399",
          },
          {
            IDEESS: "104",
            Rótulo: "CEPSA",
            Dirección: "CALLE SIN PRECIO",
            Municipio: "Madrid",
            Provincia: "MADRID",
            IDProvincia: "28",
            "C.P.": "28038",
            "Precio Gasolina 95 E5": "",
          },
        ],
      });
    };

    const provider = new MitecoFuelProvider({ fetchFn: mockFetch });
    const report = await provider.findCheapestFuel({
      fuelType: "gasolina95",
      province: "Madrid",
      municipality: "Madrid",
      postalCode: "28038",
    });

    assert.ok(requestedUrl.endsWith("/FiltroProvincia/28"));
    assert.equal(report.totalMatches, 2);
    assert.equal(report.stations.length, 2);
    assert.equal(report.stations[0].id, "102");
    assert.equal(report.stations[0].priceEurPerLiter, 1.479);
    assert.equal(report.stations[1].id, "101");
    assert.equal(report.stations[1].priceEurPerLiter, 1.549);
    assert.equal(report.stations[0].latitude, 40.382);
    assert.equal(report.stations[0].longitude, -3.641);
    assert.equal(report.updatedAt, "10/05/2026 10:00:00");
    assert.equal(report.source.provider, "miteco-fuel");
  });

  it("throws a clear error message on HTTP 503", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response("Service Unavailable", {
        status: 503,
        statusText: "Service Unavailable",
      });

    const provider = new MitecoFuelProvider({ fetchFn: mockFetch });
    await assert.rejects(
      () => provider.findCheapestFuel({ province: "Madrid" }),
      /temporarily unavailable \(HTTP 503\)/i,
    );
  });
});

describe("MitecoFuelProvider host fallback", () => {
  const legacyHost = "sedeaplicaciones.minetur.gob.es";
  const currentHost = "energia.serviciosmin.gob.es";

  for (const [failing, working] of [
    [currentHost, legacyHost],
    [legacyHost, currentHost],
  ]) {
    it(`uses ${working} when ${failing} fails`, async () => {
      const hosts: string[] = [];
      const provider = new MitecoFuelProvider({
        baseUrl: `https://${failing}/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres`,
        fetchFn: async (input) => {
          const { host } = new URL(String(input));
          hosts.push(host);
          if (host === failing) throw new TypeError("fetch failed");
          return jsonResponse({ ListaEESSPrecio: [] });
        },
      });
      const report = await provider.findCheapestFuel({ province: "Madrid" });
      assert.deepEqual(hosts, [failing, working]);
      assert.equal(new URL(report.source.sourceUrl ?? "").host, working);
    });
  }

  it("does not send requests elsewhere when a custom endpoint fails", async () => {
    let calls = 0;
    const provider = new MitecoFuelProvider({
      baseUrl: "https://fuel.example/stations",
      fetchFn: async () => {
        calls += 1;
        return new Response("", { status: 503 });
      },
    });
    await assert.rejects(() => provider.findCheapestFuel(), /HTTP 503/);
    assert.equal(calls, 1);
  });
});

describe("DgtTrafficProvider", () => {
  it("lists severe and recent incidents first and roadworks last, before applying the limit", async () => {
    const record = (id: string, cause: string, severity: string, start: string) =>
      `<sit:situationRecord id="${id}"><sit:severity>${severity}</sit:severity><com:overallStartTime>${start}</com:overallStartTime><sit:causeType>${cause}</sit:causeType></sit:situationRecord>`;
    const xml = [
      record("works", "roadMaintenance", "highest", "2023-11-21T18:50:51+01:00"),
      record("unrated", "poorEnvironment", "unknown", "2026-12-23T06:00:00+01:00"),
      record("old", "accident", "highest", "2026-01-01T00:00:00+01:00"),
      record("medium", "obstruction", "medium", "2026-12-23T06:00:00+01:00"),
      record("new", "accident", "highest", "2026-12-23T05:00:00+01:00"),
    ].join("");
    const provider = new DgtTrafficProvider({
      fetchFn: async () => textResponse(`<d2:payload>${xml}</d2:payload>`),
    });
    const all = await provider.getTrafficIncidents();
    assert.deepEqual(
      all.incidents.map(({ id }) => id),
      ["new", "old", "medium", "unrated", "works"],
    );
    assert.equal(all.roadworksMatches, 1);
    const top = await provider.getTrafficIncidents({ limit: 1 });
    assert.equal(top.incidents[0].id, "new");
    assert.equal(top.totalMatches, 5);
  });

  const sampleDatexXml = `<?xml version="1.0" encoding="UTF-8"?>
<d2:payload xmlns:d2="http://datex2.eu/schema/3/d2Payload"
            xmlns:sit="http://datex2.eu/schema/3/situation"
            xmlns:com="http://datex2.eu/schema/3/common"
            xmlns:loc="http://datex2.eu/schema/3/locationReferencing"
            xmlns:lse="http://datex2.eu/schema/3/locationReferencingSpanishExtension">
  <sit:situation id="SIT-1">
    <sit:overallSeverity>high</sit:overallSeverity>
    <sit:situationRecord id="REC-1" xsi:type="sit:MaintenanceWorks">
      <sit:validity>
        <com:validityTimeSpecification>
          <com:overallStartTime>2026-05-10T08:00:00Z</com:overallStartTime>
        </com:validityTimeSpecification>
      </sit:validity>
      <sit:cause>
        <sit:causeType>roadMaintenance</sit:causeType>
        <sit:detailedCauseType>
          <sit:roadMaintenanceType>resurfacingWork</sit:roadMaintenanceType>
        </sit:detailedCauseType>
      </sit:cause>
      <sit:generalPublicComment>
        <sit:comment>
          <com:values>
            <com:value>Obras de asfaltado &amp; corte de carril derecho</com:value>
          </com:values>
        </sit:comment>
      </sit:generalPublicComment>
      <sit:locationReference>
        <loc:supplementaryPositionalDescription>
          <loc:roadInformation>
            <loc:roadName>M-30</loc:roadName>
          </loc:roadInformation>
        </loc:supplementaryPositionalDescription>
        <loc:pointByCoordinates>
          <loc:pointCoordinates>
            <loc:latitude>40.4168</loc:latitude>
            <loc:longitude>-3.7038</loc:longitude>
          </loc:pointCoordinates>
        </loc:pointByCoordinates>
        <lse:province>Madrid</lse:province>
        <lse:municipality>Madrid</lse:municipality>
        <lse:autonomousCommunity>Comunidad de Madrid</lse:autonomousCommunity>
      </sit:locationReference>
    </sit:situationRecord>
  </sit:situation>
  <sit:situation id="SIT-2">
    <sit:situationRecord id="REC-2" xsi:type="sit:Accident">
      <sit:severity>highest</sit:severity>
      <sit:cause>
        <sit:causeType>accident</sit:causeType>
      </sit:cause>
      <sit:locationReference>
        <loc:roadName>AP-7</loc:roadName>
        <lse:province>Valencia</lse:province>
      </sit:locationReference>
    </sit:situationRecord>
  </sit:situation>
</d2:payload>`;

  it("parses DATEX II v3.6 namespaced XML records", () => {
    const records = parseDgtDatex2Xml(sampleDatexXml);
    assert.equal(records.length, 2);

    assert.equal(records[0].id, "REC-1");
    assert.equal(records[0].severity, "high");
    assert.equal(records[0].cause, "roadMaintenance");
    assert.equal(records[0].subCause, "resurfacingWork");
    assert.equal(records[0].road, "M-30");
    assert.equal(records[0].province, "Madrid");
    assert.equal(records[0].latitude, 40.4168);
    assert.equal(records[0].longitude, -3.7038);
    assert.equal(
      records[0].description,
      "Obras de asfaltado & corte de carril derecho",
    );

    assert.equal(records[1].id, "REC-2");
    assert.equal(records[1].severity, "highest");
    assert.equal(records[1].cause, "accident");
    assert.equal(records[1].road, "AP-7");
    assert.equal(records[1].province, "Valencia");
  });

  it("filters incidents by road, province, severity, and cause", async () => {
    const mockFetch: typeof fetch = async () =>
      textResponse(sampleDatexXml, "application/xml");
    const provider = new DgtTrafficProvider({ fetchFn: mockFetch });

    const byRoad = await provider.getTrafficIncidents({ road: "M-30" });
    assert.equal(byRoad.totalMatches, 1);
    assert.equal(byRoad.incidents[0].id, "REC-1");

    const byProvince = await provider.getTrafficIncidents({
      province: "Valencia",
    });
    assert.equal(byProvince.totalMatches, 1);
    assert.equal(byProvince.incidents[0].id, "REC-2");

    const bySeverity = await provider.getTrafficIncidents({
      severity: "highest",
    });
    assert.equal(bySeverity.totalMatches, 1);
    assert.equal(bySeverity.incidents[0].id, "REC-2");

    const bySubCause = await provider.getTrafficIncidents({
      cause: "resurfacingWork",
    });
    assert.equal(bySubCause.totalMatches, 1);
    assert.equal(bySubCause.incidents[0].id, "REC-1");
    assert.equal(bySubCause.source.provider, "dgt-traffic");
  });
});

describe("OpenMeteoProvider", () => {
  it("maps WMO weather codes and classifies European AQI values", () => {
    assert.equal(describeWmoWeatherCode(0), "Clear sky");
    assert.equal(describeWmoWeatherCode(61), "Slight rain");
    assert.equal(describeWmoWeatherCode(999), "Weather code 999");
    assert.equal(describeWmoWeatherCode(undefined), "Unknown");

    assert.equal(classifyEuropeanAqi(15), "Good");
    assert.equal(classifyEuropeanAqi(35), "Fair");
    assert.equal(classifyEuropeanAqi(55), "Moderate");
    assert.equal(classifyEuropeanAqi(75), "Poor");
    assert.equal(classifyEuropeanAqi(95), "Very Poor");
    assert.equal(classifyEuropeanAqi(120), "Extremely Poor");
    assert.equal(classifyEuropeanAqi(null), "Unknown");
  });

  it("prefers ES geocoding match and fetches forecast + air quality/pollen in parallel", async () => {
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);

      if (url.includes("geocoding-api.open-meteo.com")) {
        return jsonResponse({
          results: [
            {
              name: "Toledo",
              latitude: 41.6639,
              longitude: -83.5552,
              country_code: "US",
              country: "United States",
              admin1: "Ohio",
            },
            {
              name: "Toledo",
              latitude: 39.8628,
              longitude: -4.0273,
              country_code: "ES",
              country: "Spain",
              admin1: "Castilla-La Mancha",
            },
          ],
        });
      }

      if (url.includes("air-quality-api.open-meteo.com")) {
        return jsonResponse({
          current: {
            european_aqi: 24,
            pm2_5: 8.4,
            pm10: 14.2,
            uv_index: 5.1,
            grass_pollen: 12,
            olive_pollen: 35,
            birch_pollen: 0,
            ragweed_pollen: 0,
            alder_pollen: 1,
            mugwort_pollen: 2,
          },
        });
      }

      return jsonResponse({
        latitude: 39.8628,
        longitude: -4.0273,
        timezone: "Europe/Madrid",
        current: {
          time: "2026-05-10T12:00",
          temperature_2m: 23.4,
          apparent_temperature: 22.8,
          relative_humidity_2m: 42,
          wind_speed_10m: 11.5,
          weather_code: 1,
        },
        daily: {
          time: ["2026-05-10"],
          weather_code: [1],
          temperature_2m_min: [12.0],
          temperature_2m_max: [25.5],
          precipitation_probability_max: [10],
          uv_index_max: [7.2],
        },
      });
    };

    const provider = new OpenMeteoProvider({ fetchFn: mockFetch });
    const report = await provider.getWeatherAndAirQuality({
      location: "Toledo",
      days: 1,
    });

    assert.equal(calledUrls.length, 3);
    assert.equal(report.location.country, "Spain");
    assert.equal(report.location.latitude, 39.8628);
    assert.equal(report.location.longitude, -4.0273);
    assert.equal(report.current.weatherSummary, "Mainly clear");
    assert.equal(report.current.temperatureC, 23.4);
    assert.equal(report.daily.length, 1);
    assert.equal(report.airQuality?.europeanAqi, 24);
    assert.equal(report.airQuality?.aqiCategory, "Fair");
    assert.equal(report.airQuality?.pollen.olive, 35);
    assert.equal(report.warnings.length, 0);
    assert.equal(report.sources.length, 3);
  });

  it("returns forecast with a warning when air quality endpoint fails", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("air-quality-api.open-meteo.com")) {
        return new Response("Upstream error", {
          status: 502,
          statusText: "Bad Gateway",
        });
      }
      return jsonResponse({
        latitude: 40.4168,
        longitude: -3.7038,
        timezone: "Europe/Madrid",
        current: {
          temperature_2m: 20,
          weather_code: 0,
        },
        daily: {
          time: ["2026-05-10"],
          weather_code: [0],
          temperature_2m_min: [11],
          temperature_2m_max: [22],
          precipitation_probability_max: [0],
          uv_index_max: [6],
        },
      });
    };

    const provider = new OpenMeteoProvider({ fetchFn: mockFetch });
    const report = await provider.getWeatherAndAirQuality({
      location: "Madrid",
      latitude: 40.4168,
      longitude: -3.7038,
    });

    assert.equal(report.current.weatherSummary, "Clear sky");
    assert.equal(report.airQuality, null);
    assert.equal(report.warnings.length, 1);
    assert.match(report.warnings[0], /Air quality data unavailable/i);
    assert.equal(report.sources.length, 1);
  });
});

describe("MadridCultureProvider", () => {
  const sampleJsonLd = {
    "@graph": [
      {
        id: "1",
        title: "Concierto de Música Clásica",
        free: 1,
        dtstart: "2026-05-10 19:00:00.0",
        dtend: "2026-05-10 21:00:00.0",
        time: "19:00",
        "event-location": "Teatro Real",
        description: "Recital gratuito de primavera en el corazón de Madrid.",
        link: "https://datos.madrid.es/evento/1",
        address: {
          area: { "street-address": "Plaza de Isabel II, s/n" },
          district: {
            "@id": "https://datos.madrid.es/egob/kos/Provincia/Madrid/Municipio/Madrid/Distrito/Centro",
          },
        },
      },
      {
        id: "2",
        title: "Exposición de Fotografía",
        free: 0,
        price: "8 euros",
        dtstart: "2026-05-01 10:00:00.0",
        dtend: "2026-05-20 20:00:00.0",
        "event-location": "CaixaForum",
        description: "Muestra contemporánea",
        address: {
          district: {
            "@id": "https://datos.madrid.es/egob/kos/Provincia/Madrid/Municipio/Madrid/Distrito/Arganzuela",
          },
        },
      },
      {
        id: "3",
        title: "Taller Infantil al Aire Libre",
        free: 1,
        dtstart: "2026-06-01 11:00:00.0",
        dtend: "2026-06-02 13:00:00.0",
        "event-location": "Parque del Retiro",
        description: "Actividades para familias",
        address: {
          district: {
            "@id": "https://datos.madrid.es/egob/kos/Provincia/Madrid/Municipio/Madrid/Distrito/Retiro",
          },
        },
      },
    ],
  };

  it("filters events by freeOnly, accent-insensitive query, district, and date range", async () => {
    const mockFetch: typeof fetch = async () => jsonResponse(sampleJsonLd);
    const provider = new MadridCultureProvider({ fetchFn: mockFetch });

    const freeEvents = await provider.searchCulturalEvents({ freeOnly: true });
    assert.equal(freeEvents.totalMatches, 2);
    assert.deepEqual(
      freeEvents.events.map((e) => e.id),
      ["1", "3"],
    );

    const accentQuery = await provider.searchCulturalEvents({
      query: "musica",
    });
    assert.equal(accentQuery.totalMatches, 1);
    assert.equal(accentQuery.events[0].id, "1");

    const byDistrict = await provider.searchCulturalEvents({
      district: "arganzuela",
    });
    assert.equal(byDistrict.totalMatches, 1);
    assert.equal(byDistrict.events[0].id, "2");
    assert.equal(byDistrict.events[0].district, "Arganzuela");

    const byDateRange = await provider.searchCulturalEvents({
      fromDate: "2026-05-05",
      toDate: "2026-05-15",
    });
    assert.equal(byDateRange.totalMatches, 2);
    assert.deepEqual(
      byDateRange.events.map((e) => e.id),
      ["1", "2"],
    );
    assert.equal(byDateRange.source.provider, "madrid-culture");
  });
});
