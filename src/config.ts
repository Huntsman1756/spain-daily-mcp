import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export const TransportModeSchema = z.enum(["stdio", "http"]);
export type TransportMode = z.infer<typeof TransportModeSchema>;

const HttpConfigSchema = z.object({
  host: z.string().min(1).default("127.0.0.1"),
  port: z.number().int().min(1).max(65535).default(3000),
  path: z.string().startsWith("/").default("/mcp"),
  allowedOrigin: z.url().refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && url.origin === value;
  }, "Expected an HTTP(S) origin without a path or trailing slash").optional(),
  authToken: z.string().min(1).optional(),
});

const CacheConfigSchema = z.object({
  trafficTtlSeconds: z.number().int().min(30).default(300),
  energyTtlSeconds: z.number().int().min(60).default(1800),
  weatherTtlSeconds: z.number().int().min(60).default(900),
  cultureTtlSeconds: z.number().int().min(60).default(3600),
  maxEntries: z.number().int().min(50).default(500),
});

const EndpointsConfigSchema = z.object({
  reePvpcBaseUrl: z
    .string()
    .url()
    .default(
      "https://apidatos.ree.es/es/datos/mercados/precios-mercados-tiempo-real",
    ),
  mitecoFuelBaseUrl: z
    .string()
    .url()
    .default(
      "https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres",
    ),
  dgtDatex2Url: z
    .string()
    .url()
    .default(
      "https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v36.xml",
    ),
  madridCultureUrl: z
    .string()
    .url()
    .default(
      "https://datos.madrid.es/egob/catalogo/206974-0-agenda-eventos-culturales-100.json",
    ),
  openMeteoForecastUrl: z
    .string()
    .url()
    .default("https://api.open-meteo.com/v1/forecast"),
  openMeteoAirQualityUrl: z
    .string()
    .url()
    .default("https://air-quality-api.open-meteo.com/v1/air-quality"),
  openMeteoGeocodingUrl: z
    .string()
    .url()
    .default("https://geocoding-api.open-meteo.com/v1/search"),
});

export const AppConfigSchema = z.object({
  aemetApiKey: z.string().min(1).optional(),
  transport: TransportModeSchema.default("stdio"),
  http: HttpConfigSchema.prefault({}),
  defaultTimezone: z.string().min(1).default("Europe/Madrid"),
  cache: CacheConfigSchema.prefault({}),
  endpoints: EndpointsConfigSchema.prefault({}),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;

export interface CliOverrides {
  transport?: TransportMode;
  host?: string;
  port?: number;
  httpPath?: string;
  authToken?: string;
  configPath?: string;
  timezone?: string;
}

function parseOptionalInt(value: string | undefined): number | undefined {
  if (!value || value.trim() === "") return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function parseOptionalString(value: string | undefined): string | undefined {
  if (!value || value.trim() === "") return undefined;
  return value.trim();
}

function readJsonConfigFile(filePath: string): Record<string, unknown> {
  const resolved = path.resolve(filePath);
  const raw = fs.readFileSync(resolved, "utf-8");
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Config file at ${resolved} must contain a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) result[key] = value;
  }
  return result as Partial<T>;
}

export function loadConfig(
  overrides: CliOverrides = {},
  env: NodeJS.ProcessEnv = process.env,
): AppConfig {
  const configFile = overrides.configPath ?? env.SPAIN_MCP_CONFIG;
  const fileConfig =
    configFile && configFile.trim() !== "" ? readJsonConfigFile(configFile) : {};

  const fileHttp =
    typeof fileConfig.http === "object" && fileConfig.http !== null
      ? (fileConfig.http as Record<string, unknown>)
      : {};
  const fileCache =
    typeof fileConfig.cache === "object" && fileConfig.cache !== null
      ? (fileConfig.cache as Record<string, unknown>)
      : {};
  const fileEndpoints =
    typeof fileConfig.endpoints === "object" && fileConfig.endpoints !== null
      ? (fileConfig.endpoints as Record<string, unknown>)
      : {};

  const merged = {
    ...fileConfig,
    ...stripUndefined({
      aemetApiKey: parseOptionalString(env.AEMET_API_KEY),
      transport: overrides.transport ?? parseOptionalString(env.SPAIN_MCP_TRANSPORT),
      defaultTimezone:
        overrides.timezone ?? parseOptionalString(env.SPAIN_MCP_TIMEZONE),
    }),
    http: {
      ...fileHttp,
      ...stripUndefined({
        host: overrides.host ?? parseOptionalString(env.SPAIN_MCP_HOST),
        port: overrides.port ?? parseOptionalInt(env.SPAIN_MCP_PORT),
        path: overrides.httpPath ?? parseOptionalString(env.SPAIN_MCP_HTTP_PATH),
        allowedOrigin: parseOptionalString(env.SPAIN_MCP_ALLOWED_ORIGIN),
        authToken:
          overrides.authToken ?? parseOptionalString(env.SPAIN_MCP_AUTH_TOKEN),
      }),
    },
    cache: {
      ...fileCache,
      ...stripUndefined({
        trafficTtlSeconds: parseOptionalInt(env.SPAIN_MCP_CACHE_TTL_TRAFFIC),
        energyTtlSeconds: parseOptionalInt(env.SPAIN_MCP_CACHE_TTL_ENERGY),
        weatherTtlSeconds: parseOptionalInt(env.SPAIN_MCP_CACHE_TTL_WEATHER),
        cultureTtlSeconds: parseOptionalInt(env.SPAIN_MCP_CACHE_TTL_CULTURE),
      }),
    },
    endpoints: {
      ...fileEndpoints,
      ...stripUndefined({
        reePvpcBaseUrl: parseOptionalString(env.REE_PVPC_BASE_URL),
        mitecoFuelBaseUrl: parseOptionalString(env.MITECO_FUEL_BASE_URL),
        dgtDatex2Url: parseOptionalString(env.DGT_DATEX2_URL),
        madridCultureUrl: parseOptionalString(env.MADRID_CULTURE_URL),
      }),
    },
  };

  return AppConfigSchema.parse(merged);
}
