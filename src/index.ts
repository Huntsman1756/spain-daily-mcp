#!/usr/bin/env node
import { loadConfig, TransportModeSchema, type CliOverrides } from "./config.js";
import { createMcpServer, SERVER_INFO } from "./mcp/server.js";
import { SpainDailyService } from "./service.js";
import { startHttpServer } from "./transports/http.js";
import { startStdioServer } from "./transports/stdio.js";

interface ParsedCli {
  help: boolean;
  overrides: CliOverrides;
}

function printHelp(): void {
  const helpText = [
    `${SERVER_INFO.name} v${SERVER_INFO.version} — Read-only MCP server for official Spanish daily public data`,
    "",
    "Usage:",
    "  spain-daily-mcp [options]",
    "",
    "  tools                  List tools and input schemas as JSON",
    "  call <name> [json|-]   Run once with JSON arguments (- reads stdin)",
    "",
    "Options:",
    "  --transport <stdio|http>   Transport mode (default: stdio)",
    "  --host <host>              HTTP bind host (default: 127.0.0.1)",
    "  --port <port>              HTTP bind port (default: 3000)",
    "  --path <path>              HTTP MCP endpoint path (default: /mcp)",
    "  --auth-token <token>       Bearer token required on HTTP MCP endpoint",
    "  --config <file>            Path to JSON configuration file",
    "  --timezone <tz>            Default IANA timezone (default: Europe/Madrid)",
    "  -h, --help                 Show this help message and exit",
  ].join("\n");
  process.stdout.write(`${helpText}\n`);
}

function requireFlagValue(
  flag: string,
  inlineValue: string | undefined,
  argv: string[],
  index: number,
): { value: string; nextIndex: number } {
  if (inlineValue !== undefined) {
    if (inlineValue.length === 0) {
      throw new Error(`Flag ${flag} requires a non-empty value.`);
    }
    return { value: inlineValue, nextIndex: index };
  }

  const nextValue = argv[index + 1];
  if (nextValue === undefined || nextValue.startsWith("-")) {
    throw new Error(`Flag ${flag} requires a value.`);
  }
  return { value: nextValue, nextIndex: index + 1 };
}

function parseCliArgs(argv: string[]): ParsedCli {
  const overrides: CliOverrides = {};
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const rawArg = argv[i];
    if (rawArg === "--help" || rawArg === "-h") {
      help = true;
      continue;
    }

    const eqIndex = rawArg.indexOf("=");
    const flag = eqIndex >= 0 ? rawArg.slice(0, eqIndex) : rawArg;
    const inlineValue = eqIndex >= 0 ? rawArg.slice(eqIndex + 1) : undefined;

    switch (flag) {
      case "--transport": {
        const { value, nextIndex } = requireFlagValue(
          flag,
          inlineValue,
          argv,
          i,
        );
        i = nextIndex;
        overrides.transport = TransportModeSchema.parse(value);
        break;
      }
      case "--host": {
        const { value, nextIndex } = requireFlagValue(
          flag,
          inlineValue,
          argv,
          i,
        );
        i = nextIndex;
        overrides.host = value;
        break;
      }
      case "--port": {
        const { value, nextIndex } = requireFlagValue(
          flag,
          inlineValue,
          argv,
          i,
        );
        i = nextIndex;
        const parsedPort = Number.parseInt(value, 10);
        if (
          !Number.isInteger(parsedPort) ||
          String(parsedPort) !== value.trim() ||
          parsedPort < 1 ||
          parsedPort > 65535
        ) {
          throw new Error(
            `Invalid --port value "${value}". Must be an integer between 1 and 65535.`,
          );
        }
        overrides.port = parsedPort;
        break;
      }
      case "--path": {
        const { value, nextIndex } = requireFlagValue(
          flag,
          inlineValue,
          argv,
          i,
        );
        i = nextIndex;
        overrides.httpPath = value;
        break;
      }
      case "--auth-token": {
        const { value, nextIndex } = requireFlagValue(
          flag,
          inlineValue,
          argv,
          i,
        );
        i = nextIndex;
        overrides.authToken = value;
        break;
      }
      case "--config": {
        const { value, nextIndex } = requireFlagValue(
          flag,
          inlineValue,
          argv,
          i,
        );
        i = nextIndex;
        overrides.configPath = value;
        break;
      }
      case "--timezone": {
        const { value, nextIndex } = requireFlagValue(
          flag,
          inlineValue,
          argv,
          i,
        );
        i = nextIndex;
        overrides.timezone = value;
        break;
      }
      default:
        throw new Error(`Unknown CLI argument: ${rawArg}`);
    }
  }

  return { help, overrides };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const once = argv[0] === "tools" || argv[0] === "call";
  const { help, overrides } = parseCliArgs(once ? [] : argv);
  if (help) {
    printHelp();
    return;
  }

  const config = loadConfig(overrides);
  const service = new SpainDailyService(config);

  if (once) {
    const { runOnce } = await import("./once.js");
    await runOnce(createMcpServer(service), argv);
    return;
  }

  if (config.transport === "http") {
    const httpServer = await startHttpServer(service, config);

    const shutdown = (): void => {
      console.error(`[${SERVER_INFO.name}] Shutting down HTTP server...`);
      httpServer.close(() => {
        process.exit(0);
      });
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return;
  }

  const stdioHandle = startStdioServer(service);
  const shutdownStdio = (): void => {
    void stdioHandle.close().finally(() => {
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdownStdio);
  process.once("SIGTERM", shutdownStdio);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[${SERVER_INFO.name}] Fatal error: ${message}`);
  process.exit(1);
});
