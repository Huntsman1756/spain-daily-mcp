import { AemetProvider } from "./providers/aemet.js";
import { HolidayProvider } from "./providers/holidays.js";
import {
  RenfeProvider,
  type RenfeOptions,
  type RenfeTrainsOptions,
  type RenfeTrainsReport,
} from "./providers/renfe.js";
import { TtlCache } from "./cache.js";
import type { AppConfig } from "./config.js";
import { DgtTrafficProvider } from "./providers/dgt-traffic.js";
import { MadridCultureProvider } from "./providers/madrid-culture.js";
import { MitecoFuelProvider } from "./providers/miteco-fuel.js";
import { OpenMeteoProvider } from "./providers/open-meteo.js";
import {
  normalizeElectricityGeo,
  ReeElectricityProvider,
} from "./providers/ree-electricity.js";
import type {
  CulturalEventsReport,
  DailyBriefingReport,
  ElectricityPricesReport,
  FuelSearchReport,
  FuelType,
  SourceAttribution,
  TrafficIncidentsReport,
  WeatherAirReport,
} from "./types.js";

const ENABLED_MODULES = [
  "ree-pvpc",
  "miteco-fuel",
  "dgt-traffic",
  "open-meteo",
  "madrid-culture",
  "renfe",
  "nager-date",
] as const;

export interface ServiceCulturalEventsOptions {
  city?: string;
  query?: string;
  freeOnly?: boolean;
  fromDate?: string;
  toDate?: string;
  district?: string;
  limit?: number;
}

export const BRIEFING_MODULES = [
  "electricity",
  "weather",
  "traffic",
  "culture",
  "fuel",
  "renfe",
  "holidays",
  "alerts",
] as const;

export interface DailyBriefingOptions {
  modules?: (typeof BRIEFING_MODULES)[number][];
  renfe?: RenfeOptions;
  region?: string;
  area?: string;
  location?: string;
  province?: string;
  road?: string;
  fuelType?: FuelType;
}

function getTodayDate(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function buildCacheKey(
  prefix: string,
  params: Record<string, unknown>,
): string {
  const entries = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== "")
    .sort(([a], [b]) => a.localeCompare(b));
  return `${prefix}:${JSON.stringify(entries)}`;
}

function isMadridCity(city: string): boolean {
  return (
    city
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLowerCase() === "madrid"
  );
}

function formatRejectionWarning(moduleName: string, reason: unknown): string {
  const detail = reason instanceof Error ? reason.message : String(reason);
  return `${moduleName} unavailable: ${detail}`;
}

export class SpainDailyService {
  readonly renfe: RenfeProvider;
  readonly holidays: HolidayProvider;
  readonly aemet: AemetProvider;
  private readonly config: AppConfig;
  private readonly cache: TtlCache;
  private readonly electricity: ReeElectricityProvider;
  private readonly fuel: MitecoFuelProvider;
  private readonly traffic: DgtTrafficProvider;
  private readonly weather: OpenMeteoProvider;
  private readonly culture: MadridCultureProvider;

  constructor(config: AppConfig, cache?: TtlCache, fetchFn?: typeof fetch) {
    this.config = config;
    this.cache = cache ?? new TtlCache(config.cache.maxEntries);
    this.renfe = new RenfeProvider(this.cache, fetchFn);
    this.holidays = new HolidayProvider(this.cache, fetchFn);
    this.aemet = new AemetProvider(this.cache, config.aemetApiKey, fetchFn);
    this.electricity = new ReeElectricityProvider({
      baseUrl: config.endpoints.reePvpcBaseUrl,
      fetchFn,
    });
    this.fuel = new MitecoFuelProvider({
      baseUrl: config.endpoints.mitecoFuelBaseUrl,
      fetchFn,
    });
    this.traffic = new DgtTrafficProvider({
      feedUrl: config.endpoints.dgtDatex2Url,
      fetchFn,
    });
    this.weather = new OpenMeteoProvider({
      forecastUrl: config.endpoints.openMeteoForecastUrl,
      airQualityUrl: config.endpoints.openMeteoAirQualityUrl,
      geocodingUrl: config.endpoints.openMeteoGeocodingUrl,
      fetchFn,
    });
    this.culture = new MadridCultureProvider({
      feedUrl: config.endpoints.madridCultureUrl,
      fetchFn,
    });
  }

  getEnabledModules(): string[] {
    return [...ENABLED_MODULES, ...(this.config.aemetApiKey ? ["aemet"] : [])];
  }

