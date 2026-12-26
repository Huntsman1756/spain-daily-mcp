import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AEMET_AREAS, formatAemet } from "../providers/aemet.js";
import { formatHolidays } from "../providers/holidays.js";
import { formatRenfe, formatRenfeTrains } from "../providers/renfe.js";
import { BRIEFING_MODULES, SpainDailyService } from "../service.js";
import {
  FUEL_TYPES,
  type CulturalEvent,
  type CulturalEventsReport,
  type DailyBriefingReport,
  type ElectricityPricesReport,
  type FuelSearchReport,
  type FuelStationPrice,
  type FuelType,
  type HourlyElectricityPrice,
  type SourceAttribution,
  type TrafficIncident,
  type TrafficIncidentsReport,
  type WeatherAirReport,
} from "../types.js";

export const SERVER_INFO = {
  name: "spain-daily-mcp",
  version: "0.4.2",
} as const;

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const FUEL_LABELS: Record<FuelType, string> = {
  gasolina95: "Gasolina 95 E5",
  gasolina98: "Gasolina 98 E5",
  gasoleoA: "Gasóleo A",
  gasoleoPremium: "Gasóleo Premium",
  glp: "GLP (Autogas)",
};

function createErrorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

async function runToolSafely(
  fn: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (error) {
    return createErrorResult(`Error: ${toErrorMessage(error)}`);
  }
}

function normalizeOptionalText(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function formatHourRange(hour: number): string {
  const start = String(hour).padStart(2, "0");
  const end = String((hour + 1) % 24).padStart(2, "0");
  return `${start}:00–${end}:00`;
}

function formatSourceLine(source: SourceAttribution): string {
  const link = source.sourceUrl ? ` — [Link](${source.sourceUrl})` : "";
  return `- **${source.provider}**: ${source.attribution}${link} *(fetched ${source.fetchedAt})*`;
}

function formatFooterMarkdown(
  sources: SourceAttribution[],
  warnings: string[] = [],
): string {
  const parts: string[] = [];

  if (warnings.length > 0) {
    parts.push(
      `### Warnings\n${warnings.map((warning) => `- ${warning}`).join("\n")}`,
    );
  }

  const uniqueSources: SourceAttribution[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    const key = `${source.provider}|${source.attribution}|${source.sourceUrl ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueSources.push(source);
    }
  }

  if (uniqueSources.length > 0) {
    parts.push(
      `### Sources\n${uniqueSources.map(formatSourceLine).join("\n")}`,
    );
  }

  return parts.join("\n\n");
}

function formatHourlySlot(slot: HourlyElectricityPrice | null): string {
  if (!slot) return "N/A";
  return `${formatHourRange(slot.hour)} — **${slot.priceEurKwh.toFixed(4)} €/kWh** (${slot.priceEurMwh.toFixed(2)} €/MWh)`;
}

function formatElectricityMarkdown(report: ElectricityPricesReport): string {
  const lines: string[] = [
    `## Spain PVPC Electricity Prices — ${report.date} (${report.geo})`,
    [
      `- **Daily average:** ${report.averageEurKwh.toFixed(4)} €/kWh`,
      `- **Cheapest hour:** ${formatHourlySlot(report.cheapestHour)}`,
      `- **Most expensive hour:** ${formatHourlySlot(report.mostExpensiveHour)}`,
      report.best2HourWindow
        ? `- **Best 2-hour window:** ${String(report.best2HourWindow.startHour).padStart(2, "0")}:00–${String(report.best2HourWindow.endHour).padStart(2, "0")}:00 (${report.best2HourWindow.averageEurKwh.toFixed(4)} €/kWh avg)`
        : `- **Best 2-hour window:** N/A`,
    ].join("\n"),
  ];

  if (report.requestedWindow !== undefined) {
    const w = report.requestedWindow;
    lines.push(w ? `Best ${w.durationHours}h start: ${w.start} · ${w.averageEurKwh} €/kWh` +
      (w.estimatedCostEur === undefined ? "" : ` · €${w.estimatedCostEur} estimated energy cost (uniform consumption, excluding taxes and fixed charges)`)
      : "No contiguous price window of the requested length.");
  }
  if (report.hourly.length === 0) {
    lines.push("No hourly PVPC price entries available for this date/geo.");
  } else {
    const tableHeader = "| Hour | €/kWh | €/MWh |\n| --- | ---: | ---: |";
    const tableRows = report.hourly.map(
      (item) =>
        `| ${formatHourRange(item.hour)} | ${item.priceEurKwh.toFixed(4)} | ${item.priceEurMwh.toFixed(2)} |`,
    );
    lines.push(`### Hourly Breakdown\n${tableHeader}\n${tableRows.join("\n")}`);
  }

  const footer = formatFooterMarkdown([report.source]);
  if (footer) lines.push(footer);
  return lines.join("\n\n");
}

