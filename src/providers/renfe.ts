import { unzipSync } from "fflate";
import { parse } from "csv-parse/sync";
import { TtlCache } from "../cache.js";
import type { SourceAttribution } from "../types.js";

const ALERTS_URL = "https://gtfsrt.renfe.com/alerts.json";
const STATIC_URL =
  "https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip";
const ALERT_TTL = 30;
const STATIC_TTL = 24 * 60 * 60;
const MAX_ALERT_BYTES = 8 * 1024 * 1024;
const MAX_STATIC_BYTES = 25 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const ATTRIBUTION =
  "Renfe GTFS Realtime alerts and static data (CC BY 4.0, filtered and normalized)";

type Row = Record<string, string>;
interface AlertEntity {
  id?: unknown;
  alert?: Record<string, unknown>;
}
interface RenfeAlert {
  id: string;
  network?: string;
  routes: string[];
  stations: string[];
  header: string;
  description?: string;
  url?: string;
  cause?: string;
  effect?: string;
  activePeriod?: Array<{ start?: number; end?: number }>;
}
export interface RenfeReport {
  source: SourceAttribution;
  warnings: string[];
  alerts: RenfeAlert[];
  totalMatches: number;
}
export interface RenfeOptions {
  network?: string;
  line?: string;
  station?: string;
  limit?: number;
}

const clean = (x: unknown): string | undefined =>
  typeof x === "string" && x.trim() ? x.trim() : undefined;
const id = (x: unknown): string => String(x ?? "").trim();
const normalized = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("en");
const normalizedLine = (s: string) => normalized(s).replace(/[^a-z0-9]/g, "");
// Observed in the GTFS routes table. Keep unknown prefixes unclassified.
const NETWORK_PREFIXES: Record<string, string> = {
  "10": "Madrid",
  "20": "Asturias",
  "30": "Sevilla",
  "31": "Cádiz",
  "32": "Málaga",
  "40": "Valencia",
  "41": "Murcia/Alicante",
  "45": "Cartagena",
  "46": "Ferrol",
  "47": "León",
  "51": "Barcelona",
  "60": "Bilbao",
  "61": "San Sebastián",
  "62": "Cantabria",
  "70": "Zaragoza",
};
function text(value: unknown): string | undefined {
  if (typeof value === "string") return clean(value);
  if (!value || typeof value !== "object") return undefined;
  const translations = (value as { translation?: unknown }).translation;
  if (!Array.isArray(translations)) return undefined;
  for (const entry of translations)
    if (entry && typeof entry === "object") {
      const result = clean((entry as { text?: unknown }).text);
      if (result) return result;
    }
  return undefined;
}
function records(csv: Uint8Array): Row[] {
  return parse(new TextDecoder("utf-8").decode(csv), {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
    trim: true,
  }) as Row[];
}
function lookupZip(zip: Record<string, Uint8Array>, name: string): Row[] {
  const key = Object.keys(zip).find(
    (p) => p.toLowerCase().endsWith(`/${name}`) || p.toLowerCase() === name,
  );
  return key ? records(zip[key]) : [];
}
function mapGet(map: Map<string, string>, raw: unknown): string | undefined {
  const key = id(raw).replace(/^0+/, "");
  return map.get(key);
}