  today() {
    return getTodayDate(this.config.defaultTimezone);
  }

  async getElectricityPrices(options?: {
    date?: string;
    geo?: string;
    durationHours?: number;
    consumptionKwh?: number;
  }): Promise<ElectricityPricesReport> {
    const resolvedDate =
      options?.date?.trim() || getTodayDate(this.config.defaultTimezone);
    const key = buildCacheKey("electricity", {
      ...options,
      date: resolvedDate,
      geo: normalizeElectricityGeo(options?.geo),
    });
    const { value } = await this.cache.getOrSet(
      key,
      this.config.cache.energyTtlSeconds,
      () =>
        this.electricity.getElectricityPrices({
          ...options,
          date: resolvedDate,
        }),
    );
    return value;
  }

  async findCheapestFuel(options?: {
    latitude?: number;
    longitude?: number;
    radiusKm?: number;
    sortBy?: "distance" | "price";
    fuelType?: FuelType;
    province?: string;
    municipality?: string;
    postalCode?: string;
    limit?: number;
  }): Promise<FuelSearchReport> {
    // Never use a user's precise coordinates as a shared cache key.
    if (
      options?.latitude !== undefined ||
      options?.longitude !== undefined ||
      options?.radiusKm !== undefined ||
      options?.sortBy === "distance"
    ) {
      return this.fuel.findCheapestFuel(options);
    }
    const key = buildCacheKey("fuel", {
      fuelType: options?.fuelType,
      province: options?.province?.trim(),
      municipality: options?.municipality?.trim(),
      postalCode: options?.postalCode?.trim(),
      limit: options?.limit,
    });
    const { value } = await this.cache.getOrSet(
      key,
      this.config.cache.energyTtlSeconds,
      () => this.fuel.findCheapestFuel(options),
    );
    return value;
  }

  async getTrafficIncidents(options?: {
    road?: string;
    province?: string;
    severity?: string;
    cause?: string;
    limit?: number;
  }): Promise<TrafficIncidentsReport> {
    const key = buildCacheKey("traffic", {
      road: options?.road?.trim(),
      province: options?.province?.trim(),
      severity: options?.severity?.trim(),
      cause: options?.cause?.trim(),
      limit: options?.limit,
    });
    const { value } = await this.cache.getOrSet(
      key,
      this.config.cache.trafficTtlSeconds,
      () => this.traffic.getTrafficIncidents(options),
    );
    return value;
  }

  async getWeatherAndAirQuality(options?: {
    location?: string;
    latitude?: number;
    longitude?: number;
    days?: number;
    timezone?: string;
  }): Promise<WeatherAirReport> {
    const key = buildCacheKey("weather", {
      location: options?.location?.trim(),
      latitude: options?.latitude,
      longitude: options?.longitude,
      days: options?.days,
      timezone: options?.timezone?.trim(),
    });
    const ttl = this.config.cache.weatherTtlSeconds;
    const { value } = await this.cache.getOrSet<WeatherAirReport>(
      key,
      // Retry soon when part of the report is missing.
      (report) => (report.warnings.length > 0 ? Math.min(60, ttl) : ttl),
      () => this.weather.getWeatherAndAirQuality(options),
    );
    return value;
  }

  async searchCulturalEvents(
    options?: ServiceCulturalEventsOptions,
  ): Promise<CulturalEventsReport> {
    const requestedCity = options?.city?.trim();
    if (requestedCity && !isMadridCity(requestedCity)) {
      const filters: CulturalEventsReport["filters"] = {};
      if (options?.query) filters.query = options.query;
      if (options?.freeOnly !== undefined) filters.freeOnly = options.freeOnly;
      if (options?.fromDate) filters.fromDate = options.fromDate;
      if (options?.toDate) filters.toDate = options.toDate;
      if (options?.district) filters.district = options.district;

      return {
        city: requestedCity,
        filters,
        totalMatches: 0,
        events: [],
        source: {
          provider: "madrid-culture",
          attribution: `Cultural events are currently only supported for Madrid (requested city: ${requestedCity}). Ayuntamiento de Madrid Open Data (datos.madrid.es).`,
          sourceUrl: this.config.endpoints.madridCultureUrl,
          fetchedAt: new Date().toISOString(),
        },
      };
    }

    // Without any date, start today so events that already ended are left out.
    const fromDate =
      options?.fromDate?.trim() ||
      (options?.toDate?.trim()
        ? undefined
        : getTodayDate(this.config.defaultTimezone));
    const providerOptions = {
      query: options?.query,
      freeOnly: options?.freeOnly,
      fromDate,
      toDate: options?.toDate,
      district: options?.district,
      limit: options?.limit,
    };

    const key = buildCacheKey("culture", {
      city: "madrid",
      query: options?.query?.trim(),
      freeOnly: options?.freeOnly,
      fromDate,
      toDate: options?.toDate?.trim(),
      district: options?.district?.trim(),
      limit: options?.limit,
    });

    const { value } = await this.cache.getOrSet(
      key,
      this.config.cache.cultureTtlSeconds,
      () => this.culture.searchCulturalEvents(providerOptions),
    );
    return value;
  }

