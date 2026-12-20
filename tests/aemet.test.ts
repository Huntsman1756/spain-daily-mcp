import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { pack } from "tar-stream";
import { TtlCache } from "../src/cache.js";
import { AemetProvider, formatAemet } from "../src/providers/aemet.js";

const origin = "https://opendata.aemet.es";
const isoFuture = "2099-01-01T00:00:00Z";
const isoPast = "2000-01-01T00:00:00Z";

function cap(
  id: string,
  opts: {
    event?: string;
    expires?: string;
    status?: string;
    type?: string;
    refs?: string;
    headline?: string;
  } = {},
) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>${id}</identifier><sender>aemet@example.es</sender><sent>2025-01-01T00:00:00Z</sent>
  <status>${opts.status ?? "Actual"}</status><msgType>${opts.type ?? "Alert"}</msgType><scope>Public</scope>
  ${opts.refs ? `<references>${opts.refs}</references>` : ""}
  <info><language>es-ES</language><category>Met</category><event>${opts.event ?? "Heavy rain"}</event>
    <responseType>Monitor</responseType><urgency>Expected</urgency><severity>Moderate</severity><certainty>Likely</certainty>
    ${opts.headline ? `<headline>${opts.headline}</headline>` : ""}<expires>${opts.expires ?? isoFuture}</expires>
    <area><areaDesc>Madrid</areaDesc><geocode><valueName>INE</valueName><value>28000</value></geocode></area>
    <parameter><valueName>Nivel</valueName><value>Amarillo</value></parameter>
  </info>
</alert>`;
}

async function tarGzip(
  files: Array<{ name: string; xml: string }>,
): Promise<Uint8Array> {
  const archive = pack();
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    archive.on("data", (chunk: unknown) =>
      chunks.push(Buffer.from(chunk as Uint8Array)),
    );
    archive.on("end", () => resolve(Buffer.concat(chunks)));
    archive.on("error", reject);
  });
  for (const file of files)
    await new Promise<void>((resolve, reject) =>
      archive.entry({ name: file.name }, file.xml, (error) =>
        error ? reject(error) : resolve(),
      ),
    );
  archive.finalize();
  return gzipSync(await done);
}

function mockFetch(
  data: string | Uint8Array,
  options: { empty?: boolean } = {},
) {
  const calls: Array<{ url: string; headers: HeadersInit | undefined }> = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: init?.headers });
    if (calls.length === 1)
      return new Response(
        JSON.stringify({ estado: 200, datos: `${origin}/payload` }),
        { status: 200 },
      );
    if (options.empty) return new Response(new Uint8Array(0), { status: 200 });
    return new Response(typeof data === "string" ? data : Buffer.from(data), {
      status: 200,
    });
  }) as typeof fetch;
  return { fetchFn, calls };
}

test("parses current CAP alert in gzipped tar and excludes expired documents", async () => {
  const body = await tarGzip([
    {
      name: "nested/current.cap",
      xml: cap("current", { headline: "Rain expected" }),
    },
    { name: "old.xml", xml: cap("expired", { expires: isoPast }) },
    { name: "ignored.txt", xml: "not CAP" },
  ]);
  const { fetchFn } = mockFetch(body);
  const report = await new AemetProvider(
    new TtlCache(),
    "secret",
    fetchFn,
  ).getAlerts("61");
  assert.equal(report.totalMatches, 1);
  assert.equal(report.alerts[0]?.id, "current");
  assert.equal(report.alerts[0]?.areas[0], "Madrid");
  assert.match(formatAemet(report), /Rain expected/);
});

test("rejects missing keys, empty payloads, malformed CAP, and non AEMET links", async () => {
  await assert.rejects(
    new AemetProvider(new TtlCache()).getAlerts("61"),
    /Configure AEMET_API_KEY/,
  );
  const empty = mockFetch(new Uint8Array(), { empty: true });
  await assert.rejects(
    new AemetProvider(new TtlCache(), "secret", empty.fetchFn).getAlerts("61"),
    /empty response/,
  );
  const malformed = mockFetch("<not-cap>");
  await assert.rejects(
    new AemetProvider(new TtlCache(), "secret", malformed.fetchFn).getAlerts(
      "61",
    ),
    /Invalid CAP XML/,
  );
  const external = (async () =>
    new Response(
      JSON.stringify({ estado: 200, datos: "https://example.com/payload" }),
    )) as typeof fetch;
  await assert.rejects(
    new AemetProvider(new TtlCache(), "secret", external).getAlerts("61"),
    /Unexpected AEMET data link/,
  );
});

test("does not forward the API key to the data URL and caches the result", async () => {
  const body = await tarGzip([{ name: "current.cap", xml: cap("one") }]);
  const mocked = mockFetch(body);
  const provider = new AemetProvider(
    new TtlCache(),
    "top-secret",
    mocked.fetchFn,
  );
  await provider.getAlerts("61");
  await provider.getAlerts("61");
  assert.equal(mocked.calls.length, 2);
  assert.deepEqual(mocked.calls[0]?.headers, { api_key: "top-secret" });
  assert.equal(mocked.calls[1]?.headers, undefined);
  assert.equal(mocked.calls[1]?.url, `${origin}/payload`);
});

test("cancellation and update references replace earlier alerts", async () => {
  const body = await tarGzip([
    { name: "old.xml", xml: cap("old-id") },
    {
      name: "cancel.xml",
      xml: cap("cancel-id", {
        type: "Cancel",
        refs: "aemet@example.es,old-id,2025-01-01T00:00:00Z",
      }),
    },
    {
      name: "update.xml",
      xml: cap("update-id", {
        type: "Update",
        refs: "aemet@example.es,other-id,2025-01-01T00:00:00Z",
        headline: "Updated warning",
      }),
    },
  ]);
  const report = await new AemetProvider(
    new TtlCache(),
    "secret",
    mockFetch(body).fetchFn,
  ).getAlerts("61");
  assert.deepEqual(report.alerts.map((alert) => alert.id).sort(), [
    "update-id",
  ]);
});
