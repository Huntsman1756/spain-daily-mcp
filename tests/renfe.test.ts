import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { TtlCache } from "../src/cache.js";
import {
  RenfeProvider,
  TRIP_UPDATES_URL,
  formatRenfe,
  formatRenfeTrains,
} from "../src/providers/renfe.js";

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

const trainsZip = zipSync({
  "agency.txt": strToU8("agency_id,agency_name\n01,Renfe Cercanias\n"),
  "routes.txt": strToU8(
    [
      "route_id,route_short_name,route_long_name",
      "10T0001C5,C5,Atocha - Humanes",
      "51T0002R2,R2,Castelldefels - Barcelona Sants",
      "30T0001C1,C1,Lora - Sevilla Santa Justa",
    ].join("\n") + "\n",
  ),
  "stops.txt": strToU8(
    [
      "stop_id,stop_name",
      "0012,Sol",
      "0013,Atocha",
      "0020,Estación de Sants",
      "0030,Sevilla Santa Justa",
    ].join("\n") + "\n",
  ),
  "trips.txt": strToU8(
    [
      "route_id,trip_id",
      "10T0001C5,00042",
      "51T0002R2,00099",
      "30T0001C1,00105",
    ].join("\n") + "\n",
  ),
});

// Clock for the fixed trip timestamps below (2024-05-10T09:55:00Z).
const FIXTURE_NOW = 1715334900_000;

const trainsPayload = {
  entity: [
    {
      id: "tu-bcn",
      tripUpdate: {
        trip: {
          tripId: "00099",
          scheduleRelationship: "SCHEDULED",
        },
        delay: 0,
        stopTimeUpdate: [
          {
            stopId: "20",
            arrival: { time: "1715335200", delay: 0 }, // 2024-05-10T10:00:00Z -> 12:00:00 Europe/Madrid
            departure: { time: 1715335260, delay: 0 },
          },
        ],
      },
    },
    {
      id: "tu-mad",
      tripUpdate: {
        trip: {
          tripId: "42", // unpadded, matches 00042 in trips.txt
          scheduleRelationship: "SCHEDULED",
          wheelchairAccessible: "WHEELCHAIR_ACCESSIBLE",
        },
        stopTimeUpdate: [
          {
            stopId: "0012",
            arrival: { time: 1715334900, delay: 185 }, // 2024-05-10T09:55:00Z -> 11:55:00 Europe/Madrid, +3 min
          },
          {
            stopId: "13",
            departure: { time: 1715335500, delay: 240 },
          },
        ],
      },
    },
    {
      id: "tu-sev-canceled",
      tripUpdate: {
        trip: {
          tripId: "00105",
          routeId: "30T0001C1",
          scheduleRelationship: "CANCELED",
        },
        stopTimeUpdate: [],
      },
    },
  ],
};

function trainsFetchMock(customUrl?: string): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (customUrl ? url === customUrl : url.includes("trip_updates.json")) {
      return Response.json(trainsPayload);
    }
    return new Response(trainsZip, { status: 200 });
  }) as typeof fetch;
}

