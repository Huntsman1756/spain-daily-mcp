import { TtlCache } from "./cache.js";
import type { AppConfig } from "./config.js";
import { DgtTrafficProvider } from "./providers/dgt-traffic.js";
import { MadridCultureProvider } from "./providers/madrid-culture.js";
import { MitecoFuelProvider } from "./providers/miteco-fuel.js";
import { OpenMeteoProvider } from "./providers/open-meteo.js";
import { ReeElectricityProvider } from "./providers/ree-electricity.js";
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

export interface DailyBriefingOptions {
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

function buildCacheKey(prefix: string, params: Record<string, unknown>): string {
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
    return [...ENABLED_MODULES];
  }

  async getElectricityPrices(options?: {
    date?: string;
    geo?: string;
  }): Promise<ElectricityPricesReport> {
    const resolvedDate =
      options?.date?.trim() || getTodayDate(this.config.defaultTimezone);
    const key = buildCacheKey("electricity", {
      date: resolvedDate,
      geo: options?.geo?.trim(),
    });
    const { value } = await this.cache.getOrSet(
      key,
      this.config.cache.energyTtlSeconds,
      () => this.electricity.getElectricityPrices(options),
    );
    return value;
  }

  async findCheapestFuel(options?: {
    fuelType?: FuelType;
    province?: string;
    municipality?: string;
    postalCode?: string;
    limit?: number;
  }): Promise<FuelSearchReport> {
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
    const { value } = await this.cache.getOrSet(
      key,
      this.config.cache.weatherTtlSeconds,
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

    const providerOptions = options
      ? {
          query: options.query,
          freeOnly: options.freeOnly,
          fromDate: options.fromDate,
          toDate: options.toDate,
          district: options.district,
          limit: options.limit,
        }
      : undefined;

    const key = buildCacheKey("culture", {
      city: "madrid",
      query: options?.query?.trim(),
      freeOnly: options?.freeOnly,
      fromDate: options?.fromDate?.trim(),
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

  async getDailyBriefing(
    options: DailyBriefingOptions = {},
  ): Promise<DailyBriefingReport> {
    const location = options.location?.trim() || "Madrid";
    const date = getTodayDate(this.config.defaultTimezone);
    const road = options.road?.trim();
    const province = options.province?.trim();

    const includeCulture = isMadridCity(location);
    const trafficProvince = province || (includeCulture ? "Madrid" : undefined);
    const includeTraffic = Boolean(road || trafficProvince);

    const [electricityResult, weatherResult, trafficResult, cultureResult, fuelResult] =
      await Promise.allSettled([
        this.getElectricityPrices({ date }),
        this.getWeatherAndAirQuality({ location }),
        includeTraffic
          ? this.getTrafficIncidents({ road, province: trafficProvince, limit: 5 })
          : Promise.resolve(undefined),
        includeCulture
          ? this.searchCulturalEvents({
              city: "Madrid",
              freeOnly: true,
              fromDate: date,
              toDate: date,
              limit: 5,
            })
          : Promise.resolve(undefined),
        options.fuelType
          ? this.findCheapestFuel({
              municipality: location,
              province,
              fuelType: options.fuelType,
              limit: 5,
            })
          : Promise.resolve(undefined),
      ]);

    const warnings: string[] = [];
    if (!includeTraffic) {
      warnings.push("Para consultar el tráfico indica la provincia o la carretera.");
    }
    const sources: SourceAttribution[] = [];

    let electricity: ElectricityPricesReport | undefined;
    if (electricityResult.status === "fulfilled") {
      electricity = electricityResult.value;
      sources.push(electricity.source);
    } else {
      warnings.push(
        formatRejectionWarning("Electricity (REE PVPC)", electricityResult.reason),
      );
    }

    let weatherAir: WeatherAirReport | undefined;
    if (weatherResult.status === "fulfilled") {
      weatherAir = weatherResult.value;
      sources.push(...weatherAir.sources);
      warnings.push(...weatherAir.warnings);
    } else {
      warnings.push(
        formatRejectionWarning("Weather & air quality (Open-Meteo)", weatherResult.reason),
      );
    }

    let traffic: TrafficIncidentsReport | undefined;
    if (trafficResult.status === "fulfilled") {
      traffic = trafficResult.value;
      if (traffic) sources.push(traffic.source);
    } else {
      warnings.push(
        formatRejectionWarning("Traffic (DGT DATEX II)", trafficResult.reason),
      );
    }

    let culture: CulturalEventsReport | undefined;
    if (cultureResult.status === "fulfilled") {
      if (cultureResult.value !== undefined) {
        culture = cultureResult.value;
        sources.push(culture.source);
      }
    } else {
      warnings.push(
        formatRejectionWarning("Culture (Madrid Open Data)", cultureResult.reason),
      );
    }

    let fuel: FuelSearchReport | undefined;
    if (fuelResult.status === "fulfilled" && fuelResult.value !== undefined) {
      fuel = fuelResult.value;
      sources.push(fuel.source);
    } else if (fuelResult.status === "rejected") {
      warnings.push(formatRejectionWarning("Fuel (MITECO)", fuelResult.reason));
    }

    return {
      date,
      location,
      ...(electricity ? { electricity } : {}),
      ...(weatherAir ? { weatherAir } : {}),
      ...(traffic ? { traffic } : {}),
      ...(culture ? { culture } : {}),
      ...(fuel ? { fuel } : {}),
      warnings,
      sources,
    };
  }
}
