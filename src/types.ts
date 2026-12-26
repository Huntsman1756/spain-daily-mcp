export interface SourceAttribution {
  provider: string;
  attribution: string;
  sourceUrl?: string;
  fetchedAt: string; // ISO-8601 UTC
}

export interface HourlyElectricityPrice {
  hour: number; // 0-23
  datetime: string; // ISO-8601
  priceEurMwh: number;
  priceEurKwh: number;
}

export interface ElectricityPricesReport {
  date: string; // YYYY-MM-DD
  geo: string;
  currency: "EUR";
  hourly: HourlyElectricityPrice[];
  averageEurKwh: number;
  cheapestHour: HourlyElectricityPrice | null;
  mostExpensiveHour: HourlyElectricityPrice | null;
  requestedWindow?: {
    start: string;
    lastHourStart: string;
    durationHours: number;
    averageEurKwh: number;
    estimatedCostEur?: number;
  } | null;
  best2HourWindow: {
    startHour: number;
    endHour: number;
    averageEurKwh: number;
  } | null;
  source: SourceAttribution;
}

export const FUEL_TYPES = [
  "gasolina95",
  "gasolina98",
  "gasoleoA",
  "gasoleoPremium",
  "glp",
] as const;

export type FuelType = (typeof FUEL_TYPES)[number];

export interface FuelStationPrice {
  id: string;
  brand: string;
  address: string;
  municipality: string;
  province: string;
  postalCode: string;
  schedule?: string;
  latitude?: number;
  longitude?: number;
  fuelType: FuelType;
  priceEurPerLiter: number;
  distanceKm?: number;
}

export interface FuelSearchReport {
  fuelType: FuelType;
  filters: {
    province?: string;
    municipality?: string;
    postalCode?: string;
    radiusKm?: number;
    sortBy?: "distance" | "price";
  };
  updatedAt?: string;
  totalMatches: number;
  stations: FuelStationPrice[];
  warnings?: string[];
  source: SourceAttribution;
}

export interface TrafficIncident {
  id: string;
  road?: string;
  province?: string;
  autonomousCommunity?: string;
  municipality?: string;
  severity: string;
  cause: string;
  subCause?: string;
  direction?: string;
  startTime?: string;
  latitude?: number;
  longitude?: number;
  description?: string;
}

export interface TrafficIncidentsReport {
  filters: {
    road?: string;
    province?: string;
    severity?: string;
    cause?: string;
  };
  totalMatches: number;
  /** Matches that are roadworks; these are listed after all other incidents. */
  roadworksMatches: number;
  incidents: TrafficIncident[];
  source: SourceAttribution;
}

export interface DailyWeatherForecast {
  date: string; // YYYY-MM-DD
  weatherCode?: number;
  weatherSummary: string;
  tempMinC: number | null;
  tempMaxC: number | null;
  precipitationProbMax?: number | null;
  uvIndexMax?: number | null;
}

export interface AirQualitySnapshot {
  europeanAqi: number | null;
  aqiCategory: string;
  pm25: number | null;
  pm10: number | null;
  uvIndex: number | null;
  pollen: {
    grass: number | null;
    olive: number | null;
    birch: number | null;
    ragweed: number | null;
    alder: number | null;
    mugwort: number | null;
  };
}

export interface WeatherAirReport {
  location: {
    name: string;
    admin1?: string;
    country?: string;
    latitude: number;
    longitude: number;
    timezone: string;
  };
  current: {
    time?: string;
    temperatureC: number | null;
    apparentTemperatureC?: number | null;
    humidityPct?: number | null;
    windSpeedKmh?: number | null;
    weatherCode?: number;
    weatherSummary: string;
  };
  daily: DailyWeatherForecast[];
  airQuality: AirQualitySnapshot | null;
  warnings: string[];
  sources: SourceAttribution[];
}

export interface CulturalEvent {
  id: string;
  title: string;
  city: string;
  free: boolean;
  price?: string;
  startDate?: string;
  endDate?: string;
  time?: string;
  venue?: string;
  address?: string;
  district?: string;
  url?: string;
  description?: string;
}

export interface CulturalEventsReport {
  city: string;
  filters: {
    query?: string;
    freeOnly?: boolean;
    fromDate?: string;
    toDate?: string;
    district?: string;
  };
  totalMatches: number;
  events: CulturalEvent[];
  source: SourceAttribution;
}

export interface DailyBriefingReport {
  renfe?: import("./providers/renfe.js").RenfeReport;
  holidays?: Pick<import("./providers/holidays.js").HolidayReport, "nextHoliday" | "bridges">;
  alerts?: Awaited<ReturnType<import("./providers/aemet.js").AemetProvider["getAlerts"]>>;
  date: string;
  location: string;
  electricity?: ElectricityPricesReport;
  weatherAir?: WeatherAirReport;
  traffic?: TrafficIncidentsReport;
  culture?: CulturalEventsReport;
  fuel?: FuelSearchReport;
  warnings: string[];
  sources: SourceAttribution[];
}