export class RenfeProvider {
  constructor(
    private readonly cache: TtlCache,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private async download(url: string, maxBytes: number): Promise<Uint8Array> {
    const response = await this.fetchFn(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { "user-agent": "spain-daily-mcp/0.3.0" },
    });
    if (!response.ok)
      throw new Error(`Renfe request failed (${response.status}).`);
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > maxBytes)
      throw new Error("Renfe response exceeds the download size limit.");
    if (!response.body) throw new Error("Missing Renfe body.");
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(parts);
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("Renfe response exceeds the download size limit.");
      }
      parts.push(value);
    }
  }

  private async staticData() {
    return this.cache.getOrSet("renfe:static", STATIC_TTL, async () => {
      const bytes = await this.download(STATIC_URL, MAX_STATIC_BYTES);
      let expanded = 0;
      const zip = unzipSync(bytes, {
        filter: (file) => {
          if (!/(?:^|\/)(?:agency|routes|stops|trips)\.txt$/i.test(file.name))
            return false;
          expanded += file.originalSize;
          if (expanded > MAX_UNCOMPRESSED_BYTES)
            throw new Error("Oversized reference data");
          return true;
        },
      });
      if (
        Object.values(zip).reduce((total, file) => total + file.byteLength, 0) >
        MAX_UNCOMPRESSED_BYTES
      ) {
        throw new Error(
          "Renfe reference data exceeds the decompression size limit.",
        );
      }
      const agencies = new Map(
        lookupZip(zip, "agency.txt").map((r) => [
          id(r.agency_id).replace(/^0+/, ""),
          clean(r.agency_name) ?? id(r.agency_id),
        ]),
      );
      const routes = new Map(
        lookupZip(zip, "routes.txt").map((r) => [
          id(r.route_id).replace(/^0+/, ""),
          {
            short: clean(r.route_short_name),
            long: clean(r.route_long_name),
            agency: id(r.agency_id).replace(/^0+/, ""),
          },
        ]),
      );
      const stops = new Map(
        lookupZip(zip, "stops.txt").map((r) => [
          id(r.stop_id).replace(/^0+/, ""),
          clean(r.stop_name),
        ]),
      );
      const trips = new Map(
        lookupZip(zip, "trips.txt").map((r) => [
          id(r.trip_id).replace(/^0+/, ""),
          id(r.route_id).replace(/^0+/, ""),
        ]),
      );
      return { agencies, routes, stops, trips };
    });
  }

  async getAlerts(options: RenfeOptions = {}): Promise<RenfeReport> {
    const warnings: string[] = [];
    try {
      const [staticResult, feedResult] = await Promise.allSettled([
        this.staticData(),
        this.cache.getOrSet("renfe:alerts", ALERT_TTL, async () => {
          const feed = JSON.parse(
            new TextDecoder().decode(
              await this.download(ALERTS_URL, MAX_ALERT_BYTES),
            ),
          );
          if (!Array.isArray(feed?.entity))
            throw new Error("Invalid Renfe alerts feed.");
          return {
            entity: feed.entity as AlertEntity[],
            fetchedAt: new Date().toISOString(),
          };
        }),
      ]);
      if (feedResult.status === "rejected") throw feedResult.reason;
      const feed = feedResult.value.value;
      const refs =
        staticResult.status === "fulfilled" ? staticResult.value.value : null;
      if (!refs)
        warnings.push(
          "Renfe reference data could not be loaded; route and station filters may match fewer alerts.",
        );
      const alerts: RenfeAlert[] = [];
      for (const entity of Array.isArray(feed.entity) ? feed.entity : []) {
        const a = entity?.alert;
        if (!a || typeof a !== "object") continue;
        const informed = Array.isArray(a.informedEntity)
          ? (a.informedEntity as Record<string, unknown>[])
          : [];
        const routeIds: string[] = [],
          stopIds: string[] = [],
          networks: string[] = [];
        for (const item of informed) {
          const routeId =
            id(item.routeId) ||
            (item.trip && typeof item.trip === "object"
              ? id((item.trip as Record<string, unknown>).routeId) ||
                mapGet(
                  refs?.trips ?? new Map(),
                  (item.trip as Record<string, unknown>).tripId,
                ) ||
                ""
              : "");
          if (routeId && !routeIds.includes(routeId)) routeIds.push(routeId);
          const stopId = id(item.stopId);
          if (stopId && !stopIds.includes(stopId)) stopIds.push(stopId);
          const agency =
            id(item.agencyId) ||
            (routeId ? refs?.routes.get(routeId)?.agency : "");
          if (agency && !networks.includes(agency)) networks.push(agency);
          const routeNetwork = routeId
            ? NETWORK_PREFIXES[routeId.match(/^\d{2,3}/)?.[0] ?? ""]
            : undefined;
          if (routeNetwork && !networks.includes(routeNetwork))
            networks.push(routeNetwork);
        }
        const routeNames = [
          ...new Set(
            routeIds.map(
              (rid) =>
                refs?.routes.get(rid)?.short ??
                refs?.routes.get(rid)?.long ??
                rid,
            ),
          ),
        ];
        const stationNames = stopIds
          .map((sid) => mapGet(refs?.stops ?? new Map(), sid))
          .filter((v): v is string => !!v);
        const networkNames = networks.map((n) => refs?.agencies.get(n) ?? n);
        const match = (filter: string | undefined, values: string[]) =>
          !filter || values.some((v) => normalized(v) === normalized(filter));
        const lineMatches =
          !options.line ||
          [...routeNames, ...routeIds].some(
            (v) => normalizedLine(v) === normalizedLine(options.line!),
          );
        if (
          !match(options.network, [...networkNames, ...networks]) ||
          !lineMatches ||
          !match(options.station, stationNames)
        )
          continue;
        const periods = Array.isArray(a.activePeriod)
          ? a.activePeriod.map((period) => ({
              start: Number(period?.start) || undefined,
              end: Number(period?.end) || undefined,
            }))
          : [];
        if (
          periods.length &&
          periods.every(
            (period) => period.end && period.end <= Date.now() / 1000,
          )
        )
          continue;
        const idValue = clean(entity.id) ?? `${alerts.length + 1}`;
        alerts.push({
          id: idValue,
          ...(networkNames[0] ? { network: networkNames[0] } : {}),
          routes: routeNames,
          stations: stationNames,
          header: text(a.headerText) ?? "Renfe service alert",
          description: text(a.descriptionText),
          url: text(a.url),
          cause: clean(String(a.cause ?? "")),
          effect: clean(String(a.effect ?? "")),
          activePeriod: periods,
        });
      }
      const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 20)));
      return {
        source: {
          provider: "Renfe",
          attribution: ATTRIBUTION,
          sourceUrl: ALERTS_URL,
          fetchedAt: feed.fetchedAt,
        },
        warnings,
        alerts: alerts.slice(0, limit),
        totalMatches: alerts.length,
      };
    } catch (error) {
      return {
        source: {
          provider: "Renfe",
          attribution: ATTRIBUTION,
          sourceUrl: ALERTS_URL,
          fetchedAt: new Date().toISOString(),
        },
        warnings: [
          `Renfe alerts are unavailable: ${error instanceof Error ? error.message : "request failed"}`,
        ],
        alerts: [],
        totalMatches: 0,
      };
    }
  }
}

export function formatRenfe(report: RenfeReport): string {
  const lines = ["# Renfe service alerts", ""];
  if (!report.alerts.length && !report.warnings.length)
    lines.push("No matching alerts.");
  for (const a of report.alerts) {
    lines.push(`- **${a.header}**${a.network ? ` (${a.network})` : ""}`);
    if (a.routes.length) lines.push(`  - Lines: ${a.routes.join(", ")}`);
    if (a.stations.length) lines.push(`  - Stations: ${a.stations.join(", ")}`);
    if (a.description) lines.push(`  - ${a.description}`);
    if (a.url) lines.push(`  - ${a.url}`);
  }
  if (report.totalMatches > report.alerts.length)
    lines.push(
      `\nShowing ${report.alerts.length} of ${report.totalMatches} matching alerts.`,
    );
  for (const warning of report.warnings) lines.push(`\nWarning: ${warning}`);
  lines.push(
    `\nSource: ${report.source.attribution} (${report.source.sourceUrl})`,
  );
  return lines.join("\n");
}
