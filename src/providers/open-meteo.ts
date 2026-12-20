import type {
  AirQualitySnapshot,
  DailyWeatherForecast,
  SourceAttribution,
  WeatherAirReport,
} from "../types.js";

const DEFAULT_FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const DEFAULT_AIR_QUALITY_URL =
  "https://air-quality-api.open-meteo.com/v1/air-quality";
const DEFAULT_GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const USER_AGENT = "spain-daily-mcp/0.2.1";
const REQUEST_TIMEOUT_MS = 15_000;

const WMO_WEATHER_DESCRIPTIONS: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Light freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Heavy freezing rain",
  71: "Slight snow fall",
  73: "Moderate snow fall",
  75: "Heavy snow fall",
  77: "Snow grains",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Slight snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

export interface OpenMeteoProviderOptions {
  forecastUrl?: string;
  airQualityUrl?: string;
  geocodingUrl?: string;
  fetchFn?: typeof fetch;
}

export interface WeatherAirQuery {
  location?: string;
  latitude?: number;
  longitude?: number;
  days?: number;
  timezone?: string;
}

interface GeocodingResult {
  name?: string;
  latitude?: number;
  longitude?: number;
  country_code?: string;
  country?: string;
  admin1?: string;
  timezone?: string;
}

interface GeocodingResponse {
  results?: GeocodingResult[];
}

interface ForecastResponse {
  latitude?: number;
  longitude?: number;
  timezone?: string;
  current?: {
    time?: string;
    temperature_2m?: number | null;
    apparent_temperature?: number | null;
    relative_humidity_2m?: number | null;
    wind_speed_10m?: number | null;
    weather_code?: number | null;
  };
  daily?: {
    time?: string[];
    weather_code?: Array<number | null>;
    temperature_2m_max?: Array<number | null>;
    temperature_2m_min?: Array<number | null>;
    precipitation_probability_max?: Array<number | null>;
    uv_index_max?: Array<number | null>;
  };
}

interface AirQualityResponse {
  current?: {
    european_aqi?: number | null;
    pm2_5?: number | null;
    pm10?: number | null;
    uv_index?: number | null;
    grass_pollen?: number | null;
    olive_pollen?: number | null;
    birch_pollen?: number | null;
    ragweed_pollen?: number | null;
    alder_pollen?: number | null;
    mugwort_pollen?: number | null;
  };
}

function toNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Maps a WMO weather interpretation code to a concise English description.
 */
export function describeWmoWeatherCode(code: number | undefined): string {
  if (code === undefined || !Number.isFinite(code)) return "Unknown";
  return WMO_WEATHER_DESCRIPTIONS[code] ?? `Weather code ${code}`;
}

/**
 * Classifies a European Air Quality Index (EAQI) value into its standard category.
 */
export function classifyEuropeanAqi(aqi: number | null): string {
  if (aqi === null || !Number.isFinite(aqi)) return "Unknown";
  if (aqi <= 20) return "Good";
  if (aqi <= 40) return "Fair";
  if (aqi <= 60) return "Moderate";
  if (aqi <= 80) return "Poor";
  if (aqi <= 100) return "Very Poor";
  return "Extremely Poor";
}

