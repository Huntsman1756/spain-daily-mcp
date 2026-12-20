import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));

function run(args: string[], input?: string) {
  return spawnSync(process.execPath, [entry, ...args], {
    encoding: "utf8", input, timeout: 10000,
  });
}

it("lists MCP schemas as a single JSON document", () => {
  const result = run(["tools"]);
  assert.equal(result.status, 0, result.stderr);
  const { tools } = JSON.parse(result.stdout);
  assert.ok(tools.some((tool: { name: string }) => tool.name === "get_daily_briefing"));
});

it("rejects non-object stdin without starting a server", () => {
  const result = run(["call", "get_daily_briefing", "-"], "[]");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /JSON object/);
});

it("returns a failure status on invalid tool arguments", () => {
  const result = run(["call", "get_daily_briefing", "-"], '{"fuel_type":"unknown"}');
  assert.equal(result.status, 1);
  assert.ok(result.stderr || JSON.parse(result.stdout).isError);
});

it("answers MCP 2026-07-28 tools/list over stdio without initialize", () => {
  const request = {
    jsonrpc: "2.0", id: 1, method: "tools/list",
    params: {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  };
  const result = run([], JSON.stringify(request) + "\n");
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout);
  assert.equal(response.id, 1);
  assert.ok(response.result.tools.length);
  assert.equal(response.result._meta["io.modelcontextprotocol/serverInfo"].name, "spain-daily-mcp");
});