  async getRenfeTrains(
    options?: RenfeTrainsOptions,
  ): Promise<RenfeTrainsReport> {
    return this.renfe.getTrains({
      ...options,
      timezone: options?.timezone ?? this.config.defaultTimezone,
    });
  }

  async getDailyBriefing(
    options: DailyBriefingOptions = {},
  ): Promise<DailyBriefingReport> {
    const location = options.location?.trim() || "Madrid";
    const date = getTodayDate(this.config.defaultTimezone);
    const road = options.road?.trim();
    const province = options.province?.trim();

    const madrid = isMadridCity(location);
    const trafficProvince = province || (madrid ? "Madrid" : undefined);
    const selected = (
      name: (typeof BRIEFING_MODULES)[number],
      defaultOn = true,
    ) => (options.modules ? options.modules.includes(name) : defaultOn);
    const report: DailyBriefingReport = {
      date,
      location,
      warnings: [],
      sources: [],
    };
    const tasks: Promise<void>[] = [];
    function add<
      T extends {
        source?: SourceAttribution;
        sources?: SourceAttribution[];
        warnings?: string[];
      },
    >(label: string, load: () => Promise<T>, apply: (data: T) => void) {
      tasks.push(
        load()
          .then((data) => {
            apply(data);
            if (data.source) report.sources.push(data.source);
            if (data.sources) report.sources.push(...data.sources);
            if (data.warnings) report.warnings.push(...data.warnings);
          })
          .catch((error) => {
            report.warnings.push(formatRejectionWarning(label, error));
          }),
      );
    }
    if (selected("electricity"))
      add(
        "Electricity (REE PVPC)",
        () => this.getElectricityPrices({ date }),
        (data) => (report.electricity = data),
      );
    if (selected("weather"))
      add(
        "Weather & air quality (Open-Meteo)",
        () => this.getWeatherAndAirQuality({ location }),
        (data) => (report.weatherAir = data),
      );
    if (selected("traffic")) {
      if (road || trafficProvince)
        add(
          "Traffic (DGT DATEX II)",
          () =>
            this.getTrafficIncidents({
              road,
              province: trafficProvince,
              limit: 5,
            }),
          (data) => (report.traffic = data),
        );
      else
        report.warnings.push("Specify a province or road to include traffic.");
    }
    if (selected("culture", madrid)) {
      if (madrid)
        add(
          "Culture (Madrid Open Data)",
          () =>
            this.searchCulturalEvents({
              city: "Madrid",
              freeOnly: true,
              fromDate: date,
              toDate: date,
              limit: 5,
            }),
          (data) => (report.culture = data),
        );
      else
        report.warnings.push("The cultural calendar covers Madrid city only.");
    }
    if (selected("fuel", Boolean(options.fuelType)))
      add(
        "Fuel (MITECO)",
        () =>
          this.findCheapestFuel({
            municipality: location,
            province,
            fuelType: options.fuelType,
            limit: 5,
          }),
        (data) => (report.fuel = data),
      );
    if (selected("renfe", Boolean(options.renfe)))
      add(
        "Renfe",
        () => this.renfe.getAlerts({ ...options.renfe, limit: 5 }),
        (data) => (report.renfe = data),
      );
    if (selected("holidays", Boolean(options.region)))
      add(
        "Public holidays",
        () => this.holidays.getHolidays({ date, region: options.region }),
        (data) =>
          (report.holidays = {
            nextHoliday: data.nextHoliday,
            bridges: data.bridges.slice(0, 3),
          }),
      );
    if (selected("alerts", Boolean(options.area)))
      add(
        "AEMET",
        () => this.aemet.getAlerts(options.area ?? "esp", 5),
        (data) => (report.alerts = data),
      );
    await Promise.all(tasks);
    return report;
  }
}