test("getTrains resolves padded trip/stop IDs, sorts by earliest stop, and formats local times", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: FIXTURE_NOW });
  const provider = new RenfeProvider(new TtlCache(), trainsFetchMock());
  const report = await provider.getTrains();

  assert.equal(report.totalMatches, 3);
  assert.equal(report.source.sourceUrl, TRIP_UPDATES_URL);
  assert.equal(report.warnings.length, 0);

  // Earliest stop is tu-mad (09:55Z), then tu-bcn (10:00Z), then tu-sev-canceled (no stops -> Infinity)
  assert.equal(report.trains[0]?.tripId, "42");
  assert.equal(report.trains[0]?.network, "Madrid");
  assert.equal(report.trains[0]?.line, "C5");
  assert.equal(report.trains[0]?.routeName, "Atocha - Humanes");
  assert.equal(report.trains[0]?.delayMinutes, 3);
  assert.equal(report.trains[0]?.wheelchairAccessible, "WHEELCHAIR_ACCESSIBLE");
  assert.equal(report.trains[0]?.stops[0]?.stationName, "Sol");
  assert.equal(
    report.trains[0]?.stops[0]?.arrivalTimeUtc,
    "2024-05-10T09:55:00.000Z",
  );
  assert.equal(
    report.trains[0]?.stops[0]?.arrivalLocal,
    "2024-05-10 11:55:00",
  );

  // Explicit 0 delay is preserved on tu-bcn
  assert.equal(report.trains[1]?.tripId, "00099");
  assert.equal(report.trains[1]?.network, "Barcelona");
  assert.equal(report.trains[1]?.delayMinutes, 0);
  assert.equal(
    report.trains[1]?.stops[0]?.arrivalLocal,
    "2024-05-10 12:00:00",
  );

  // Custom timezone formatting (Atlantic/Canary = UTC+1 in May)
  const canaryReport = await provider.getTrains({
    network: "Barcelona",
    timezone: "Atlantic/Canary",
  });
  assert.equal(
    canaryReport.trains[0]?.stops[0]?.arrivalLocal,
    "2024-05-10 11:00:00",
  );

  const md = formatRenfeTrains(report);
  assert.match(md, /# Renfe live trains & delays/);
  assert.match(md, /\*\*C5 \(Atocha - Humanes\)\*\* — Madrid/);
  assert.match(md, /\+3 min delay/);
  assert.match(md, /CANCELED/);
  assert.match(md, /Sol @ 2024-05-10 11:55:00/);
  assert.match(md, /CC BY 4\.0/);
});

test("getTrains filters by network, line, station substring (stops or routeName), delayedOnly, and limit", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: FIXTURE_NOW });
  const customUrl = "https://example.test/custom_trip_updates.json";
  const provider = new RenfeProvider(
    new TtlCache(),
    trainsFetchMock(customUrl),
    { tripUpdatesUrl: customUrl },
  );

  // Line filter normalized (C-5 -> C5)
  const byLine = await provider.getTrains({ line: "C-5" });
  assert.equal(byLine.totalMatches, 1);
  assert.equal(byLine.trains[0]?.network, "Madrid");
  assert.equal(byLine.source.sourceUrl, customUrl);

  // Station substring against stop stationName (accent-insensitive)
  const byStopName = await provider.getTrains({ station: "estacion de sants" });
  assert.equal(byStopName.totalMatches, 1);
  assert.equal(byStopName.trains[0]?.network, "Barcelona");

  // Station substring against routeName
  const byRouteName = await provider.getTrains({ station: "Humanes" });
  assert.equal(byRouteName.totalMatches, 1);
  assert.equal(byRouteName.trains[0]?.line, "C5");

  // delayedOnly includes delayed (>0) and CANCELED, excludes 0 delay
  const delayed = await provider.getTrains({ delayedOnly: true });
  assert.equal(delayed.totalMatches, 2);
  assert.deepEqual(
    delayed.trains.map((t) => t.tripId),
    ["42", "00105"],
  );

  // Limit clamp
  const limited = await provider.getTrains({ limit: 1 });
  assert.equal(limited.totalMatches, 3);
  assert.equal(limited.trains.length, 1);
});

test("getTrains reports feed failures gracefully without throwing", async () => {
  const provider = new RenfeProvider(
    new TtlCache(),
    (async () => new Response("", { status: 503 })) as typeof fetch,
  );
  const report = await provider.getTrains();
  assert.equal(report.trains.length, 0);
  assert.equal(report.totalMatches, 0);
  assert.match(report.warnings[0] ?? "", /unavailable/);
  assert.match(formatRenfeTrains(report), /Warning:.*unavailable/);
});

