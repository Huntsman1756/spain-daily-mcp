# Security Policy

## Supported Versions

Security fixes are applied to the current release line:

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately using **GitHub Private Vulnerability Reporting** (under the repository's **Security -> Advisories** tab) so maintainers can investigate, patch, and coordinate disclosure responsibly.

When reporting a vulnerability, please include:

- A clear description of the issue and potential impact.
- Steps to reproduce or a minimal proof of concept.
- Affected version, Node.js version, and transport mode (`stdio` or `http`).

You can expect an initial acknowledgment within **72 hours**, followed by regular status updates until a fix or mitigation is released.

## Security Architecture Notes

- **Read-Only Tools:** Every MCP tool is strictly read-only (`readOnlyHint: true`, `destructiveHint: false`) and performs no filesystem writes or shell execution.
- **No Upstream Credentials:** All built-in providers query public unauthenticated endpoints.
- **Optional HTTP Bearer Authentication:** When exposing the Streamable HTTP transport (`--transport http`), set `SPAIN_MCP_AUTH_TOKEN` (or `--auth-token`) to require a Bearer token verified with constant-time SHA-256 comparison (`crypto.timingSafeEqual`). Keep `SPAIN_MCP_HOST=127.0.0.1` unless deploying behind a TLS-terminating reverse proxy.