function formatStationRow(station: FuelStationPrice, index: number): string {
  const brand = escapeMarkdownCell(station.brand || "Unknown");
  const address = escapeMarkdownCell(station.address);
  const location = escapeMarkdownCell(
    `${station.municipality} (${station.province}, ${station.postalCode})`,
  );
  const schedule = station.schedule
    ? escapeMarkdownCell(station.schedule)
    : "-";
  return `| ${index + 1} | ${station.priceEurPerLiter.toFixed(3)} €/L | ${brand} | ${address} | ${location}${station.distanceKm === undefined ? "" : " · " + station.distanceKm + " km"} | ${schedule} |`;
}

function formatFuelMarkdown(report: FuelSearchReport): string {
  const fuelLabel = FUEL_LABELS[report.fuelType] ?? report.fuelType;
  const activeFilters = [
    report.filters.radiusKm ? `radius=${report.filters.radiusKm} km` : null,
    report.filters.sortBy ? `order=${report.filters.sortBy} (straight-line distances)` : null,
    report.filters.province ? `province="${report.filters.province}"` : null,
    report.filters.municipality
      ? `municipality="${report.filters.municipality}"`
      : null,
    report.filters.postalCode
      ? `postal_code="${report.filters.postalCode}"`
      : null,
  ].filter((item): item is string => item !== null);

  const filterSummary =
    activeFilters.length > 0 ? activeFilters.join(", ") : "none (nationwide)";
  const updatedLine = report.updatedAt
    ? ` Official dataset timestamp: ${report.updatedAt}.`
    : "";

  const summary = `Showing **${report.stations.length}** of **${report.totalMatches}** matching station(s) for **${fuelLabel}** (filters: ${filterSummary}).${updatedLine}`;

  const lines: string[] = [
    `## Cheapest Fuel Stations — ${fuelLabel}`,
    summary,
    ...(report.warnings ?? []).map((warning) => `> Warning: ${warning}`),
  ];

  if (report.stations.length === 0) {
    lines.push("No fuel stations matched the requested criteria.");
  } else {
    const header =
      "| # | Price | Brand | Address | Location | Schedule |\n| ---: | ---: | --- | --- | --- | --- |";
    const rows = report.stations.map(formatStationRow);
    lines.push(`${header}\n${rows.join("\n")}`);
  }

  const footer = formatFooterMarkdown([report.source]);
  if (footer) lines.push(footer);
  return lines.join("\n\n");
}

function formatIncidentItem(incident: TrafficIncident): string {
  const roadLabel = incident.road ? `**${incident.road}**` : "**Road N/A**";
  const areaParts = [
    incident.municipality,
    incident.province,
    incident.autonomousCommunity,
  ].filter((part): part is string => Boolean(part && part.trim().length > 0));
  const areaText = areaParts.length > 0 ? ` (${areaParts.join(", ")})` : "";
  const causeText = incident.subCause
    ? `${incident.cause} — ${incident.subCause}`
    : incident.cause;
  const details: string[] = [];
  if (incident.direction) details.push(`Direction: ${incident.direction}`);
  if (incident.startTime) details.push(`Since: ${incident.startTime}`);
  if (incident.description) details.push(incident.description);

  const detailSuffix = details.length > 0 ? ` — ${details.join(" | ")}` : "";
  return `- [${incident.severity}] ${roadLabel}${areaText}: ${causeText}${detailSuffix}`;
}

