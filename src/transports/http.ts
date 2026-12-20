import crypto from "node:crypto";
import http from "node:http";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { AppConfig } from "../config.js";
import { createMcpServer, SERVER_INFO } from "../mcp/server.js";
import { SpainDailyService } from "../service.js";

const MCP_PROTOCOL_SUMMARY = "2026-07-28 (with 2025-* fallback)";

function setCorsHeaders(res: http.ServerResponse, origin?: string): void {
  res.setHeader("Vary", "Origin");
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, Authorization, mcp-session-id, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID",
  );
  res.setHeader("Access-Control-Expose-Headers", "mcp-session-id");
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  if (res.headersSent) return;
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [key, value] of Object.entries(extraHeaders)) {
    res.setHeader(key, value);
  }
  res.end(JSON.stringify(payload));
}

function sendJsonRpcError(
  res: http.ServerResponse,
  statusCode: number,
  code: number,
  message: string,
  extraHeaders: Record<string, string> = {},
): void {
  sendJson(
    res,
    statusCode,
    {
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    },
    extraHeaders,
  );
}

function sha256Digest(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function isBearerTokenValid(
  authHeader: string | string[] | undefined,
  expectedToken: string,
): boolean {
  const headerValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!headerValue) {
    return false;
  }

  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  if (!match) {
    return false;
  }

  const providedToken = match[1].trim();
  if (providedToken.length === 0) {
    return false;
  }

  return crypto.timingSafeEqual(
    sha256Digest(providedToken),
    sha256Digest(expectedToken),
  );
}

/**
 * Start a Streamable HTTP MCP server (MCP 2026-07-28 with 2025-* stateless fallback),
 * including a public `/health` endpoint, CORS headers, and optional Bearer auth.
 */
export async function startHttpServer(
  service: SpainDailyService,
  config: AppConfig,
): Promise<http.Server> {
  const mcpPath = config.http.path;
  const authToken = config.http.authToken;

  const mcpHandler = createMcpHandler(() => createMcpServer(service), {
    onerror: (err) => {
      console.error(`[${SERVER_INFO.name}] HTTP MCP handler error:`, err);
    },
  });
  const nodeMcpHandler = toNodeHandler(mcpHandler, {
    onerror: (err) => {
      console.error(`[${SERVER_INFO.name}] HTTP Node adapter error:`, err);
    },
  });

  const httpServer = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== config.http.allowedOrigin) {
      sendJson(res, 403, { error: "Origin not allowed" });
      return;
    }
    setCorsHeaders(res, origin);

    const method = (req.method ?? "GET").toUpperCase();
    const requestUrl = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? `${config.http.host}:${config.http.port}`}`,
    );
    const pathname = requestUrl.pathname;

    if (method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (method === "GET" && pathname === "/health") {
      sendJson(res, 200, {
        status: "ok",
        name: SERVER_INFO.name,
        version: SERVER_INFO.version,
        protocol: MCP_PROTOCOL_SUMMARY,
        authEnabled: Boolean(authToken),
        modules: service.getEnabledModules(),
      });
      return;
    }

    if (pathname === mcpPath) {
      if (authToken && !isBearerTokenValid(req.headers.authorization, authToken)) {
        sendJsonRpcError(
          res,
          401,
          -32001,
          "Unauthorized: valid Bearer token required.",
          { "WWW-Authenticate": "Bearer" },
        );
        return;
      }

      void nodeMcpHandler(req, res).catch((error: unknown) => {
        console.error(`[${SERVER_INFO.name}] HTTP MCP request error:`, error);
        if (!res.headersSent) {
          sendJsonRpcError(res, 500, -32603, "Internal server error.");
        }
      });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });

  httpServer.on("close", () => {
    void mcpHandler.close();
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      httpServer.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      httpServer.off("error", onError);
      resolve();
    };

    httpServer.once("error", onError);
    httpServer.once("listening", onListening);
    httpServer.listen(config.http.port, config.http.host);
  });

  console.error(
    `[${SERVER_INFO.name}] v${SERVER_INFO.version} listening on http://${config.http.host}:${config.http.port}${mcpPath} (health: /health, auth: ${authToken ? "bearer" : "disabled"})`,
  );

  return httpServer;
}
