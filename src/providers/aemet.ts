import { gunzipSync } from "node:zlib";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { extract } from "tar-stream";
import { z } from "zod";
import type { TtlCache } from "../cache.js";

export const AEMET_AREAS = [
  "esp",
  "61",
  "62",
  "63",
  "64",
  "65",
  "66",
  "67",
  "68",
  "69",
  "70",
  "71",
  "72",
  "73",
  "74",
  "75",
  "76",
  "77",
  "78",
  "79",
] as const;
const origin = "https://opendata.aemet.es";
const maximum = 16 * 1024 * 1024;

async function readBody(response: Response, maxBytes: number) {
  if (!response.ok || !response.body)
    throw new Error(`AEMET unavailable (HTTP ${response.status})`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("AEMET response exceeds size limit");
    }
    chunks.push(value);
  }
  if (!size)
    throw new Error("AEMET returned an empty response. Check API access.");
  return Buffer.concat(chunks);
}

async function documents(body: Buffer) {
  const data =
    body[0] === 0x1f && body[1] === 0x8b
      ? gunzipSync(body, { maxOutputLength: maximum })
      : body;
  if (data.subarray(0, 100).toString().trimStart().startsWith("<"))
    return [data];
  const files: Buffer[] = [];
  // Read TAR members in memory only. Never materialize archive paths.
  const archive = extract();
  archive.end(data);
  for await (const entry of archive) {
    const parts: Buffer[] = [];
    for await (const chunk of entry) parts.push(chunk as Buffer);
    if (
      entry.header.type === "file" &&
      /\.(xml|cap)$/i.test(entry.header.name)
    ) {
      files.push(Buffer.concat(parts));
    }
  }
  if (!files.length) throw new Error("AEMET returned no CAP documents");
  return files;
}

const parser = new XMLParser({
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false,
  isArray: (name) => ["info", "area", "parameter"].includes(name),
});
const infoSchema = z.object({
  language: z.string().optional(),
  event: z.string(),
  severity: z.string(),
  headline: z.string().optional(),
  onset: z.string().optional(),
  effective: z.string().optional(),
  expires: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  area: z.array(z.object({ areaDesc: z.string() })).min(1),
  parameter: z
    .array(z.object({ valueName: z.string(), value: z.string() }))
    .optional(),
});
const alertSchema = z.object({
  identifier: z.string(),
  status: z.string(),
  msgType: z.string(),
  references: z.string().optional(),
  info: z.array(infoSchema).optional(),
});

function parseCap(file: Buffer) {
  const xml = file.toString("utf8");
  if (/<!DOCTYPE/i.test(xml) || XMLValidator.validate(xml) !== true)
    throw new Error("Invalid CAP XML");
  const alert = alertSchema.safeParse(parser.parse(xml).alert);
  if (!alert.success) throw new Error("Unrecognized AEMET CAP document");
  return alert.data;
}

export class AemetProvider {
  constructor(
    private cache: TtlCache,
    private key?: string,
    private fetchFn: typeof fetch = fetch,
  ) {}

  async getAlerts(area: string, limit = 20) {
    const key = this.key;
    if (!key)
      throw new Error(
        "Configure AEMET_API_KEY on the server to enable official alerts.",
      );
    const url = `${origin}/opendata/api/avisos_cap/ultimoelaborado/area/${area}`;
    const { value } = await this.cache.getOrSet(
      "aemet:" + area,
      300,
      async () => {
        const request = async (
          target: string,
          headers?: Record<string, string>,
        ) => {
          try {
            return await this.fetchFn(target, {
              headers,
              redirect: "error",
              signal: AbortSignal.timeout(10000),
            });
          } catch {
            throw new Error("Could not reach AEMET");
          }
        };
        const raw = await readBody(await request(url, { api_key: key }), 65536);
        let metadata;
        try {
          metadata = z
            .object({ estado: z.coerce.number(), datos: z.url() })
            .parse(JSON.parse(raw.toString()));
        } catch {
          throw new Error("Invalid AEMET response. Check API access.");
        }
        const target = new URL(metadata.datos);
        if (
          metadata.estado !== 200 ||
          target.origin !== origin ||
          target.username ||
          target.password
        ) {
          throw new Error("Unexpected AEMET data link or response status");
        }
        const files = await documents(
          await readBody(await request(target.href), maximum),
        );
        return {
          records: files.map(parseCap),
          fetchedAt: new Date().toISOString(),
        };
      },
    );
    const replaced = new Set<string>();
    for (const record of value.records) {
      if (
        record.status === "Actual" &&
        ["Cancel", "Update"].includes(record.msgType)
      ) {
        for (const ref of record.references?.split(/\s+/) ?? [])
          replaced.add(ref.split(",")[1]);
      }
    }
    const alerts = value.records.flatMap((record) => {
      if (
        record.status !== "Actual" ||
        !["Alert", "Update"].includes(record.msgType) ||
        replaced.has(record.identifier)
      )
        return [];
      const infos = record.info ?? [];
      if (!infos.length) throw new Error("Incomplete AEMET alert");
      const language =
        infos.find((i) => i.language?.startsWith("es"))?.language ??
        infos[0].language;
      return infos
        .filter(
          (i) => i.language === language && Date.parse(i.expires) > Date.now(),
        )
        .map((i) => ({
          id: record.identifier,
          event: i.event,
          headline: i.headline,
          severity: i.severity,
          level: i.parameter?.find((p) => /nivel/i.test(p.valueName))?.value,
          areas: i.area.map((a) => a.areaDesc),
          onset: i.onset ?? i.effective,
          expires: i.expires,
        }));
    });
    return {
      area,
      totalMatches: alerts.length,
      alerts: alerts.slice(0, limit),
      warnings:
        alerts.length > limit
          ? ["Additional alerts omitted. Check AEMET for full coverage."]
          : [],
      source: {
        provider: "aemet",
        attribution: "Agencia Estatal de Meteorología (AEMET OpenData)",
        sourceUrl: "https://www.aemet.es/es/eltiempo/prediccion/avisos",
        fetchedAt: value.fetchedAt,
      },
    };
  }
}

export function formatAemet(
  report: Awaited<ReturnType<AemetProvider["getAlerts"]>>,
) {
  return [
    `### AEMET · ${report.totalMatches} current or upcoming warnings`,
    ...report.alerts.map(
      (a) =>
        `- ${a.level ?? a.severity} · ${a.headline ?? a.event} · ${a.areas.join(", ")} · ${a.onset ?? "Start unavailable"} – ${a.expires}`,
    ),
    "Check AEMET for the latest official instructions.",
  ].join("\n");
}
