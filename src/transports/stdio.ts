import {
  serveStdio,
  type StdioServerHandle,
} from "@modelcontextprotocol/server/stdio";
import { createMcpServer, SERVER_INFO } from "../mcp/server.js";
import { SpainDailyService } from "../service.js";

/**
 * Start the MCP server using the stdio transport (MCP 2026-07-28 with 2025-* fallback).
 * All diagnostic logs are written strictly to stderr so stdout remains
 * clean for JSON-RPC messages.
 */
export function startStdioServer(
  service: SpainDailyService,
): StdioServerHandle {
  const handle = serveStdio(() => createMcpServer(service), {
    onerror: (err) => {
      console.error(`[${SERVER_INFO.name}] Stdio transport error:`, err);
    },
  });

  const modules = service.getEnabledModules().join(", ");
  console.error(
    `[${SERVER_INFO.name}] v${SERVER_INFO.version} running on stdio (modules: ${modules || "none"})`,
  );

  return handle;
}
