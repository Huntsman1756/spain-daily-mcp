import type {
  SourceAttribution,
  TrafficIncident,
  TrafficIncidentsReport,
} from "../types.js";

const DEFAULT_DGT_FEED_URL =
  "https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml";
const USER_AGENT = "spain-daily-mcp/0.4.1";
const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const DGT_ATTRIBUTION =
  "Live road traffic data provided by Dirección General de Tráfico (DGT Punto de Acceso Nacional — DATEX II)";

export interface DgtTrafficProviderOptions {
  feedUrl?: string;
  fetchFn?: typeof fetch;
}

export interface TrafficIncidentQuery {
  road?: string;
  province?: string;
  severity?: string;
  cause?: string;
  limit?: number;
}

function decodeXmlEntities(text: string): string {
  return text.replace(
    /&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g,
    (match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          if (entity.startsWith("#x") || entity.startsWith("#X")) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          if (entity.startsWith("#")) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          return match;
        }
      }
    },
  );
}

function stripCdataAndTags(raw: string): string {
  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  const withoutTags = withoutCdata.replace(/<[^>]+>/g, " ");
  return decodeXmlEntities(withoutTags).replace(/\s+/g, " ").trim();
}

function extractTagRaw(xml: string, tagName: string): string | undefined {
  const pattern = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`,
    "i",
  );
  const match = pattern.exec(xml);
  return match?.[1];
}

function extractTagText(xml: string, tagName: string): string | undefined {
  const raw = extractTagRaw(xml, tagName);
  if (raw === undefined) return undefined;

  // DATEX II multilingual fields wrap text inside <com:values><com:value>...</com:value></com:values>.
  const nestedValueRaw = extractTagRaw(raw, "value");
  const text = stripCdataAndTags(nestedValueRaw ?? raw);
  return text.length > 0 ? text : undefined;
}

function extractAttribute(attrs: string, attrName: string): string | undefined {
  const pattern = new RegExp(
    `(?:^|\\s)(?:[a-zA-Z0-9_-]+:)?${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    "i",
  );
  const match = pattern.exec(attrs);
  const value = match?.[1] ?? match?.[2];
  if (value === undefined) return undefined;
  const decoded = decodeXmlEntities(value).trim();
  return decoded.length > 0 ? decoded : undefined;
}

