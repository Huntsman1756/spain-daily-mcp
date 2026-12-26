import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { it } from "node:test";
import { SERVER_INFO } from "../src/mcp/server.js";

// npm runs tests from the package root.
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));

it("keeps package.json, lockfile, server.json and the server version in step", () => {
  const pkg = read("package.json");
  const lock = read("package-lock.json");
  const registry = read("server.json");
  assert.equal(SERVER_INFO.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
  assert.equal(registry.version, pkg.version);
  assert.equal(registry.packages[0].version, pkg.version);
  assert.equal(registry.packages[0].identifier, pkg.name);
  assert.equal(registry.name, pkg.mcpName);
  assert.ok(registry.description.length <= 100, "The registry allows 100 characters.");
});

it("keeps the User-Agent versions in src/providers in step", () => {
  const pkg = read("package.json");
  const dir = "src/providers";
  const pattern = /spain-daily-mcp\/(\d+\.\d+\.\d+)/g;
  let found = 0;
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".ts")) continue;
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    for (const match of source.matchAll(pattern)) {
      found += 1;
      assert.equal(match[1], pkg.version, `${file} User-Agent version`);
    }
  }
  assert.ok(found > 0, "Expected User-Agent strings in src/providers.");
});