function formatTrafficMarkdown(report: TrafficIncidentsReport): string {
  const activeFilters = [
    report.filters.road ? `road="${report.filters.road}"` : null,
    report.filters.province ? `province="${report.filters.province}"` : null,
    report.filters.severity ? `severity="${report.filters.severity}"` : null,
    report.filters.cause ? `cause="${report.filters.cause}"` : null,
  ].filter((item): item is string => item !== null);

  const filterSummary =
    activeFilters.length > 0 ? activeFilters.join(", ") : "none (Spain-wide)";

  const lines: string[] = [
    "## DGT Live Road Traffic Incidents",
    `Showing **${report.incidents.length}** of **${report.totalMatches}** active incident(s), including **${report.roadworksMatches}** roadworks listed last (filters: ${filterSummary}).`,
  ];

  if (report.incidents.length === 0) {
    lines.push("No active traffic incidents matched the requested filters.");
  } else {
    lines.push(report.incidents.map(formatIncidentItem).join("\n"));
  }

  const footer = formatFooterMarkdown([report.source]);
  if (footer) lines.push(footer);
  return lines.join("\n\n");
}

function formatMetric(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "N/A";
  }
  return `${value}${unit}`;
}

function formatWeatherAirMarkdown(report: WeatherAirReport): string {
  const locParts = [
    report.location.name,
    report.location.admin1,
    report.location.country,
  ].filter((part): part is string => Boolean(part && part.trim().length > 0));
  const locLabel = locParts.join(", ");

  const currentLines = [
    `### Current Conditions (${report.location.timezone})`,
    `- **Conditions:** ${report.current.weatherSummary}`,
    `- **Temperature:** ${formatMetric(report.current.temperatureC, " °C")} (feels like ${formatMetric(report.current.apparentTemperatureC, " °C")})`,
    `- **Humidity:** ${formatMetric(report.current.humidityPct, "%")} | **Wind:** ${formatMetric(report.current.windSpeedKmh, " km/h")}`,
  ].join("\n");

  const lines: string[] = [
    `## Weather & Air Quality — ${locLabel}`,
    `Coordinates: ${report.location.latitude.toFixed(4)}, ${report.location.longitude.toFixed(4)}`,
    currentLines,
  ];

  if (report.daily.length > 0) {
    const header =
      "| Date | Conditions | Min / Max | Precip. Prob. | Max UV |\n| --- | --- | --- | ---: | ---: |";
    const rows = report.daily.map((day) => {
      const minStr = formatMetric(day.tempMinC, "°C");
      const maxStr = formatMetric(day.tempMaxC, "°C");
      const precipStr = formatMetric(day.precipitationProbMax, "%");
      const uvStr = formatMetric(day.uvIndexMax, "");
      return `| ${day.date} | ${escapeMarkdownCell(day.weatherSummary)} | ${minStr} / ${maxStr} | ${precipStr} | ${uvStr} |`;
    });
    lines.push(`### Daily Forecast\n${header}\n${rows.join("\n")}`);
  }

  if (report.airQuality) {
    const aq = report.airQuality;
    const pollenEntries = (
      [
        ["Grass", aq.pollen.grass],
        ["Olive", aq.pollen.olive],
        ["Birch", aq.pollen.birch],
        ["Ragweed", aq.pollen.ragweed],
        ["Alder", aq.pollen.alder],
        ["Mugwort", aq.pollen.mugwort],
      ] as const
    ).map(([label, val]) => `${label}: ${formatMetric(val, " grains/m³")}`);

    lines.push(
      [
        "### Air Quality & Pollen",
        `- **European AQI:** ${formatMetric(aq.europeanAqi, "")} (${aq.aqiCategory})`,
        `- **Particulates:** PM2.5 ${formatMetric(aq.pm25, " µg/m³")} | PM10 ${formatMetric(aq.pm10, " µg/m³")} | UV ${formatMetric(aq.uvIndex, "")}`,
        `- **Pollen:** ${pollenEntries.join(" | ")}`,
      ].join("\n"),
    );
  } else {
    lines.push("### Air Quality & Pollen\nAir quality data unavailable.");
  }

  const footer = formatFooterMarkdown(report.sources, report.warnings);
  if (footer) lines.push(footer);
  return lines.join("\n\n");
}

