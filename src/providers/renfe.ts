import { unzipSync } from "fflate";
import { parse } from "csv-parse/sync";
import { TtlCache } from "../cache.js";
import { stopNetworkPrefixes } from "./renfe-stop-networks.js";
import type { SourceAttribution } from "../types.js";

const ALERTS_URL = "https://gtfsrt.renfe.com/alerts.json";
export const TRIP_UPDATES_URL = "https://gtfsrt.renfe.com/trip_updates.json";
const STATIC_URL =
  "https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip";
const ALERT_TTL = 30;
const STATIC_TTL = 24 * 60 * 60;
const MAX_ALERT_BYTES = 8 * 1024 * 1024;
const MAX_TRIP_UPDATES_BYTES = 16 * 1024 * 1024;
const MAX_STATIC_BYTES = 25 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const STALE_TRAIN_SECONDS = 10 * 60;
const ATTRIBUTION =
  "Renfe GTFS Realtime alerts and static data (CC BY 4.0, filtered and normalized)";

type Row = Record<string, string>;
interface AlertEntity {
  id?: unknown;
  alert?: Record<string, unknown>;
}
interface TripUpdateEntity {
  id?: unknown;
  tripUpdate?: Record<string, unknown>;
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
export interface RenfeTrainStopUpdate {
  stopId: string;
  stationName?: string;
  arrivalTimeUtc?: string;
  arrivalLocal?: string;
  departureTimeUtc?: string;
  departureLocal?: string;
  delayMinutes?: number;
}
export interface RenfeTrainUpdate {
  tripId: string;
  network?: string;
  line?: string;
  routeName?: string;
  scheduleRelationship: string;
  delayMinutes?: number;
  wheelchairAccessible?: string;
  stops: RenfeTrainStopUpdate[];
}
export interface RenfeTrainsOptions {
  network?: string;
  line?: string;
  station?: string;
  delayedOnly?: boolean;
  limit?: number;
  timezone?: string;
}
export interface RenfeTrainsReport {
  source: SourceAttribution;
  warnings: string[];
  trains: RenfeTrainUpdate[];
  totalMatches: number;
}
export interface RenfeProviderOptions {
  tripUpdatesUrl?: string;
}

const clean = (x: unknown): string | undefined =>
  typeof x === "string" && x.trim()
    ? x.replace(/\s+/g, " ").trim()
    : undefined;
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
const unpad = (raw: unknown): string => id(raw).replace(/^0+/, "");
function mapGet<V>(map: Map<string, V>, raw: unknown): V | undefined {
  return map.get(unpad(raw));
}
function resolveNetworkPrefix(routeId: string): string | undefined {
  const match = routeId.match(/^\d{2,3}/)?.[0];
  return match
    ? (NETWORK_PREFIXES[match] ?? NETWORK_PREFIXES[match.slice(0, 2)])
    : undefined;
}
function parseFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}
function parseEpochSeconds(value: unknown): number | undefined {
  const n = parseFiniteNumber(value);
  return n !== undefined && n > 0 ? n : undefined;
}
function toDelayMinutes(seconds: number): number {
  return Math.round(seconds / 60) || 0;
}
function createLocalFormatter(timezone: string): Intl.DateTimeFormat {
  const opts: Intl.DateTimeFormatOptions = {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  };
  try {
    return new Intl.DateTimeFormat("en-CA", opts);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      ...opts,
      timeZone: "Europe/Madrid",
    });
  }
}
function formatLocalTime(
  epochSec: number,
  formatter: Intl.DateTimeFormat,
): string {
  const parts = formatter.formatToParts(new Date(epochSec * 1000));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

export class RenfeProvider {
  private readonly tripUpdatesUrl: string;

  constructor(
    private readonly cache: TtlCache,
    private readonly fetchFn: typeof fetch = fetch,
    options: RenfeProviderOptions = {},
  ) {
    this.tripUpdatesUrl = options.tripUpdatesUrl ?? TRIP_UPDATES_URL;
  }

  private async download(url: string, maxBytes: number): Promise<Uint8Array> {
    const response = await this.fetchFn(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { "user-agent": "spain-daily-mcp/0.4.1" },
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

  private async staticRefs() {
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
        this.staticRefs(),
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
      let unassigned = 0;
      for (const entity of Array.isArray(feed.entity) ? feed.entity : []) {
        const a = entity?.alert;
        if (!a || typeof a !== "object") continue;
        const informed = Array.isArray(a.informedEntity)
          ? (a.informedEntity as Record<string, unknown>[])
          : [];
        const routeIds: string[] = [],
          stopIds: string[] = [],
          agencies: string[] = [],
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
            (refs ? mapGet(refs.routes, routeId)?.agency : "");
          if (agency && !agencies.includes(agency)) agencies.push(agency);
          // A route is more specific than a stop, which networks may share.
          const routeNetwork = resolveNetworkPrefix(unpad(routeId));
          const found = routeNetwork
            ? [routeNetwork]
            : stopNetworkPrefixes(stopId).map((p) => NETWORK_PREFIXES[p]!);
          for (const network of found)
            if (!networks.includes(network)) networks.push(network);
        }
        const routeNames = [
          ...new Set(
            routeIds.map((rid) => {
              const route = refs ? mapGet(refs.routes, rid) : undefined;
              return route?.short ?? route?.long ?? rid;
            }),
          ),
        ];
        const stationNames = stopIds
          .map((sid) => mapGet(refs?.stops ?? new Map(), sid))
          .filter((v): v is string => !!v);
        const agencyNames = agencies.map((n) => refs?.agencies.get(n) ?? n);
        const match = (filter: string | undefined, values: string[]) =>
          !filter || values.some((v) => normalized(v) === normalized(filter));
        const lineMatches =
          !options.line ||
          [...routeNames, ...routeIds].some(
            (v) => normalizedLine(v) === normalizedLine(options.line!),
          );
        if (!lineMatches || !match(options.station, stationNames)) continue;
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
        if (
          !match(options.network, [...networks, ...agencyNames, ...agencies])
        ) {
          if (!networks.length) unassigned++;
          continue;
        }
        const idValue = clean(entity.id) ?? `${alerts.length + 1}`;
        alerts.push({
          id: idValue,
          ...(networks.length
            ? { network: networks.join(", ") }
            : agencyNames[0]
              ? { network: agencyNames[0] }
              : {}),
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
      if (options.network && unassigned)
        warnings.push(
          `${unassigned} alert(s) could not be assigned to any network and are not included in these results.`,
        );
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

  /**
   * Fetch live Renfe Cercanías train updates, upcoming stop times, and delays
   * from GTFS-Realtime trip_updates.json enriched with GTFS static references.
   */
  async getTrains(options: RenfeTrainsOptions = {}): Promise<RenfeTrainsReport> {
    const warnings: string[] = [];
    const timezone = clean(options.timezone) ?? "Europe/Madrid";
    const formatter = createLocalFormatter(timezone);
    const networkFilter = clean(options.network);
    const lineFilter = clean(options.line);
    const stationFilter = clean(options.station);

    try {
      const [staticResult, feedResult] = await Promise.allSettled([
        this.staticRefs(),
        this.cache.getOrSet(
          `renfe:trip_updates:${this.tripUpdatesUrl}`,
          ALERT_TTL,
          async () => {
            const feed = JSON.parse(
              new TextDecoder().decode(
                await this.download(
                  this.tripUpdatesUrl,
                  MAX_TRIP_UPDATES_BYTES,
                ),
              ),
            );
            if (!Array.isArray(feed?.entity))
              throw new Error("Invalid Renfe trip updates feed.");
            return {
              entity: feed.entity as TripUpdateEntity[],
              fetchedAt: new Date().toISOString(),
            };
          },
        ),
      ]);
      if (feedResult.status === "rejected") throw feedResult.reason;
      const feed = feedResult.value.value;
      const refs =
        staticResult.status === "fulfilled" ? staticResult.value.value : null;
      if (!refs) {
        warnings.push(
          "Renfe reference data could not be loaded; route, line, and station filters may match fewer trains.",
        );
      }

      const staleBefore = Date.now() / 1000 - STALE_TRAIN_SECONDS;
      const matches: Array<{ earliestEpoch: number; train: RenfeTrainUpdate }> =
        [];

      for (const entity of Array.isArray(feed.entity) ? feed.entity : []) {
        const tu = entity?.tripUpdate;
        if (!tu || typeof tu !== "object") continue;

        const trip =
          tu.trip && typeof tu.trip === "object"
            ? (tu.trip as Record<string, unknown>)
            : {};
        const tripId = id(trip.tripId);
        const routeId =
          id(trip.routeId) ||
          (refs ? mapGet(refs.trips, tripId) : undefined) ||
          "";

        const routeRef =
          routeId && refs
            ? (refs.routes.get(unpad(routeId)) ?? refs.routes.get(routeId))
            : undefined;
        const line = routeRef?.short || clean(routeId) || undefined;
        const routeName = routeRef?.long;
        const network =
          (routeId ? resolveNetworkPrefix(routeId) : undefined) ??
          (routeRef?.agency
            ? (refs?.agencies.get(routeRef.agency) ?? routeRef.agency)
            : undefined);

        const rawScheduleRel = trip.scheduleRelationship;
        const scheduleRelationship =
          (rawScheduleRel !== null && rawScheduleRel !== undefined
            ? clean(String(rawScheduleRel))
            : undefined) ?? "SCHEDULED";

        const rawWheelchair = tu.wheelchairAccessible ?? trip.wheelchairAccessible;
        const wheelchairAccessible =
          rawWheelchair !== null && rawWheelchair !== undefined
            ? clean(String(rawWheelchair))
            : undefined;

        const rawStops = Array.isArray(tu.stopTimeUpdate)
          ? (tu.stopTimeUpdate as Record<string, unknown>[])
          : [];
        let earliestEpoch = Infinity;
        let latestEpoch = -Infinity;
        const stops: RenfeTrainStopUpdate[] = [];

        for (const stu of rawStops) {
          if (!stu || typeof stu !== "object") continue;
          const stopId = id(stu.stopId);
          const stationName =
            stopId && refs ? mapGet(refs.stops, stopId) : undefined;

          const arrival =
            stu.arrival && typeof stu.arrival === "object"
              ? (stu.arrival as Record<string, unknown>)
              : undefined;
          const departure =
            stu.departure && typeof stu.departure === "object"
              ? (stu.departure as Record<string, unknown>)
              : undefined;

          const arrSec = parseEpochSeconds(arrival?.time);
          const depSec = parseEpochSeconds(departure?.time);
          if (arrSec !== undefined && arrSec < earliestEpoch)
            earliestEpoch = arrSec;
          if (depSec !== undefined && depSec < earliestEpoch)
            earliestEpoch = depSec;
          latestEpoch = Math.max(
            latestEpoch,
            arrSec ?? -Infinity,
            depSec ?? -Infinity,
          );

          const rawStopDelay = arrival?.delay ?? departure?.delay;
          const stopDelaySec = parseFiniteNumber(rawStopDelay);
          const stopDelayMinutes =
            stopDelaySec !== undefined ? toDelayMinutes(stopDelaySec) : undefined;

          stops.push({
            stopId,
            ...(stationName ? { stationName } : {}),
            ...(arrSec !== undefined
              ? {
                  arrivalTimeUtc: new Date(arrSec * 1000).toISOString(),
                  arrivalLocal: formatLocalTime(arrSec, formatter),
                }
              : {}),
            ...(depSec !== undefined
              ? {
                  departureTimeUtc: new Date(depSec * 1000).toISOString(),
                  departureLocal: formatLocalTime(depSec, formatter),
                }
              : {}),
            ...(stopDelayMinutes !== undefined
              ? { delayMinutes: stopDelayMinutes }
              : {}),
          });
        }

        // Trains without any stop time (e.g. canceled) are kept.
        if (latestEpoch !== -Infinity && latestEpoch < staleBefore) continue;

        const tuDelaySec = parseFiniteNumber(tu.delay);
        const delayMinutes =
          tuDelaySec !== undefined
            ? toDelayMinutes(tuDelaySec)
            : stops[0]?.delayMinutes;

        if (
          networkFilter &&
          (!network || normalized(network) !== normalized(networkFilter))
        ) {
          continue;
        }
        if (lineFilter) {
          const wantLine = normalizedLine(lineFilter);
          const lineCandidates = [line, routeId].filter((v): v is string =>
            Boolean(v),
          );
          if (!lineCandidates.some((v) => normalizedLine(v) === wantLine)) {
            continue;
          }
        }
        if (stationFilter) {
          const needle = normalized(stationFilter);
          const matchesStop = stops.some(
            (s) => s.stationName && normalized(s.stationName).includes(needle),
          );
          const matchesRoute =
            routeName !== undefined && normalized(routeName).includes(needle);
          if (!matchesStop && !matchesRoute) continue;
        }
        if (
          options.delayedOnly &&
          !((delayMinutes ?? 0) > 0 || scheduleRelationship === "CANCELED")
        ) {
          continue;
        }

        matches.push({
          earliestEpoch,
          train: {
            tripId,
            ...(network ? { network } : {}),
            ...(line ? { line } : {}),
            ...(routeName ? { routeName } : {}),
            scheduleRelationship,
            ...(delayMinutes !== undefined ? { delayMinutes } : {}),
            ...(wheelchairAccessible ? { wheelchairAccessible } : {}),
            stops,
          },
        });
      }

      matches.sort((a, b) => {
        if (a.earliestEpoch !== b.earliestEpoch) {
          return a.earliestEpoch - b.earliestEpoch;
        }
        return a.train.tripId.localeCompare(b.train.tripId);
      });

      const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 20)));
      return {
        source: {
          provider: "Renfe",
          attribution: ATTRIBUTION,
          sourceUrl: this.tripUpdatesUrl,
          fetchedAt: feed.fetchedAt,
        },
        warnings,
        trains: matches.slice(0, limit).map((m) => m.train),
        totalMatches: matches.length,
      };
    } catch (error) {
      return {
        source: {
          provider: "Renfe",
          attribution: ATTRIBUTION,
          sourceUrl: this.tripUpdatesUrl,
          fetchedAt: new Date().toISOString(),
        },
        warnings: [
          `Renfe trains are unavailable: ${error instanceof Error ? error.message : "request failed"}`,
        ],
        trains: [],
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

function formatTrainStatus(train: RenfeTrainUpdate): string {
  if (train.scheduleRelationship === "CANCELED") return "CANCELED";
  if (train.delayMinutes === undefined) return train.scheduleRelationship;
  if (train.delayMinutes > 0) return `+${train.delayMinutes} min delay`;
  if (train.delayMinutes === 0) return "On time (0 min)";
  return `${train.delayMinutes} min (early)`;
}

export function formatRenfeTrains(report: RenfeTrainsReport): string {
  const lines = ["# Renfe live trains & delays", ""];
  if (!report.trains.length && !report.warnings.length) {
    lines.push("No matching trains.");
  }
  for (const t of report.trains) {
    const label = t.line
      ? t.routeName
        ? `${t.line} (${t.routeName})`
        : t.line
      : (t.routeName ?? t.tripId);
    const net = t.network ? ` — ${t.network}` : "";
    lines.push(
      `- **${label}**${net} [${formatTrainStatus(t)}] (trip ${t.tripId})`,
    );
    if (t.wheelchairAccessible) {
      lines.push(`  - Accessibility: ${t.wheelchairAccessible}`);
    }
    if (t.stops.length) {
      const shown = t.stops.slice(0, 10).map((s) => {
        const name = s.stationName ?? s.stopId;
        const time =
          s.arrivalLocal ??
          s.departureLocal ??
          s.arrivalTimeUtc ??
          s.departureTimeUtc;
        const delayText =
          s.delayMinutes !== undefined
            ? s.delayMinutes > 0
              ? ` (+${s.delayMinutes} min)`
              : s.delayMinutes === 0
                ? " (on time)"
                : ` (${s.delayMinutes} min)`
            : "";
        return `${name}${time ? ` @ ${time}` : ""}${delayText}`;
      });
      const extra =
        t.stops.length > 10 ? ` (+${t.stops.length - 10} more)` : "";
      lines.push(`  - Stops: ${shown.join(" → ")}${extra}`);
    }
  }
  if (report.totalMatches > report.trains.length) {
    lines.push(
      `\nShowing ${report.trains.length} of ${report.totalMatches} matching trains.`,
    );
  }
  for (const warning of report.warnings) lines.push(`\nWarning: ${warning}`);
  lines.push(
    `\nSource: ${report.source.attribution} (${report.source.sourceUrl})`,
  );
  return lines.join("\n");
}
