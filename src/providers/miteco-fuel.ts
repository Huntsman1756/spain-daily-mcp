import type {
  FuelSearchReport,
  FuelStationPrice,
  FuelType,
} from "../types.js";

const DEFAULT_MITECO_BASE_URL =
  "https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres";
const LEGACY_MITECO_BASE_URL =
  "https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres";
// Both hosts serve the same official dataset, so either can stand in for the other.
const OFFICIAL_MITECO_BASE_URLS = [
  DEFAULT_MITECO_BASE_URL,
  LEGACY_MITECO_BASE_URL,
];
const USER_AGENT = "spain-daily-mcp/0.4.2";
const REQUEST_TIMEOUT_MS = 12_000;

const FUEL_FIELD_MAP: Record<FuelType, string> = {
  gasolina95: "Precio Gasolina 95 E5",
  gasolina98: "Precio Gasolina 98 E5",
  gasoleoA: "Precio Gasoleo A",
  gasoleoPremium: "Precio Gasoleo Premium",
  glp: "Precio Gases licuados del petróleo",
};

/**
 * Normalized Spanish province names and aliases mapped to official 2-digit INE/MITECO province codes (01-52).
 */
const PROVINCE_CODE_MAP: Record<string, string> = {
  alava: "01",
  araba: "01",
  "araba/alava": "01",
  "alava/araba": "01",
  albacete: "02",
  alicante: "03",
  alacant: "03",
  "alicante/alacant": "03",
  "alacant/alicante": "03",
  "alicante / alacant": "03",
  "alacant / alicante": "03",
  almeria: "04",
  avila: "05",
  badajoz: "06",
  "illes balears": "07",
  "islas baleares": "07",
  baleares: "07",
  balears: "07",
  "balears (illes)": "07",
  mallorca: "07",
  menorca: "07",
  ibiza: "07",
  eivissa: "07",
  barcelona: "08",
  burgos: "09",
  caceres: "10",
  cadiz: "11",
  castellon: "12",
  castello: "12",
  "castellon/castello": "12",
  "castello/castellon": "12",
  "castellon / castello": "12",
  "castello / castellon": "12",
  "ciudad real": "13",
  cordoba: "14",
  "a coruna": "15",
  "la coruna": "15",
  coruna: "15",
  "coruna (a)": "15",
  cuenca: "16",
  girona: "17",
  gerona: "17",
  granada: "18",
  guadalajara: "19",
  gipuzkoa: "20",
  guipuzcoa: "20",
  huelva: "21",
  huesca: "22",
  jaen: "23",
  leon: "24",
  lleida: "25",
  lerida: "25",
  "la rioja": "26",
  rioja: "26",
  "rioja (la)": "26",
  lugo: "27",
  madrid: "28",
  malaga: "29",
  murcia: "30",
  navarra: "31",
  nafarroa: "31",
  ourense: "32",
  orense: "32",
  asturias: "33",
  "principado de asturias": "33",
  oviedo: "33",
  palencia: "34",
  "las palmas": "35",
  palmas: "35",
  "palmas (las)": "35",
  pontevedra: "36",
  salamanca: "37",
  "santa cruz de tenerife": "38",
  "s.c. tenerife": "38",
  "sc tenerife": "38",
  tenerife: "38",
  cantabria: "39",
  santander: "39",
  segovia: "40",
  sevilla: "41",
  soria: "42",
  tarragona: "43",
  teruel: "44",
  toledo: "45",
  valencia: "46",
  "valencia/valencia": "46",
  "valencia / valencia": "46",
  valladolid: "47",
  bizkaia: "48",
  vizcaya: "48",
  zamora: "49",
  zaragoza: "50",
  ceuta: "51",
  melilla: "52",
};

interface MitecoRawStation {
  [key: string]: string | undefined;
}

interface MitecoApiResponse {
  Fecha?: string;
  ListaEESSPrecio?: unknown;
  ResultadoConsulta?: unknown;
}

/**
 * Normalizes Spanish text by removing diacritics, collapsing whitespace, and lowercasing.
 */
function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Names a municipality can be asked by: each side of a bilingual "A/B" name, and
 * the official trailing-article form ("Coruña (A)") in reading order ("A Coruña").
 */