function formatEventItem(event: CulturalEvent): string {
  const priceTag = event.free
    ? "[FREE]"
    : event.price
      ? `[${event.price}]`
      : "[PAID/INFO]";
  const datePart =
    event.startDate && event.endDate && event.endDate !== event.startDate
      ? `${event.startDate} to ${event.endDate}`
      : event.startDate ?? "Date N/A";
  const timePart = event.time ? ` ${event.time}` : "";
  const whereParts = [event.venue, event.district, event.address].filter(
    (part): part is string => Boolean(part && part.trim().length > 0),
  );
  const whereText = whereParts.length > 0 ? ` — ${whereParts.join(", ")}` : "";
  const linkText = event.url ? ` — [Details](${event.url})` : "";
  return `- ${priceTag} **${event.title}** (${datePart}${timePart})${whereText}${linkText}`;
}

function formatCultureMarkdown(report: CulturalEventsReport): string {
  const activeFilters = [
    report.filters.query ? `query="${report.filters.query}"` : null,
    report.filters.freeOnly ? "free_only=true" : null,
    report.filters.district ? `district="${report.filters.district}"` : null,
    report.filters.fromDate ? `from="${report.filters.fromDate}"` : null,
    report.filters.toDate ? `to="${report.filters.toDate}"` : null,
  ].filter((item): item is string => item !== null);

  const filterSummary =
    activeFilters.length > 0 ? activeFilters.join(", ") : "none";

  const lines: string[] = [
    `## Cultural Events — ${report.city}`,
    `Showing **${report.events.length}** of **${report.totalMatches}** matching event(s) (filters: ${filterSummary}).`,
  ];

  if (report.events.length === 0) {
    lines.push("No cultural events matched the requested criteria.");
  } else {
    lines.push(report.events.map(formatEventItem).join("\n"));
  }

  const footer = formatFooterMarkdown([report.source]);
  if (footer) lines.push(footer);
  return lines.join("\n\n");
}

