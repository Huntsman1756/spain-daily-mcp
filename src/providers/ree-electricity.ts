import type {
  ElectricityPricesReport,
  HourlyElectricityPrice,
} from "../types.js";

const DEFAULT_REE_PVPC_BASE_URL =
  "https://apidatos.ree.es/es/datos/mercados/precios-mercados-tiempo-real";
const USER_AGENT = "spain-daily-mcp/0.4.2";
const REQUEST_TIMEOUT_MS = 10_000;

interface ReeValueItem {
  value?: unknown;
  datetime?: unknown;
}

interface ReeIncludedSeries {
  type?: unknown;
  id?: unknown;
  attributes?: {
    title?: unknown;
    values?: unknown;
  };
}

interface ReeApiResponse {
  included?: unknown;
  errors?: unknown;
}

const PENINSULAR_ALIASES = ["peninsular", "peninsula", "espana peninsular"];

/**
 * Normalises the requested zone. The REE endpoint only serves peninsular prices.
 */
export function normalizeElectricityGeo(geo?: string): "peninsular" {
  const normalized = (geo ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (normalized && !PENINSULAR_ALIASES.includes(normalized)) {
    throw new Error(
      `Unsupported geo "${geo?.trim()}". Only peninsular PVPC prices are available from this source.`,
    );
  }
  return "peninsular";
}

/**
 * Returns today's date in Europe/Madrid formatted as YYYY-MM-DD.
 */
function getMadridTodayDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    throw new Error("Unable to determine current date in Europe/Madrid.");
  }

  return `${year}-${month}-${day}`;
}

/**
 * Tells REE's "no data for these filters" error apart from a real outage.
 */
async function isNoDataResponse(response: Response): Promise<boolean> {
  const body = await response.text().catch(() => "");
  return /no hay datos/i.test(body);
}

/**
 * Parses the hour (0-23) from an ISO-8601 datetime string.
 */
function parseHourFromDatetime(datetime: string): number | null {
  const match = /T(\d{2}):/.exec(datetime);
  if (match) {
    const hour = Number.parseInt(match[1], 10);
    if (hour >= 0 && hour <= 23) {
      return hour;
    }
  }

  const parsed = new Date(datetime);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.getUTCHours();
  }

  return null;
}

/**
 * Selects the PVPC series from the REE apidatos `included` array.
 */
function selectPvpcSeries(included: ReeIncludedSeries[]): ReeIncludedSeries | undefined {
  return (
    included.find((series) => String(series?.id) === "1001") ??
    included.find(
      (series) =>
        typeof series?.attributes?.title === "string" &&
        /pvpc/i.test(series.attributes.title),
    ) ??
    included[0]
  );
}

/**
 * Provider for official Spanish PVPC hourly electricity prices from Red Eléctrica de España (REE apidatos).
 */
export class ReeElectricityProvider {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(options?: { baseUrl?: string; fetchFn?: typeof fetch }) {
    this.baseUrl = (options?.baseUrl ?? DEFAULT_REE_PVPC_BASE_URL).replace(
      /\/+$/,
      "",
    );
    this.fetchFn = options?.fetchFn ?? fetch;
  }

  /**
   * Fetches hourly PVPC electricity prices for a given date (defaults to today in Europe/Madrid).
   */
  async getElectricityPrices(options?: {
    durationHours?: number;
    consumptionKwh?: number;
    date?: string;
    geo?: string;
  }): Promise<ElectricityPricesReport> {
    const date = options?.date?.trim() || getMadridTodayDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error(
        `Invalid date "${date}". Expected YYYY-MM-DD format.`,
      );
    }

    const geo = normalizeElectricityGeo(options?.geo);
    const url = `${this.baseUrl}?start_date=${date}T00:00&end_date=${date}T23:59&time_trunc=hour`;
    const fetchedAt = new Date().toISOString();

    // REE answers unpublished days with HTTP 502 or an empty series, not a 404.
    const isFutureDate = date > getMadridTodayDate();
    const notPublishedMessage =
      `PVPC prices for ${date} are not published yet. REE normally publishes ` +
      "the next day's prices around 20:15 (Europe/Madrid). Try again after that.";