function municipalityNames(value: string): string[] {
  const full = normalizeText(value);
  return [full, ...full.split("/")].flatMap((part) => {
    const name = part.trim();
    const article = /^(.+?) \((el|la|los|las|l'|els|les|a|o|as|os|es|sa|ses)\)$/.exec(name);
    if (!article) return [name];
    const [, rest, prefix] = article;
    return [name, `${prefix}${prefix.endsWith("'") ? "" : " "}${rest}`];
  });
}

function stationMunicipalityName(entry: MitecoRawStation): string {
  return entry["Municipio"]?.trim() || entry["Localidad"]?.trim() || "";
}

/**
 * Resolves a Spanish province name or 2-digit INE code to an official 2-digit province code.
 */
function resolveProvinceCode(province: string | undefined): string | null {
  if (!province || province.trim() === "") return null;
  const normalized = normalizeText(province);

  if (/^\d{2}$/.test(normalized)) {
    const num = Number.parseInt(normalized, 10);
    if (num >= 1 && num <= 52) {
      return normalized;
    }
  }

  return PROVINCE_CODE_MAP[normalized] ?? null;
}

/**
 * Parses a Spanish-formatted decimal string (e.g. "1,499") into a positive finite number.
 * Returns null if the value is empty, non-numeric, or <= 0.
 */
export function parseSpanishDecimal(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;

  const normalized = trimmed.replace(",", ".");
  const parsed = Number(normalized);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  return parsed;
}

/**
 * Parses a Spanish-formatted coordinate string (which may be negative or zero).
 */
function parseCoordinate(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;

  const parsed = Number(trimmed.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Provider for official Spanish fuel station prices from MITECO Geoportal.
 */
export class MitecoFuelProvider {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(options?: { baseUrl?: string; fetchFn?: typeof fetch }) {
    this.baseUrl = (options?.baseUrl ?? DEFAULT_MITECO_BASE_URL).replace(
      /\/+$/,
      "",
    );
    this.fetchFn = options?.fetchFn ?? fetch;
  }

  /**
   * Fetches the dataset, trying the other official host if the first one fails.
   * Custom base URLs are never redirected to another host.
   */
  private async fetchStations(
    path: string,
  ): Promise<{ url: string; payload: MitecoApiResponse }> {
    const baseUrls = OFFICIAL_MITECO_BASE_URLS.includes(this.baseUrl)
      ? [
          this.baseUrl,
          ...OFFICIAL_MITECO_BASE_URLS.filter((url) => url !== this.baseUrl),
        ]
      : [this.baseUrl];

    let firstError: unknown;
    for (const baseUrl of baseUrls) {
      const url = `${baseUrl}${path}`;
      try {
        return { url, payload: await this.fetchPayload(url) };
      } catch (error) {
        firstError ??= error;
      }
    }
    throw firstError;
  }

  private async fetchPayload(url: string): Promise<MitecoApiResponse> {
    const response = await this.fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (response.status === 503) {
      throw new Error(
        "MITECO Geoportal fuel service is temporarily unavailable (HTTP 503).",
      );
    }

    if (!response.ok) {
      throw new Error(
        `MITECO Geoportal fuel API error: HTTP ${response.status} ${response.statusText}`.trim(),
      );
    }

    const payload = (await response.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return null;
      throw error;
    })) as MitecoApiResponse | null;
    if (
      !Array.isArray(payload?.ListaEESSPrecio) ||
      (payload.ResultadoConsulta !== undefined && payload.ResultadoConsulta !== "OK")
    ) {
      throw new Error("MITECO Geoportal fuel API returned an invalid response.");
    }
    return payload;
  }

  /**
   * Finds the cheapest fuel stations matching the given fuel type and optional location filters.
   */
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
    const { latitude, longitude, radiusKm, sortBy } = options ?? {};
    if ((latitude === undefined || longitude === undefined) &&
        (latitude !== longitude || radiusKm !== undefined || sortBy === "distance")) {
      throw new Error("Provide both latitude and longitude for distance searches.");
    }
    const fuelType: FuelType = options?.fuelType ?? "gasolina95";
    const provinceFilter = options?.province?.trim() || undefined;
    const municipalityFilter = options?.municipality?.trim() || undefined;
    const postalCodeFilter = options?.postalCode?.trim() || undefined;

    const rawLimit = options?.limit ?? 10;
    const limit = Math.min(
      50,
      Math.max(1, Math.trunc(Number.isFinite(rawLimit) ? rawLimit : 10)),
    );

    const provinceCode = resolveProvinceCode(provinceFilter);
    const fetchedAt = new Date().toISOString();
    const { url, payload } = await this.fetchStations(
      provinceCode ? `/FiltroProvincia/${provinceCode}` : "/",
    );
    const rawStations = payload.ListaEESSPrecio as MitecoRawStation[];

    const priceField = FUEL_FIELD_MAP[fuelType];
    const normalizedProvinceFilter = provinceFilter
      ? normalizeText(provinceFilter)
      : undefined;
    const normalizedMunicipalityFilter = municipalityFilter
      ? normalizeText(municipalityFilter)
      : undefined;

    const inProvince = (entry: MitecoRawStation): boolean => {
      if (!normalizedProvinceFilter) return true;
      const stationProvince = entry["Provincia"]?.trim() ?? "";
      const stationProvinceCode =
        entry["IDProvincia"]?.trim() || resolveProvinceCode(stationProvince);
      const matchesCode =
        provinceCode !== null &&
        stationProvinceCode !== null &&
        stationProvinceCode === provinceCode;
      return (
        matchesCode ||
        normalizeText(stationProvince).includes(normalizedProvinceFilter)
      );
    };
    const stations = rawStations.filter(
      (entry) => entry && typeof entry === "object" && inProvince(entry),
    );

    // Exact-or-partial is decided on every station, before fuel and price filters.
    const wantedNames = municipalityFilter
      ? municipalityNames(municipalityFilter)
      : [];
    const isExact = (name: string) =>
      municipalityNames(name).some((alias) => wantedNames.includes(alias));
    const exact = stations.some((entry) => isExact(stationMunicipalityName(entry)));
    // "Las Rozas" is listed as "Rozas de Madrid (Las)"; "La Coruña" as "Coruña (A)".
    const partialTerms = normalizedMunicipalityFilter
      ? [
          normalizedMunicipalityFilter,
          normalizedMunicipalityFilter.replace(/^(el|la|los|las|a|o|as|os) /, ""),
        ]
      : [];
    const isPartial = (name: string, term: string) =>
      municipalityNames(name).some((alias) => alias.includes(term));
    const partialTerm = partialTerms.find((term) =>
      stations.some((entry) => isPartial(stationMunicipalityName(entry), term)),
    );
    const matchesMunicipality = (name: string) => {
      if (!normalizedMunicipalityFilter) return true;
      if (exact) return isExact(name);
      return partialTerm !== undefined && isPartial(name, partialTerm);
    };

    const warnings: string[] = [];
    if (municipalityFilter && !exact) {
      const partial = [...new Set(stations.map(stationMunicipalityName))]
        .filter(matchesMunicipality);
      if (partial.length > 0) {
        warnings.push(
          `No municipality is named exactly "${municipalityFilter}"; showing partial matches: ${partial.slice(0, 5).join(", ")}${partial.length > 5 ? ", …" : ""}.`,
        );
      }
    }

    const matches: FuelStationPrice[] = [];

    for (let i = 0; i < stations.length; i++) {
      const entry = stations[i];

      const price = parseSpanishDecimal(entry[priceField]);
      if (price === null) continue;

      const stationProvince = entry["Provincia"]?.trim() ?? "";
      const stationMunicipality = stationMunicipalityName(entry);
      const stationPostalCode = entry["C.P."]?.trim() ?? "";

      if (!matchesMunicipality(stationMunicipality)) continue;

      if (postalCodeFilter) {
        if (!stationPostalCode.startsWith(postalCodeFilter)) {
          continue;
        }
      }

      const brand = entry["Rótulo"]?.trim() || "";
      const address = entry["Dirección"]?.trim() ?? "";
      const id =
        entry["IDEESS"]?.trim() ||
        `${stationPostalCode || "unknown"}-${i}`;

      const lat = parseCoordinate(entry["Latitud"]);
      const lon = parseCoordinate(entry["Longitud (WGS84)"]);
      let distanceKm: number | undefined;
      if (latitude !== undefined && longitude !== undefined) {
        if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
        const rad = Math.PI / 180;
        const a = Math.sin((lat - latitude) * rad / 2) ** 2 +
          Math.cos(latitude * rad) * Math.cos(lat * rad) * Math.sin((lon - longitude) * rad / 2) ** 2;
        distanceKm = 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
        if (radiusKm !== undefined && distanceKm > radiusKm) continue;
      }
      matches.push({
        id,
        brand,
        address,
        municipality: stationMunicipality,
        province: stationProvince,
        postalCode: stationPostalCode,
        schedule: entry["Horario"]?.trim() || undefined,
        latitude: lat, longitude: lon, distanceKm,
        fuelType,
        priceEurPerLiter: price,
      });
    }

    matches.sort((a, b) =>
      (sortBy === "distance" ? (a.distanceKm ?? 0) - (b.distanceKm ?? 0) : 0) ||
      a.priceEurPerLiter - b.priceEurPerLiter,
    );

    const updatedAt =
      typeof payload?.Fecha === "string" && payload.Fecha.trim() !== ""
        ? payload.Fecha.trim()
        : undefined;

    return {
      fuelType,
      filters: {
        ...(latitude !== undefined ? { radiusKm, sortBy: sortBy ?? "price" } : {}),
        ...(provinceFilter ? { province: provinceFilter } : {}),
        ...(municipalityFilter ? { municipality: municipalityFilter } : {}),
        ...(postalCodeFilter ? { postalCode: postalCodeFilter } : {}),
      },
      ...(updatedAt ? { updatedAt } : {}),
      totalMatches: matches.length,
      ...(warnings.length > 0 ? { warnings } : {}),
      stations: matches.slice(0, limit).map(station => station.distanceKm === undefined
        ? station : { ...station, distanceKm: Number(station.distanceKm.toFixed(3)) }),
      source: {
        provider: "miteco-fuel",
        attribution:
          "Fuel price data provided by Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO Geoportal)",
        sourceUrl: url,
        fetchedAt,
      },
    };
  }
}