function extractNumberTag(xml: string, tagName: string): number | undefined {
  const text = extractTagText(xml, tagName);
  if (!text) return undefined;
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function extractSubCause(recordXml: string): string | undefined {
  const causeBlock = extractTagRaw(recordXml, "cause") ?? recordXml;

  const detailedRaw = extractTagRaw(causeBlock, "detailedCauseType");
  if (detailedRaw !== undefined) {
    const nestedTypeMatch =
      /<(?:[a-zA-Z0-9_-]+:)?([a-zA-Z0-9_]+Type)\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?\1>/i.exec(
        detailedRaw,
      );
    const text = stripCdataAndTags(nestedTypeMatch?.[2] ?? detailedRaw);
    if (text.length > 0) return text;
  }

  const anyTypePattern =
    /<(?:[a-zA-Z0-9_-]+:)?([a-zA-Z0-9_]+Type)\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?\1>/gi;
  let typeMatch: RegExpExecArray | null;
  while ((typeMatch = anyTypePattern.exec(causeBlock)) !== null) {
    const localTag = typeMatch[1].toLowerCase();
    if (localTag === "causetype" || localTag === "detailedcausetype") {
      continue;
    }
    const text = stripCdataAndTags(typeMatch[2]);
    if (text.length > 0) return text;
  }

  return undefined;
}

function extractDescription(recordXml: string): string | undefined {
  const commentRaw = extractTagRaw(recordXml, "comment");
  if (commentRaw !== undefined) {
    const valueRaw = extractTagRaw(commentRaw, "value");
    const text = stripCdataAndTags(valueRaw ?? commentRaw);
    if (text.length > 0) return text;
  }

  const publicCommentRaw = extractTagRaw(recordXml, "generalPublicComment");
  if (publicCommentRaw !== undefined) {
    const valueRaw = extractTagRaw(publicCommentRaw, "value");
    const text = stripCdataAndTags(valueRaw ?? publicCommentRaw);
    if (text.length > 0) return text;
  }

  return undefined;
}

function extractParentSituationSeverity(
  xml: string,
  recordStartIndex: number,
): string | undefined {
  const windowStart = Math.max(0, recordStartIndex - 1500);
  const windowSlice = xml.slice(windowStart, recordStartIndex);
  const closeIdx = Math.max(
    windowSlice.lastIndexOf("</sit:situation>"),
    windowSlice.lastIndexOf("</situation>"),
  );
  const searchRegion =
    closeIdx >= 0 ? windowSlice.slice(closeIdx + 1) : windowSlice;
  const openIdx = Math.max(
    searchRegion.lastIndexOf("<sit:situation"),
    searchRegion.lastIndexOf("<situation"),
  );
  if (openIdx === -1) return undefined;

  return extractTagText(searchRegion.slice(openIdx), "overallSeverity");
}

function normalizeForSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Road identifiers compare on letters and digits only: "a 1", "A1" and "A-1" are one road. */
function normalizeRoad(value: string): string {
  return normalizeForSearch(value).replace(/[^a-z0-9]/g, "");
}

/** True for a complete DATEX II document, so error pages are not read as "no incidents". */
function isDatexDocument(xml: string): boolean {
  const body = xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, "").trim();
  const root = /^<((?:[a-zA-Z0-9_-]+:)?(?:payload|d2LogicalModel))\b[^>]*?(\/?)>/.exec(body);
  if (!root) return false;
  return root[2] === "/" || body.endsWith(`</${root[1]}>`);
}

const SEVERITY_ORDER = ["highest", "high", "medium", "low", "lowest", "none"];

function severityRank(severity: string): number {
  const index = SEVERITY_ORDER.indexOf(normalizeForSearch(severity));
  return index === -1 ? SEVERITY_ORDER.length : index;
}

function isRoadworks(incident: TrafficIncident): boolean {
  return incident.cause === "roadMaintenance";
}

/** Orders live incidents before roadworks, then by severity, then newest first. */
function compareIncidents(a: TrafficIncident, b: TrafficIncident): number {
  return (
    Number(isRoadworks(a)) - Number(isRoadworks(b)) ||
    severityRank(a.severity) - severityRank(b.severity) ||
    (Date.parse(b.startTime ?? "") || 0) - (Date.parse(a.startTime ?? "") || 0)
  );
}

/**
 * Lightweight zero-dependency parser for DGT DATEX II v3.6 XML feeds.
 */
export function parseDgtDatex2Xml(xml: string): TrafficIncident[] {
  if (!xml || xml.trim().length === 0) return [];

  const incidents: TrafficIncident[] = [];
  const recordPattern =
    /<(?:[a-zA-Z0-9_-]+:)?situationRecord\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?situationRecord>/gi;

  let match: RegExpExecArray | null;
  while ((match = recordPattern.exec(xml)) !== null) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";

    const id = extractAttribute(attrs, "id") ?? "";
    const road = extractTagText(body, "roadName");
    const province = extractTagText(body, "province");
    const autonomousCommunity = extractTagText(body, "autonomousCommunity");
    const municipality = extractTagText(body, "municipality");
    const severity =
      extractTagText(body, "severity") ??
      extractTagText(body, "overallSeverity") ??
      extractParentSituationSeverity(xml, match.index) ??
      "unknown";
    const cause = extractTagText(body, "causeType") ?? "unknown";
    const subCause = extractSubCause(body);
    const direction = extractTagText(body, "directionBoundOnLinearSection");
    const startTime = extractTagText(body, "overallStartTime");
    const latitude = extractNumberTag(body, "latitude");
    const longitude = extractNumberTag(body, "longitude");
    const description = extractDescription(body);

    const incident: TrafficIncident = {
      id,
      severity,
      cause,
    };

    if (road !== undefined) incident.road = road;
    if (province !== undefined) incident.province = province;
    if (autonomousCommunity !== undefined) {
      incident.autonomousCommunity = autonomousCommunity;
    }
    if (municipality !== undefined) incident.municipality = municipality;
    if (subCause !== undefined) incident.subCause = subCause;
    if (direction !== undefined) incident.direction = direction;
    if (startTime !== undefined) incident.startTime = startTime;
    if (latitude !== undefined) incident.latitude = latitude;
    if (longitude !== undefined) incident.longitude = longitude;
    if (description !== undefined) incident.description = description;

    incidents.push(incident);
  }

  return incidents;
}