export class OpenMeteoProvider {
  private readonly forecastUrl: string;
  private readonly airQualityUrl: string;
  private readonly geocodingUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: OpenMeteoProviderOptions = {}) {
    this.forecastUrl = options.forecastUrl ?? DEFAULT_FORECAST_URL;
    this.airQualityUrl = options.airQualityUrl ?? DEFAULT_AIR_QUALITY_URL;
    this.geocodingUrl = options.geocodingUrl ?? DEFAULT_GEOCODING_URL;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private async fetchJson<T>(url: string, label: string): Promise<T> {
    const response = await this.fetchFn(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(
        `Open-Meteo ${label} request failed (${response.status} ${response.statusText})`,
      );
    }

    return (await response.json()) as T;
  }

  async getWeatherAndAirQuality(
    options: WeatherAirQuery = {},
  ): Promise<WeatherAirReport> {
    const locationQuery = options.location?.trim() || "Madrid";
    const rawDays = options.days ?? 3;
    const days = Number.isFinite(rawDays)
      ? Math.min(7, Math.max(1, Math.floor(rawDays)))
      : 3;
    const timezone = options.timezone?.trim() || "Europe/Madrid";

    const hasExplicitCoords =
      typeof options.latitude === "number" &&
      Number.isFinite(options.latitude) &&
      typeof options.longitude === "number" &&
      Number.isFinite(options.longitude);

    let latitude: number;
    let longitude: number;
    let resolvedName: string;
    let resolvedAdmin1: string | undefined;
    let resolvedCountry: string | undefined;
    let geocodingRequestUrl: string | undefined;

    if (hasExplicitCoords) {
      latitude = options.latitude!;
      longitude = options.longitude!;
      resolvedName =
        options.location?.trim() ||
        `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
    } else {
      geocodingRequestUrl = `${this.geocodingUrl}?name=${encodeURIComponent(locationQuery)}&count=5&language=en&format=json`;
      const geocoding = await this.fetchJson<GeocodingResponse>(
        geocodingRequestUrl,
        "geocoding",
      );
      const results = geocoding.results ?? [];
      if (results.length === 0) {
        throw new Error(
          `Location not found via Open-Meteo geocoding: "${locationQuery}"`,
        );
      }

      const preferred =
        results.find((entry) => entry.country_code === "ES") ?? results[0];
      if (
        typeof preferred.latitude !== "number" ||
        !Number.isFinite(preferred.latitude) ||
        typeof preferred.longitude !== "number" ||
        !Number.isFinite(preferred.longitude)
      ) {
        throw new Error(
          `Geocoding result for "${locationQuery}" is missing valid coordinates`,
        );
      }

      latitude = preferred.latitude;
      longitude = preferred.longitude;
      resolvedName = preferred.name?.trim() || locationQuery;
      resolvedAdmin1 = preferred.admin1?.trim() || undefined;
      resolvedCountry = preferred.country?.trim() || undefined;
    }

    const forecastRequestUrl =
      `${this.forecastUrl}?latitude=${latitude}&longitude=${longitude}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max` +
      `&forecast_days=${days}&timezone=${encodeURIComponent(timezone)}`;

    const airQualityRequestUrl =
      `${this.airQualityUrl}?latitude=${latitude}&longitude=${longitude}` +
      `&current=european_aqi,pm2_5,pm10,uv_index,grass_pollen,olive_pollen,birch_pollen,ragweed_pollen,alder_pollen,mugwort_pollen` +
      `&timezone=${encodeURIComponent(timezone)}`;

    const [forecastResult, airQualityResult] = await Promise.allSettled([
      this.fetchJson<ForecastResponse>(forecastRequestUrl, "forecast"),
      this.fetchJson<AirQualityResponse>(airQualityRequestUrl, "air-quality"),
    ]);

    if (forecastResult.status === "rejected") {
      throw forecastResult.reason instanceof Error
        ? forecastResult.reason
        : new Error(String(forecastResult.reason));
    }

    const fetchedAt = new Date().toISOString();
    const forecast = forecastResult.value;
    const warnings: string[] = [];

    const currentWeatherCode =
      typeof forecast.current?.weather_code === "number" &&
      Number.isFinite(forecast.current.weather_code)
        ? forecast.current.weather_code
        : undefined;

    const current: WeatherAirReport["current"] = {
      temperatureC: toNullableNumber(forecast.current?.temperature_2m),
      apparentTemperatureC: toNullableNumber(
        forecast.current?.apparent_temperature,
      ),
      humidityPct: toNullableNumber(forecast.current?.relative_humidity_2m),
      windSpeedKmh: toNullableNumber(forecast.current?.wind_speed_10m),
      weatherSummary: describeWmoWeatherCode(currentWeatherCode),
    };
    if (forecast.current?.time) {
      current.time = forecast.current.time;
    }
    if (currentWeatherCode !== undefined) {
      current.weatherCode = currentWeatherCode;
    }

    const dailyTimes = forecast.daily?.time ?? [];
    const daily: DailyWeatherForecast[] = dailyTimes.map((date, idx) => {
      const rawCode = forecast.daily?.weather_code?.[idx];
      const weatherCode =
        typeof rawCode === "number" && Number.isFinite(rawCode)
          ? rawCode
          : undefined;
      const entry: DailyWeatherForecast = {
        date,
        weatherSummary: describeWmoWeatherCode(weatherCode),
        tempMinC: toNullableNumber(forecast.daily?.temperature_2m_min?.[idx]),
        tempMaxC: toNullableNumber(forecast.daily?.temperature_2m_max?.[idx]),
        precipitationProbMax: toNullableNumber(
          forecast.daily?.precipitation_probability_max?.[idx],
        ),
        uvIndexMax: toNullableNumber(forecast.daily?.uv_index_max?.[idx]),
      };
      if (weatherCode !== undefined) {
        entry.weatherCode = weatherCode;
      }
      return entry;
    });

    let airQuality: AirQualitySnapshot | null = null;
    if (airQualityResult.status === "fulfilled") {
      const aqCurrent = airQualityResult.value.current;
      if (aqCurrent) {
        const europeanAqi = toNullableNumber(aqCurrent.european_aqi);
        airQuality = {
          europeanAqi,
          aqiCategory: classifyEuropeanAqi(europeanAqi),
          pm25: toNullableNumber(aqCurrent.pm2_5),
          pm10: toNullableNumber(aqCurrent.pm10),
          uvIndex: toNullableNumber(aqCurrent.uv_index),
          pollen: {
            grass: toNullableNumber(aqCurrent.grass_pollen),
            olive: toNullableNumber(aqCurrent.olive_pollen),
            birch: toNullableNumber(aqCurrent.birch_pollen),
            ragweed: toNullableNumber(aqCurrent.ragweed_pollen),
            alder: toNullableNumber(aqCurrent.alder_pollen),
            mugwort: toNullableNumber(aqCurrent.mugwort_pollen),
          },
        };
      } else {
        warnings.push(
          "Air quality response did not include current measurements.",
        );
      }
    } else {
      const reason =
        airQualityResult.reason instanceof Error
          ? airQualityResult.reason.message
          : String(airQualityResult.reason);
      warnings.push(`Air quality data unavailable: ${reason}`);
    }

    const sources: SourceAttribution[] = [
      {
        provider: "open-meteo-forecast",
        attribution: "Weather forecast data by Open-Meteo.com (CC BY 4.0)",
        sourceUrl: forecastRequestUrl,
        fetchedAt,
      },
    ];

    if (airQualityResult.status === "fulfilled") {
      sources.push({
        provider: "open-meteo-air-quality",
        attribution:
          "Air quality and pollen data by Open-Meteo.com / CAMS (CC BY 4.0)",
        sourceUrl: airQualityRequestUrl,
        fetchedAt,
      });
    }

    if (geocodingRequestUrl) {
      sources.push({
        provider: "open-meteo-geocoding",
        attribution: "Geocoding data by Open-Meteo.com (CC BY 4.0)",
        sourceUrl: geocodingRequestUrl,
        fetchedAt,
      });
    }

    const location: WeatherAirReport["location"] = {
      name: resolvedName,
      latitude,
      longitude,
      timezone: forecast.timezone?.trim() || timezone,
    };
    if (resolvedAdmin1 !== undefined) location.admin1 = resolvedAdmin1;
    if (resolvedCountry !== undefined) location.country = resolvedCountry;

    return {
      location,
      current,
      daily,
      airQuality,
      warnings,
      sources,
    };
  }
}