function formatBriefingMarkdown(report: DailyBriefingReport): string {
  const sections: string[] = [
    `## Daily briefing for ${report.location} — ${report.date}`,
  ];

  if (report.weatherAir) {
    const wa = report.weatherAir;
    const today = wa.daily[0];
    const aqText = wa.airQuality
      ? `AQI ${formatMetric(wa.airQuality.europeanAqi, "")} (${wa.airQuality.aqiCategory}), PM2.5 ${formatMetric(wa.airQuality.pm25, " µg/m³")}`
      : "No data";
    sections.push(
      [
        "### Weather and air quality",
        `- **Now:** ${wa.current.weatherSummary}, ${formatMetric(wa.current.temperatureC, " °C")} (feels like ${formatMetric(wa.current.apparentTemperatureC, " °C")})`,
        today
          ? `- **Today:** ${today.weatherSummary}, ${formatMetric(today.tempMinC, "°C")} / ${formatMetric(today.tempMaxC, "°C")} (precip. prob. ${formatMetric(today.precipitationProbMax, "%")}, UV max ${formatMetric(today.uvIndexMax, "")})`
          : "- **Today:** Forecast unavailable",
        `- **Air:** ${aqText}`,
      ].join("\n"),
    );
  }

  if (report.electricity) {
    const el = report.electricity;
    sections.push(
      [
        `### Electricity prices (PVPC ${el.geo})`,
        `- **Average:** ${el.averageEurKwh.toFixed(4)} €/kWh`,
        `- **Cheapest hour:** ${formatHourlySlot(el.cheapestHour)}`,
        `- **Peak hour:** ${formatHourlySlot(el.mostExpensiveHour)}`,
        el.best2HourWindow
          ? `- **Best two-hour window:** ${String(el.best2HourWindow.startHour).padStart(2, "0")}:00–${String(el.best2HourWindow.endHour).padStart(2, "0")}:00 (${el.best2HourWindow.averageEurKwh.toFixed(4)} €/kWh average)`
          : "- **Best two-hour window:** N/A",
      ].join("\n"),
    );
  }

  if (report.fuel) {
    const { fuelType, stations } = report.fuel;
    const rows = stations.map((station) =>
      `- ${station.brand} · ${station.address} · ${station.municipality} — ${station.priceEurPerLiter.toFixed(3)} €/l`,
    );
    sections.push(`### Fuel (${fuelType})\n${rows.join("\n") || "No results."}`);
  }

  if (report.traffic) {
    const tr = report.traffic;
    const topIncidents = tr.incidents.slice(0, 5);
    const body =
      topIncidents.length === 0
        ? "No matching active incidents reported."
        : topIncidents.map(formatIncidentItem).join("\n");
    sections.push(
      `### Traffic (${tr.totalMatches} ${tr.totalMatches === 1 ? "incident" : "incidents"}, ${tr.roadworksMatches} roadworks)\n${body}`,
    );
  }

  if (report.culture) {
    const cu = report.culture;
    const topEvents = cu.events.slice(0, 5);
    const body =
      topEvents.length === 0
        ? "No free events found for today."
        : topEvents.map(formatEventItem).join("\n");
    sections.push(
      `### Today's free events — ${cu.city} (${cu.totalMatches})\n${body}`,
    );
  }

  if (report.renfe) sections.push(formatRenfe(report.renfe));
  if (report.alerts) sections.push(formatAemet(report.alerts));
  if (report.holidays) {
    const h = report.holidays.nextHoliday;
    sections.push(h ? `### Next holiday\n${h.date} · ${h.localName}` : "No upcoming holiday found.");
  }
  const footer = formatFooterMarkdown(report.sources, report.warnings);
  if (footer) sections.push(footer);

  return sections.join("\n\n");
}

/**
 * Create and configure an McpServer instance with all read-only Spanish public data tools.
 */
