// Regenerate src/providers/renfe-stop-networks.ts from the Renfe static GTFS.
// Usage (from the repository root): node scripts/generate-renfe-stop-networks.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { parse } from "csv-parse/sync";

const ZIP_URL =
  "https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip";
const source = (name) => new URL(`../src/providers/${name}`, import.meta.url);

const block = readFileSync(source("renfe.ts"), "utf8").match(
  /const NETWORK_PREFIXES[^{]*\{([^}]*)\}/,
)?.[1];
const known = new Set([...(block ?? "").matchAll(/"(\d+)":/g)].map((m) => m[1]));
if (!known.size) throw new Error("NETWORK_PREFIXES not found in renfe.ts");

const response = await fetch(ZIP_URL, { signal: AbortSignal.timeout(300_000) });
if (!response.ok) throw new Error(`Download failed (${response.status})`);
const zip = unzipSync(new Uint8Array(await response.arrayBuffer()), {
  filter: (file) => /(?:^|\/)(?:trips|stop_times)\.txt$/i.test(file.name),
});
const read = (name) => {
  const key = Object.keys(zip).find((path) => path.endsWith(name));
  if (!key) throw new Error(`${name} missing from the GTFS zip`);
  return new TextDecoder().decode(zip[key]);
};

const trips = new Map(
  parse(read("trips.txt"), {
    columns: true,
    trim: true,
    bom: true,
    skip_empty_lines: true,
  }).map((row) => [row.trip_id, row.route_id]),
);

// stop_times.txt is very large and unquoted: scan it line by line.
const stopTimes = read("stop_times.txt");
let start = stopTimes.indexOf("\n") + 1;
const header = stopTimes
  .slice(0, start)
  .split(",")
  .map((column) => column.trim());
const tripColumn = header.indexOf("trip_id");
const stopColumn = header.indexOf("stop_id");
if (tripColumn < 0 || stopColumn < 0)
  throw new Error("Unexpected stop_times.txt header");

const networks = new Map();
const unknown = new Set();
while (start < stopTimes.length) {
  let end = stopTimes.indexOf("\n", start);
  if (end < 0) end = stopTimes.length;
  const columns = stopTimes.slice(start, end).split(",");
  start = end + 1;
  const routeId = trips.get(columns[tripColumn]?.trim());
  const stopId = columns[stopColumn]?.trim().replace(/^0+/, "");
  if (!routeId || !stopId) continue;
  const digits = routeId.match(/^\d{2,3}/)?.[0] ?? "";
  const prefix = [digits, digits.slice(0, 2)].find((p) => known.has(p));
  if (!prefix) {
    unknown.add(digits.slice(0, 2) || routeId);
    continue;
  }
  if (!networks.has(prefix)) networks.set(prefix, new Set());
  networks.get(prefix).add(stopId);
}
if (!networks.size) throw new Error("No stop networks found");

const byNumber = (a, b) => a.localeCompare(b, "en", { numeric: true });
const rows = [...networks]
  .sort(([a], [b]) => byNumber(a, b))
  .map(
    ([prefix, stops]) =>
      `  "${prefix}": "${[...stops].sort(byNumber).join(" ")}",`,
  );

writeFileSync(
  source("renfe-stop-networks.ts"),
  `// Generated file, do not edit.
// Source: Renfe Cercanías static GTFS (CC BY 4.0)
// ${ZIP_URL}
// Generated: ${new Date().toISOString().slice(0, 10)}
// Regenerate: node scripts/generate-renfe-stop-networks.mjs

// Network route prefix -> ids of the stops it serves (no leading zeros).
const STOPS_BY_PREFIX: Record<string, string> = {
${rows.join("\n")}
};

const PREFIXES_BY_STOP = new Map<string, string[]>();
for (const [prefix, stops] of Object.entries(STOPS_BY_PREFIX))
  for (const stop of stops.split(" "))
    PREFIXES_BY_STOP.set(stop, [...(PREFIXES_BY_STOP.get(stop) ?? []), prefix]);

export function stopNetworkPrefixes(stopId: string): string[] {
  return PREFIXES_BY_STOP.get(stopId.trim().replace(/^0+/, "")) ?? [];
}
`,
);

const memberships = [...networks.values()].flatMap((set) => [...set]);
const unique = new Set(memberships).size;
console.log(
  `${unique} stops, ${networks.size} networks, ${memberships.length - unique} extra memberships.`,
);
console.log(`Unknown prefixes: ${[...unknown].sort().join(", ") || "none"}`);
