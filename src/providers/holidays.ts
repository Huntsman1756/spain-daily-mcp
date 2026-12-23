import type { SourceAttribution } from "../types.js";
import { TtlCache } from "../cache.js";

const API = "https://date.nager.at/api/v3/PublicHolidays";
const ATTRIBUTION = "Public holiday data from Nager.Date.";

export interface Holiday {
  date: string;
  name: string;
  localName: string;
  types: string[];
  nationwide: boolean;
  regions: string[];
  workingDayOff: boolean;
}
export interface HolidayRecommendation {
  startDate: string;
  endDate: string;
  leaveDates: string[];
  daysOff: number;
  vacationDays: number;
  description: string;
}
export interface HolidayReport {
  date: string;
  region?: string;
  holidays: Holiday[];
  nextHoliday: Holiday | null;
  bridges: HolidayRecommendation[];
  vacationRecommendations: HolidayRecommendation[];
  source: SourceAttribution;
  warnings: string[];
}
interface RawHoliday {
  date?: unknown;
  name?: unknown;
  localName?: unknown;
  types?: unknown;
  global?: unknown;
  counties?: unknown;
}

function parseDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new Error("date must use YYYY-MM-DD format");
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new Error("date must be a valid calendar date");
  return date;
}
function plusDays(date: Date, count: number): Date {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + count);
  return result;
}
function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}
function weekday(value: string): number {
  return new Date(`${value}T00:00:00Z`).getUTCDay();
}
function isWorkday(value: string): boolean {
  return weekday(value) > 0 && weekday(value) < 6;
}

function parseHolidayPayload(data: unknown, year: number): RawHoliday[] {
  if (!Array.isArray(data))
    throw new Error("Holiday service returned invalid data");
  return data.map((item, index) => {
    if (!item || typeof item !== "object")
      throw new Error(`Holiday service returned malformed item ${index}`);
    const raw = item as RawHoliday;
    if (typeof raw.date !== "string")
      throw new Error(
        `Holiday service returned malformed date at item ${index}`,
      );
    parseDate(raw.date);
    if (
      !raw.date.startsWith(String(year)) ||
      typeof raw.name !== "string" ||
      !raw.name.trim()
    ) {
      throw new Error(
        `Holiday service returned malformed holiday at item ${index}`,
      );
    }
    if (raw.localName !== undefined && typeof raw.localName !== "string")
      throw new Error(
        `Holiday service returned malformed localName at item ${index}`,
      );
    if (
      raw.types !== undefined &&
      (!Array.isArray(raw.types) ||
        raw.types.some((x) => typeof x !== "string"))
    )
      throw new Error(
        `Holiday service returned malformed types at item ${index}`,
      );
    if (
      raw.counties !== undefined &&
      raw.counties !== null &&
      (!Array.isArray(raw.counties) ||
        raw.counties.some((x) => typeof x !== "string"))
    )
      throw new Error(
        `Holiday service returned malformed counties at item ${index}`,
      );
    if (raw.global !== undefined && typeof raw.global !== "boolean")
      throw new Error(
        `Holiday service returned malformed global flag at item ${index}`,
      );
    return raw;
  });
}