export function createMcpServer(service: SpainDailyService): McpServer {
  const server = new McpServer(SERVER_INFO, {
    capabilities: { tools: {} },
  });

  server.registerTool(
    "get_electricity_prices",
    {
      title: "Get Electricity Prices (PVPC)",
      description:
        "Get official hourly Spanish PVPC electricity prices (€/kWh and €/MWh) from Red Eléctrica de España (REE) for peninsular Spain, including daily average, cheapest/peak hours, and best 2-hour window.",
      inputSchema: {
        date: z
          .string()
          .optional()
          .describe("Date in YYYY-MM-DD format (defaults to today in Europe/Madrid)."),
        duration_hours: z.number().int().min(1).max(24).optional().describe("Consecutive hours to optimize within the selected day."),
        consumption_kwh: z.number().positive().optional().describe("Total kWh spread evenly over the window (default 2 hours)."),
        geo: z
          .string()
          .optional()
          .describe(
            "Only peninsular prices are available from this source. Omit, or use 'peninsular', 'peninsula', 'península' or 'españa peninsular'; any other value returns an error.",
          ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) =>
      runToolSafely(async () => {
        const report = await service.getElectricityPrices({
          date: normalizeOptionalText(args.date),
          geo: normalizeOptionalText(args.geo),
          durationHours: args.duration_hours,
          consumptionKwh: args.consumption_kwh,
        });
        return {
          content: [{ type: "text", text: formatElectricityMarkdown(report) }],
          structuredContent: { ...report },
        };
      }),
  );

  server.registerTool(
    "find_cheapest_fuel",
    {
      title: "Find Cheapest Fuel Stations",
      description:
        "Search official Spanish MITECO fuel station prices sorted from cheapest to most expensive by fuel type, province, municipality, or postal code.",
      inputSchema: {
        fuel_type: z
          .enum(FUEL_TYPES)
          .default("gasolina95")
          .describe("Fuel type to compare."),
        province: z
          .string()
          .optional()
          .describe("Filter by Spanish province name (e.g., Madrid, Valencia, Sevilla)."),
        municipality: z
          .string()
          .optional()
          .describe("Filter by exact municipality/city name; partial matches are used, with a warning, only if no municipality has that name."),
        latitude: z.number().min(-90).max(90).optional(),
        longitude: z.number().min(-180).max(180).optional(),
        radius_km: z.number().positive().max(500).optional().describe("Straight-line radius. Requires latitude and longitude."),
        sort_by: z.enum(["price", "distance"]).optional().describe("Default price. Distance requires both coordinates."),
        postal_code: z
          .string()
          .optional()
          .describe("Filter by 5-digit Spanish postal code."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(10)
          .describe("Maximum number of stations to return (1-50, default 10)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) =>
      runToolSafely(async () => {
        const report = await service.findCheapestFuel({
          fuelType: args.fuel_type,
          province: normalizeOptionalText(args.province),
          municipality: normalizeOptionalText(args.municipality),
          postalCode: normalizeOptionalText(args.postal_code),
          latitude: args.latitude, longitude: args.longitude,
          radiusKm: args.radius_km, sortBy: args.sort_by,
          limit: args.limit,
        });
        return {
          content: [{ type: "text", text: formatFuelMarkdown(report) }],
          structuredContent: { ...report },
        };
      }),
  );

  server.registerTool(
    "get_dgt_traffic_incidents",
    {
      title: "Get DGT Live Traffic Incidents",
      description:
        "Fetch live Spanish road traffic incidents from DGT DATEX II, filterable by road, province, severity, or cause. Sorted by severity then newest, with roadworks last.",
      inputSchema: {
        road: z
          .string()
          .optional()
          .describe("Filter by exact road identifier (e.g., A-1, A-2, M-30, AP-7); case, spaces and hyphens are ignored."),
        province: z
          .string()
          .optional()
          .describe("Filter by Spanish province name."),
        severity: z
          .string()
          .optional()
          .describe("Filter by incident severity (e.g., high, highest, medium, low)."),
        cause: z
          .string()
          .optional()
          .describe("Filter by incident cause or sub-cause (e.g., accident, roadworks)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe("Maximum number of incidents to return (1-100, default 20)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) =>
      runToolSafely(async () => {
        const report = await service.getTrafficIncidents({
          road: normalizeOptionalText(args.road),
          province: normalizeOptionalText(args.province),
          severity: normalizeOptionalText(args.severity),
          cause: normalizeOptionalText(args.cause),
          limit: args.limit,
        });
        return {
          content: [{ type: "text", text: formatTrafficMarkdown(report) }],
          structuredContent: { ...report },
        };
      }),
  );

  server.registerTool(
    "get_weather_and_air_quality",
    {
      title: "Get Weather, Air Quality & Pollen",
      description:
        "Get current weather, multi-day forecast, European Air Quality Index (PM2.5/PM10/UV), and pollen levels via Open-Meteo for a Spanish location or coordinates.",
      inputSchema: {
        location: z
          .string()
          .optional()
          .describe("City or town name (e.g., Madrid, Barcelona, Bilbao)."),
        latitude: z
          .number()
          .min(-90)
          .max(90)
          .optional()
          .describe("Latitude in decimal degrees (optional if location is provided)."),
        longitude: z
          .number()
          .min(-180)
          .max(180)
          .optional()
          .describe("Longitude in decimal degrees (optional if location is provided)."),
        days: z
          .number()
          .int()
          .min(1)
          .max(7)
          .default(3)
          .describe("Number of forecast days (1-7, default 3)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) =>
      runToolSafely(async () => {
        const report = await service.getWeatherAndAirQuality({
          location: normalizeOptionalText(args.location),
          latitude: args.latitude,
          longitude: args.longitude,
          days: args.days,
        });
        return {
          content: [{ type: "text", text: formatWeatherAirMarkdown(report) }],
          structuredContent: { ...report },
        };
      }),
  );

  server.registerTool(
    "search_cultural_events",
    {
      title: "Search Cultural Events",
      description:
        "Search municipal open-data cultural events (currently Madrid Datos Abiertos) by keyword, free entry, date range, or district. Without from_date or to_date, only events that have not ended before today are returned.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe("Keyword to match in title, description, or venue."),
        city: z
          .string()
          .default("Madrid")
          .describe("City name (default: Madrid)."),
        free_only: z
          .boolean()
          .default(false)
          .describe("If true, return only free events."),
        from_date: z
          .string()
          .optional()
          .describe("Start date filter in YYYY-MM-DD format."),
        to_date: z
          .string()
          .optional()
          .describe("End date filter in YYYY-MM-DD format."),
        district: z
          .string()
          .optional()
          .describe("Filter by municipal district name."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(15)
          .describe("Maximum number of events to return (1-50, default 15)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) =>
      runToolSafely(async () => {
        const report = await service.searchCulturalEvents({
          query: normalizeOptionalText(args.query),
          city: normalizeOptionalText(args.city) ?? "Madrid",
          freeOnly: args.free_only,
          fromDate: normalizeOptionalText(args.from_date),
          toDate: normalizeOptionalText(args.to_date),
          district: normalizeOptionalText(args.district),
          limit: args.limit,
        });
        return {
          content: [{ type: "text", text: formatCultureMarkdown(report) }],
          structuredContent: { ...report },
        };
      }),
  );

  const railFilters = {
    network: z.string().trim().min(1).optional().describe("Cercanías network, e.g. Madrid."),
    line: z.string().trim().min(1).optional().describe("Line name or route ID, e.g. C-5."),
    station: z.string().trim().min(1).optional().describe("Station explicitly identified by Renfe."),
  };
  const region = z.enum(["ES-AN","ES-AR","ES-AS","ES-CB","ES-CE","ES-CL","ES-CM","ES-CN","ES-CT","ES-EX","ES-GA","ES-IB","ES-MC","ES-MD","ES-ML","ES-NC","ES-PV","ES-RI","ES-VC"])
    .optional().describe("Autonomous community or city. Omit for national holidays only.");
  const area = z.enum(AEMET_AREAS).optional().describe("AEMET area code, e.g. esp for Spain or 72 for Madrid.");
  const limit = z.number().int().min(1).max(50).default(20);

  server.registerTool("get_renfe_alerts", {
    title: "Renfe Cercanías alerts",
    description: "Find commuter rail service alerts by network, line or station. Alerts that only name stops are assigned to networks from static stop data. No inferred train delays.",
    inputSchema: { ...railFilters, limit }, annotations: READ_ONLY_ANNOTATIONS,
  }, args => runToolSafely(async () => {
    const report = await service.renfe.getAlerts(args);
    return { content: [{ type: "text", text: formatRenfe(report) }], structuredContent: { ...report } };
  }));

  server.registerTool(
    "get_renfe_trains",
    {
      title: "Renfe Cercanías live trains & delays",
      description:
        "Get live Renfe Cercanías commuter train updates, upcoming stop times, and delays nationwide across Spain. Trains whose last reported stop time is over 10 minutes old are omitted.",
      inputSchema: {
        network: z
          .string()
          .optional()
          .describe(
            "Cercanías network, e.g. Madrid, Barcelona, Sevilla, Valencia.",
          ),
        line: z
          .string()
          .optional()
          .describe("Line name or route ID, e.g. C-5, R2N."),
        station: z
          .string()
          .optional()
          .describe(
            "Station or route name substring, e.g. Atocha, Sants, Guadalajara.",
          ),
        delayed_only: z
          .boolean()
          .default(false)
          .describe("If true, return only delayed or canceled trains."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(20)
          .describe("Maximum number of trains to return (1-50, default 20)."),
        timezone: z
          .string()
          .optional()
          .describe(
            "IANA timezone for local times (defaults to Europe/Madrid).",
          ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) =>
      runToolSafely(async () => {
        const report = await service.getRenfeTrains({
          network: normalizeOptionalText(args.network),
          line: normalizeOptionalText(args.line),
          station: normalizeOptionalText(args.station),
          delayedOnly: args.delayed_only,
          limit: args.limit,
          timezone: normalizeOptionalText(args.timezone),
        });
        return {
          content: [{ type: "text", text: formatRenfeTrains(report) }],
          structuredContent: { ...report },
        };
      }),
  );

  server.registerTool("get_public_holidays", {
    title: "Spanish public holidays",
    description: "List national and regional holidays, next holiday and leave suggestions for a Monday-Friday workweek. Excludes local holidays.",
    inputSchema: {
      date: z.iso.date().optional().describe("Planning start and calendar year. Defaults to today."),
      region, vacation_days: z.number().int().min(0).max(15).default(5),
    }, annotations: READ_ONLY_ANNOTATIONS,
  }, args => runToolSafely(async () => {
    const report = await service.holidays.getHolidays({
      date: args.date ?? service.today(), region: args.region, vacationDays: args.vacation_days,
    });
    return { content: [{ type: "text", text: formatHolidays(report) }], structuredContent: { ...report } };
  }));

  server.registerTool("get_weather_alerts", {
    title: "Official AEMET warnings",
    description: "Get official current and upcoming CAP warnings. Requires AEMET_API_KEY on the server.",
    inputSchema: { area, limit }, annotations: READ_ONLY_ANNOTATIONS,
  }, args => runToolSafely(async () => {
    const report = await service.aemet.getAlerts(args.area ?? "esp", args.limit);
    const text = formatAemet(report) + "\n" + formatFooterMarkdown([report.source], report.warnings);
    return { content: [{ type: "text", text }], structuredContent: { ...report } };
  }));

  server.registerTool(
    "get_daily_briefing",
    {
      title: "Get Daily Briefing",
      description:
        "Get local weather, air quality and PVPC prices. Specify a province or road for traffic and fuel_type for municipal fuel prices. Madrid city defaults to Madrid province and includes today’s free events.",
      inputSchema: {
        location: z
          .string()
          .default("Madrid")
          .describe("City or location name for weather and cultural agenda (default: Madrid)."),
        province: z
          .string()
          .optional()
          .describe("Optional province filter for DGT traffic incidents."),
        road: z
          .string()
          .optional()
          .describe("Optional road filter for DGT traffic incidents (e.g., M-30, A-2)."),
        modules: z.array(z.enum(BRIEFING_MODULES)).min(1).max(8).optional().describe("Explicitly select only the modules to fetch."),
        renfe: z.object(railFilters).optional().describe("Opt into rail alerts with optional filters."),
        region, area,
        fuel_type: z.enum(FUEL_TYPES).optional().describe("Optional MITECO fuel type; when set, searches up to five stations in the requested municipality/location."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) =>
      runToolSafely(async () => {
        const report = await service.getDailyBriefing({
          modules: args.modules, renfe: args.renfe, region: args.region, area: args.area,
          location: normalizeOptionalText(args.location) ?? "Madrid",
          province: normalizeOptionalText(args.province),
          road: normalizeOptionalText(args.road),
          fuelType: args.fuel_type,
        });
        return {
          content: [{ type: "text", text: formatBriefingMarkdown(report) }],
          structuredContent: { ...report },
        };
      }),
  );

  return server;
}
