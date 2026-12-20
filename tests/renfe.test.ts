import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { TtlCache } from "../src/cache.js";
import { RenfeProvider, formatRenfe } from "../src/providers/renfe.js";

const zip = zipSync({
  "agency.txt": strToU8("agency_id,agency_name\n01,Renfe Cercanias\n"),
  "routes.txt": strToU8(
    "route_id,route_short_name,route_long_name\n10T0001C5,C5,Cercanias 5\n",
  ),
  "stops.txt": strToU8("stop_id,stop_name\n0012,Sol\n"),
  "trips.txt": strToU8("route_id,trip_id\n0007,00042\n"),
});
const payload = {
  entity: [
    {
      id: "notice-a",
      alert: {
        headerText: { translation: [{ text: "Service interruption" }] },
        descriptionText: { translation: [{ text: "Between Sol and Atocha" }] },
        informedEntity: [{ routeId: "10T0001C5", stopId: "12" }],
      },
    },
  ],
};

function fetchMock(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    return url.includes("alerts.json")
      ? new Response(JSON.stringify(payload), { status: 200 })
      : new Response(zip, { status: 200 });
  }) as typeof fetch;
}

test("Renfe resolves padded GTFS references and applies exact filters", async () => {
  const provider = new RenfeProvider(new TtlCache(), fetchMock());
  const report = await provider.getAlerts({
    network: "Madrid",
    line: "C-5",
    station: "Sol",
  });
  assert.equal(report.totalMatches, 1, JSON.stringify(report));
  assert.equal(report.alerts[0]?.routes[0], "C5");
  assert.equal(report.alerts[0]?.stations[0], "Sol");
  assert.match(formatRenfe(report), /Service interruption/);
  assert.equal(
    (await provider.getAlerts({ station: "Atocha" })).totalMatches,
    0,
  );
});

test("Renfe reports feed failures without throwing", async () => {
  const provider = new RenfeProvider(
    new TtlCache(),
    (async () => new Response("", { status: 503 })) as typeof fetch,
  );
  const report = await provider.getAlerts();
  assert.equal(report.alerts.length, 0);
  assert.match(report.warnings[0] ?? "", /unavailable/);
});

test("distinguishes network prefixes and ignores expired notices", async () => {
  const alerts = ["30T0001C5", "40T0001C5", "51T0001C5"].map((routeId, i) => ({
    id: String(i),
    alert: {
      informedEntity: [{ routeId }],
      activePeriod: i === 2 ? [{ end: "1" }] : [],
    },
  }));
  const provider = new RenfeProvider(new TtlCache(), async (input) =>
    String(input).includes(".json")
      ? Response.json({ entity: alerts })
      : new Response(zip),
  );
  assert.equal(
    (await provider.getAlerts({ network: "Sevilla" })).alerts[0].id,
    "0",
  );
  assert.equal(
    (await provider.getAlerts({ network: "Valencia" })).alerts[0].id,
    "1",
  );
  assert.equal((await provider.getAlerts()).totalMatches, 2);
});