export class HolidayProvider {
  constructor(
    private readonly cache: TtlCache,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async getHolidays(options: {
    date: string;
    region?: string;
    vacationDays?: number;
  }): Promise<HolidayReport> {
    const anchor = parseDate(options.date);
    const region = options.region?.trim().toUpperCase();
    if (region && !/^ES-[A-Z0-9]{2,3}$/.test(region))
      throw new Error(
        "region must be a Spanish autonomous community code such as ES-MD",
      );
    const vacationDays = options.vacationDays ?? 5;
    if (
      !Number.isInteger(vacationDays) ||
      vacationDays < 0 ||
      vacationDays > 15
    )
      throw new Error("vacationDays must be an integer from 0 to 15");
    const year = anchor.getUTCFullYear();
    const years = [year, year + 1];
    const payloads = await Promise.all(
      years.map((y) =>
        this.cache.getOrSet(`holidays:${y}:ES`, 86400, async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10_000);
          try {
            const res = await this.fetchFn(`${API}/${y}/ES`, {
              signal: controller.signal,
              headers: { "User-Agent": "spain-daily-mcp/0.4.1" },
            });
            if (!res.ok)
              throw new Error(`Holiday service returned HTTP ${res.status}`);
            return { rows: parseHolidayPayload(await res.json(), y), fetchedAt: new Date().toISOString() };
          } finally {
            clearTimeout(timer);
          }
        }),
      ),
    );
    const warnings = [
      "Nager.Date holiday data does not include municipal holidays.",
      "A listed public holiday does not always mean every worker has the day off; confirm the applicable calendar and employment rules.",
    ];
    if (region)
      warnings.push(
        `Regional matches depend on Nager.Date county metadata for ${region}; municipal holidays are not inferred.`,
      );
    const all = payloads
      .flatMap((p) => p.value.rows)
      .flatMap((raw) => {
        const regions = Array.isArray(raw.counties)
          ? (raw.counties as string[])
          : [];
        const nationwide = raw.global === true;
        if (!nationwide && (!region || !regions.includes(region))) return [];
        if (Array.isArray(raw.types) && !raw.types.includes("Public"))
          return [];
        return [
          {
            date: raw.date as string,
            name: raw.name as string,
            localName:
              typeof raw.localName === "string"
                ? raw.localName
                : (raw.name as string),
            types: Array.isArray(raw.types) ? (raw.types as string[]) : [],
            nationwide,
            regions,
            workingDayOff: isWorkday(raw.date as string),
          },
        ];
      })
      .sort((a, b) => a.date.localeCompare(b.date));
    const unique = [
      ...new Map(all.map((h) => [`${h.date}|${h.name}`, h])).values(),
    ];
    const holidays = unique.filter((h) => h.date.startsWith(String(year)));
    const nextHoliday = unique.find((h) => h.date >= options.date) ?? null;
    const futureWorkdayHolidays = unique.filter(
      (h) => h.date >= options.date && h.workingDayOff,
    );
    const bridges = vacationDays
      ? this.makeBridges(futureWorkdayHolidays, options.date)
      : [];
    const vacationRecommendations = this.makeVacationSuggestions(
      options.date,
      year,
      unique,
      vacationDays,
    );
    return {
      date: options.date,
      ...(region ? { region } : {}),
      holidays,
      nextHoliday,
      bridges,
      vacationRecommendations,
      source: {
        provider: "nager-date",
        attribution: ATTRIBUTION,
        sourceUrl: `${API}/${year}/ES`,
        fetchedAt: payloads[0].value.fetchedAt,
      },
      warnings,
    };
  }

  private makeBridges(
    holidays: Holiday[],
    anchor: string,
  ): HolidayRecommendation[] {
    return holidays.flatMap((h) => {
      const day = weekday(h.date);
      if (day !== 2 && day !== 4) return [];
      const leave = iso(plusDays(parseDate(h.date), day === 2 ? -1 : 1));
      if (leave < anchor) return [];
      if (holidays.some((other) => other.date === leave)) return [];
      const startDate =
        day === 2 ? iso(plusDays(parseDate(leave), -2)) : h.date;
      const endDate = day === 2 ? h.date : iso(plusDays(parseDate(leave), 2));
      if (startDate < anchor || startDate.slice(0, 4) > anchor.slice(0, 4))
        return [];
      return [
        {
          startDate,
          endDate,
          leaveDates: [leave],
          daysOff: 4,
          vacationDays: 1,
          description: `Take ${leave} off to make a four-day break around ${h.name}.`,
        },
      ];
    });
  }

  private makeVacationSuggestions(
    anchor: string,
    year: number,
    holidays: Holiday[],
    cap: number,
  ): HolidayRecommendation[] {
    if (cap === 0) return [];
    const lastDate = iso(plusDays(new Date(Date.UTC(year + 1, 0, 1)), 30));
    const holidayDates = new Set(
      holidays.filter((h) => h.workingDayOff).map((h) => h.date),
    );
    const candidates: HolidayRecommendation[] = [];
    for (
      let start = parseDate(anchor);
      iso(start) <= lastDate;
      start = plusDays(start, 1)
    ) {
      const leaveDates: string[] = [];
      for (
        let end = new Date(start);
        iso(end) <= lastDate;
        end = plusDays(end, 1)
      ) {
        const date = iso(end);
        if (isWorkday(date) && !holidayDates.has(date)) leaveDates.push(date);
        if (leaveDates.length > cap) break;
        if (leaveDates.length > 0) {
          const daysOff =
            Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
          candidates.push({
            startDate: iso(start),
            endDate: date,
            leaveDates: [...leaveDates],
            daysOff,
            vacationDays: leaveDates.length,
            description: `${daysOff} consecutive days off using ${leaveDates.length} vacation day${leaveDates.length === 1 ? "" : "s"}.`,
          });
        }
      }
    }
    const distinct = new Map<string, HolidayRecommendation>();
    candidates.sort(
      (a, b) =>
        b.daysOff - a.daysOff ||
        a.vacationDays - b.vacationDays ||
        a.startDate.localeCompare(b.startDate),
    );
    for (const candidate of candidates) {
      const signature = candidate.leaveDates.join(",");
      if (!distinct.has(signature)) distinct.set(signature, candidate);
      if (distinct.size === 5) break;
    }
    return [...distinct.values()];
  }
}

export function formatHolidays(report: HolidayReport): string {
  const lines = [
    `# Spain public holidays${report.region ? ` (${report.region})` : ""}`,
    `Anchor date: ${report.date}`,
    "",
    "## Holidays",
  ];
  if (!report.holidays.length)
    lines.push("No matching public holidays found in the returned calendar.");
  for (const h of report.holidays)
    lines.push(
      `- **${h.date}** — ${h.localName} (${h.name}); ${h.nationwide ? "nationwide" : `regional: ${h.regions.join(", ") || "unspecified"}`}; ${h.workingDayOff ? "weekday" : "weekend observance; not counted as a weekday off"}.`,
    );
  lines.push(
    "",
    "## Next holiday",
    report.nextHoliday
      ? `- ${report.nextHoliday.date}: ${report.nextHoliday.localName}`
      : "- None found in the fetched calendar.",
    "",
    "## Bridge suggestions",
  );
  lines.push(
    ...(report.bridges.length
      ? report.bridges.map(
          (x) => `- ${x.description} Leave: ${x.leaveDates.join(", ")}.`,
        )
      : ["- No one-day bridge suggestions found."]),
  );
  lines.push("", "## Vacation suggestions");
  lines.push(
    ...(report.vacationRecommendations.length
      ? report.vacationRecommendations.map(
          (x) =>
            `- ${x.startDate} to ${x.endDate}: ${x.description} Leave: ${x.leaveDates.join(", ")}.`,
        )
      : ["- No suggestions available."]),
  );
  lines.push(
    "",
    "## Notes",
    ...report.warnings.map((x) => `- ${x}`),
    `Source: ${report.source.sourceUrl}`,
  );
  return lines.join("\n");
}
