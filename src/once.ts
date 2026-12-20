import { readFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { createMcpServer } from "./mcp/server.js";

export async function runOnce(
  server: ReturnType<typeof createMcpServer>,
  [command, name, input = "{}", ...extra]: string[],
): Promise<void> {
  if (command === "tools" && name !== undefined) {
    throw new Error("Usage: tools");
  }
  if (command === "call" && (!name || extra.length)) {
    throw new Error("Usage: call <name> [json|-]");
  }
  const args = JSON.parse(input === "-" ? readFileSync(0, "utf8") : input);
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new Error("Tool arguments must be a JSON object");
  }

  // Reuse MCP validation, defaults and error handling without opening a port.
  const client = new Client({ name: "local-cli", version: "1.0.0" });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(remote), client.connect(local)]);
    const result = command === "tools"
      ? await client.listTools()
      : await client.callTool({ name, arguments: args });
    process.stdout.write(JSON.stringify(result) + "\n");
    if (result.isError) process.exitCode = 1;
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}