export class DgtTrafficProvider {
  private readonly feedUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: DgtTrafficProviderOptions = {}) {
    this.feedUrl = options.feedUrl ?? DEFAULT_DGT_FEED_URL;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  async getTrafficIncidents(
    options: TrafficIncidentQuery = {},
  ): Promise<TrafficIncidentsReport> {
    const response = await this.fetchFn(this.feedUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/xml, text/xml;q=0.9, */*;q=0.8",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(
        `DGT traffic feed request failed (${response.status} ${response.statusText})`,
      );
    }

    const xml = await response.text();
    if (!isDatexDocument(xml)) {
      throw new Error(
        "DGT traffic feed returned an invalid response (not a complete DATEX II document).",
      );
    }
    const fetchedAt = new Date().toISOString();
    const allIncidents = parseDgtDatex2Xml(xml);

    const roadFilter = options.road?.trim()
      ? normalizeRoad(options.road)
      : undefined;
    const provinceFilter = options.province?.trim()
      ? normalizeForSearch(options.province)
      : undefined;
    const severityFilter = options.severity?.trim()
      ? normalizeForSearch(options.severity)
      : undefined;
    const causeFilter = options.cause?.trim()
      ? normalizeForSearch(options.cause)
      : undefined;

    const filtered = allIncidents.filter((incident) => {
      if (roadFilter !== undefined) {
        if (!incident.road || normalizeRoad(incident.road) !== roadFilter) {
          return false;
        }
      }
      if (provinceFilter) {
        if (
          !incident.province ||
          !normalizeForSearch(incident.province).includes(provinceFilter)
        ) {
          return false;
        }
      }
      if (severityFilter) {
        if (!normalizeForSearch(incident.severity).includes(severityFilter)) {
          return false;
        }
      }
      if (causeFilter) {
        const matchesCause = normalizeForSearch(incident.cause).includes(causeFilter);
        const matchesSubCause = incident.subCause
          ? normalizeForSearch(incident.subCause).includes(causeFilter)
          : false;
        if (!matchesCause && !matchesSubCause) {
          return false;
        }
      }
      return true;
    });

    filtered.sort(compareIncidents);

    const rawLimit = options.limit ?? DEFAULT_LIMIT;
    const limit = Number.isFinite(rawLimit)
      ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(rawLimit)))
      : DEFAULT_LIMIT;

    const filters: TrafficIncidentsReport["filters"] = {};
    if (options.road !== undefined) filters.road = options.road;
    if (options.province !== undefined) filters.province = options.province;
    if (options.severity !== undefined) filters.severity = options.severity;
    if (options.cause !== undefined) filters.cause = options.cause;

    const source: SourceAttribution = {
      provider: "dgt-traffic",
      attribution: DGT_ATTRIBUTION,
      sourceUrl: this.feedUrl,
      fetchedAt,
    };

    return {
      filters,
      totalMatches: filtered.length,
      roadworksMatches: filtered.filter(isRoadworks).length,
      incidents: filtered.slice(0, limit),
      source,
    };
  }
}
