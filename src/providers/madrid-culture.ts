import type { CulturalEvent, CulturalEventsReport } from "../types.js";

const DEFAULT_MADRID_CULTURE_URL =
  "https://datos.madrid.es/egob/catalogo/206974-0-agenda-eventos-culturales-100.json";
const USER_AGENT = "spain-daily-mcp/0.4.1";
const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 50;
const MAX_DESCRIPTION_LENGTH = 300;
const ATTRIBUTION =
  "Municipal cultural agenda provided by Ayuntamiento de Madrid Open Data (datos.madrid.es)";

export interface MadridCultureProviderOptions {
  feedUrl?: string;
  fetchFn?: typeof fetch;
}

export interface SearchCulturalEventsOptions {
  query?: string;
  freeOnly?: boolean;
  fromDate?: string;
  toDate?: string;
  district?: string;
  limit?: number;
}

interface MadridCultureRawItem {
  id?: string | number;
  "@id"?: string;
  title?: unknown;
  free?: unknown;
  price?: unknown;
  dtstart?: unknown;
  dtend?: unknown;
  time?: unknown;
  "event-location"?: unknown;
  link?: unknown;
  description?: unknown;
  address?: {
    area?: {
      "street-address"?: unknown;
    };
    district?: {
      "@id"?: unknown;
    };
  };
}

function cleanString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function parseDatePrefix(value: unknown): string | undefined {
  const str = cleanString(value);
  if (!str) return undefined;
  return str.slice(0, 10);
}

function truncateDescription(
  value: string | undefined,
  maxLength = MAX_DESCRIPTION_LENGTH,
): string | undefined {
  if (!value) return undefined;
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, maxLength - 3).trimEnd()}...`;
}

function humanizeDistrict(districtId: unknown): string | undefined {
  const rawId = cleanString(districtId);
  if (!rawId) return undefined;

  const segments = rawId.replace(/\/+$/, "").split("/").filter(Boolean);
  const lastSegment = segments.at(-1);
  if (!lastSegment) return undefined;

  let decoded = lastSegment;
  try {
    decoded = decodeURIComponent(lastSegment);
  } catch {
    // Keep original segment if percent-encoding is malformed
  }

  const normalized = decoded.replace(/[-_]+/g, " ").trim().toLowerCase();
  if (normalized === "") return undefined;

  return normalized
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function normalizeForMatch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function mapRawEvent(item: MadridCultureRawItem, index: number): CulturalEvent {
  const event: CulturalEvent = {
    id: String(item.id ?? item["@id"] ?? index),
    title: cleanString(item.title) ?? "",
    city: "Madrid",
    free: item.free === 1 || item.free === "1" || item.free === true,
  };

  const price = cleanString(item.price);
  if (price !== undefined) event.price = price;

  const startDate = parseDatePrefix(item.dtstart);
  if (startDate !== undefined) event.startDate = startDate;

  const endDate = parseDatePrefix(item.dtend);
  if (endDate !== undefined) event.endDate = endDate;

  const time = cleanString(item.time);
  if (time !== undefined) event.time = time;

  const venue = cleanString(item["event-location"]);
  if (venue !== undefined) event.venue = venue;

  const address = cleanString(item.address?.area?.["street-address"]);
  if (address !== undefined) event.address = address;

  const district = humanizeDistrict(item.address?.district?.["@id"]);
  if (district !== undefined) event.district = district;

  const url = cleanString(item.link);
  if (url !== undefined) event.url = url;

  const description = truncateDescription(cleanString(item.description));
  if (description !== undefined) event.description = description;

  return event;
}

function overlapsDateRange(
  event: CulturalEvent,
  fromDate: string | undefined,
  toDate: string | undefined,
): boolean {
  if (!fromDate && !toDate) return true;
  const start = event.startDate ?? event.endDate;
  const end = event.endDate ?? event.startDate;
  if (!start || !end) return false;
  if (fromDate && end < fromDate) return false;
  if (toDate && start > toDate) return false;
  return true;
}

export class MadridCultureProvider {
  private readonly feedUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: MadridCultureProviderOptions = {}) {
    this.feedUrl = options.feedUrl ?? DEFAULT_MADRID_CULTURE_URL;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async searchCulturalEvents(
    options: SearchCulturalEventsOptions = {},
  ): Promise<CulturalEventsReport> {
    const response = await this.fetchFn(this.feedUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(
        `Madrid culture API returned HTTP ${response.status} ${response.statusText}`,
      );
    }

    const payload: unknown = await response.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
    const graph = (payload as Record<string, unknown> | null)?.["@graph"];
    if (!Array.isArray(graph)) {
      throw new Error("Madrid culture API returned an invalid JSON payload.");
    }
    const rawItems = graph as MadridCultureRawItem[];

    const allEvents = rawItems.map((item, index) => mapRawEvent(item, index));

    const query = cleanString(options.query);
    const normalizedQuery = query ? normalizeForMatch(query) : undefined;
    const freeOnly = options.freeOnly === true ? true : undefined;
    const fromDate = parseDatePrefix(options.fromDate);
    const toDate = parseDatePrefix(options.toDate);
    const district = cleanString(options.district);
    const normalizedDistrict = district ? normalizeForMatch(district) : undefined;

    const filtered = allEvents.filter((event) => {
      if (freeOnly && !event.free) return false;

      if (!overlapsDateRange(event, fromDate, toDate)) return false;

      if (normalizedDistrict) {
        if (!event.district) return false;
        if (!normalizeForMatch(event.district).includes(normalizedDistrict)) {
          return false;
        }
      }

      if (normalizedQuery) {
        const haystack = [event.title, event.description ?? "", event.venue ?? ""]
          .map(normalizeForMatch)
          .join(" ");
        if (!haystack.includes(normalizedQuery)) return false;
      }

      return true;
    });

    const requestedLimit =
      options.limit !== undefined && Number.isFinite(options.limit)
        ? Math.floor(options.limit)
        : DEFAULT_LIMIT;
    const limit = Math.min(MAX_LIMIT, Math.max(1, requestedLimit));

    const filters: CulturalEventsReport["filters"] = {};
    if (query !== undefined) filters.query = query;
    if (options.freeOnly !== undefined) filters.freeOnly = options.freeOnly;
    if (fromDate !== undefined) filters.fromDate = fromDate;
    if (toDate !== undefined) filters.toDate = toDate;
    if (district !== undefined) filters.district = district;

    return {
      city: "Madrid",
      filters,
      totalMatches: filtered.length,
      events: filtered.slice(0, limit),
      source: {
        provider: "madrid-culture",
        attribution: ATTRIBUTION,
        sourceUrl: this.feedUrl,
        fetchedAt: new Date().toISOString(),
      },
    };
  }
}