    const response = await this.fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      if (isFutureDate && (await isNoDataResponse(response))) {
        throw new Error(notPublishedMessage);
      }
      throw new Error(
        `REE PVPC API error: HTTP ${response.status} ${response.statusText}`.trim(),
      );
    }

    const payload = (await response.json()) as ReeApiResponse;
    if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
      throw new Error(
        `REE PVPC API returned errors: ${JSON.stringify(payload.errors)}`,
      );
    }

    const included = Array.isArray(payload?.included)
      ? (payload.included as ReeIncludedSeries[])
      : [];

    const series = selectPvpcSeries(included);
    const rawValues = Array.isArray(series?.attributes?.values)
      ? (series.attributes.values as ReeValueItem[])
      : [];

    const hourly: HourlyElectricityPrice[] = [];
    for (const item of rawValues) {
      if (
        typeof item?.value !== "number" ||
        !Number.isFinite(item.value) ||
        typeof item?.datetime !== "string"
      ) {
        continue;
      }

      const hour = parseHourFromDatetime(item.datetime);
      if (hour === null) {
        continue;
      }

      hourly.push({
        hour,
        datetime: item.datetime,
        priceEurMwh: Number(item.value.toFixed(2)),
        priceEurKwh: Number((item.value / 1000).toFixed(4)),
      });
    }

    if (hourly.length === 0) {
      throw new Error(
        isFutureDate
          ? notPublishedMessage
          : `REE returned no PVPC prices for ${date}. Try again later.`,
      );
    }

    hourly.sort((a, b) => Date.parse(a.datetime) - Date.parse(b.datetime));

    let averageEurKwh = 0;
    let cheapestHour: HourlyElectricityPrice | null = null;
    let mostExpensiveHour: HourlyElectricityPrice | null = null;
    let best2HourWindow: ElectricityPricesReport["best2HourWindow"] = null;

    if (hourly.length > 0) {
      let sum = 0;
      cheapestHour = hourly[0];
      mostExpensiveHour = hourly[0];

      for (const entry of hourly) {
        sum += entry.priceEurKwh;
        if (entry.priceEurKwh < cheapestHour.priceEurKwh) {
          cheapestHour = entry;
        }
        if (entry.priceEurKwh > mostExpensiveHour.priceEurKwh) {
          mostExpensiveHour = entry;
        }
      }

      averageEurKwh = Number((sum / hourly.length).toFixed(4));

      const best = cheapestWindow(hourly, 2);
      if (best) {
        best2HourWindow = {
          startHour: best.startHour,
          endHour: best.endHour,
          averageEurKwh: best.averageEurKwh,
        };
      }
    }

    const duration = options?.durationHours ?? 2;
    const window = options?.durationHours !== undefined || options?.consumptionKwh !== undefined
      ? cheapestWindow(hourly, duration, options.consumptionKwh)
      : undefined;

    return {
      date,
      geo,
      currency: "EUR",
      hourly,
      averageEurKwh,
      cheapestHour,
      mostExpensiveHour,
      best2HourWindow,
      ...(window !== undefined ? { requestedWindow: window } : {}),
      source: {
        provider: "ree-pvpc",
        attribution:
          "Electricity price data provided by Red Eléctrica de España (REE apidatos)",
        sourceUrl: url,
        fetchedAt,
      },
    };
  }
}

// Compare instants so repeated and skipped local hours on DST days are handled correctly.
export function cheapestWindow(hourly: HourlyElectricityPrice[], durationHours: number, consumptionKwh?: number) {
  let index = -1;
  let min = Infinity;
  for (let i = 0; i + durationHours <= hourly.length; i++) {
    const slots = hourly.slice(i, i + durationHours);
    if (!slots.every((slot, j) =>
      Date.parse(slot.datetime) === Date.parse(slots[0].datetime) + j * 3600000
    )) continue;
    const sum = slots.reduce((total, slot) => total + slot.priceEurMwh, 0);
    if (sum < min) {
      min = sum;
      index = i;
    }
  }
  if (index < 0) return null;
  const first = hourly[index];
  const last = hourly[index + durationHours - 1];
  const average = min / durationHours / 1000;
  return {
    durationHours, start: first.datetime, lastHourStart: last.datetime,
    startHour: first.hour, endHour: last.hour + 1,
    averageEurKwh: Number(average.toFixed(4)),
    ...(consumptionKwh !== undefined
      ? { estimatedCostEur: Number((average * consumptionKwh).toFixed(4)) }
      : {}),
  };
}