function alertsProvider(
  informed: Array<Array<Record<string, string>>>,
  staticZip = zip,
): RenfeProvider {
  const entity = informed.map((informedEntity, i) => ({
    id: String(i),
    alert: { informedEntity },
  }));
  return new RenfeProvider(new TtlCache(), async (input) =>
    String(input).includes(".json")
      ? Response.json({ entity })
      : new Response(staticZip),
  );
}

test("getAlerts assigns stop-only alerts to every network of the stop", async () => {
  // 18005 is Pirámides (Madrid); 5753 is shared by León and Bilbao.
  const provider = alertsProvider([
    [{ stopId: "018005" }],
    [{ stopId: "5753" }],
    [{ stopId: "999999" }],
  ]);
  const madrid = await provider.getAlerts({ network: "Madrid" });
  assert.deepEqual(madrid.alerts.map((a) => a.id), ["0"]);
  assert.equal(madrid.alerts[0]?.network, "Madrid");
  for (const network of ["León", "Bilbao"]) {
    const report = await provider.getAlerts({ network });
    assert.deepEqual(report.alerts.map((a) => a.id), ["1"]);
    assert.equal(report.alerts[0]?.network, "León, Bilbao");
  }
  const all = await provider.getAlerts();
  assert.equal(all.alerts[2]?.network, undefined);
});

test("getAlerts prefers the route network over a shared stop", async () => {
  const provider = alertsProvider([[{ routeId: "60T0001C1", stopId: "5753" }]]);
  assert.equal((await provider.getAlerts({ network: "León" })).totalMatches, 0);
});

test("getAlerts resolves padded and three-digit routes and shows the network name", async () => {
  const staticZip = zipSync({
    "agency.txt": strToU8("agency_id,agency_name\n01,Renfe Cercanias\n"),
    "routes.txt": strToU8(
      "route_id,route_short_name,agency_id\n00100T0001C9,C9,01\n",
    ),
  });
  const provider = alertsProvider([[{ routeId: "00100T0001C9" }]], staticZip);
  for (const network of ["Madrid", "Renfe Cercanias", "1"]) {
    const report = await provider.getAlerts({ network });
    assert.equal(report.totalMatches, 1, network);
    assert.equal(report.alerts[0]?.network, "Madrid");
    assert.deepEqual(report.alerts[0]?.routes, ["C9"]);
  }
});

test("getAlerts warns about unassignable alerts only when filtering by network", async () => {
  const provider = alertsProvider([
    [{ stopId: "18005" }],
    [{ stopId: "999999" }],
    [{ routeId: "99X" }],
    [{ routeId: "51T0001R1" }],
  ]);
  const filtered = await provider.getAlerts({ network: "Madrid" });
  assert.match(filtered.warnings.join(), /^2 alert\(s\) could not be assigned/);
  assert.match(formatRenfe(filtered), /Warning: 2 alert/);
  assert.deepEqual((await provider.getAlerts()).warnings, []);
});

test("getTrains drops trains whose latest stop time is over 10 minutes old", async (t) => {
  const now = 1715334900;
  t.mock.timers.enable({ apis: ["Date"], now: now * 1000 });
  const train = (tripId: string, ...times: number[]) => ({
    id: tripId,
    tripUpdate: {
      trip: { tripId },
      stopTimeUpdate: times.map((time) => ({ departure: { time } })),
    },
  });
  const entity = [
    train("stale", now - 3600, now - 601),
    train("recent", now - 600),
    train("running", now - 3600, now + 60),
    train("untimed"),
  ];
  const provider = new RenfeProvider(new TtlCache(), async (input) =>
    String(input).includes(".json")
      ? Response.json({ entity })
      : new Response(trainsZip),
  );
  const report = await provider.getTrains();
  assert.deepEqual(
    report.trains.map((tr) => tr.tripId),
    ["running", "recent", "untimed"],
  );
  assert.equal(report.totalMatches, 3);
});
