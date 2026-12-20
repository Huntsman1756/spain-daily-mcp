## Summary

Describe what this pull request changes and why.

## Related Issue

Closes #(issue number)

## Checklist

- [ ] Code uses ESM TypeScript imports with `.js` extensions (`NodeNext`)
- [ ] All MCP tools remain strictly read-only (`readOnlyHint: true`)
- [ ] Data sources use official/public APIs only (zero scraping) and include `SourceAttribution`
- [ ] No secrets, tokens, `.env` files, personal usernames, or local machine paths are included
- [ ] Unit/integration tests added or updated (using mocked `fetch`, no live network calls)
- [ ] `npm run check`, `npm run build`, `npm run test:build`, and `npm test` pass locally
- [ ] Documentation (`README.md`, `.env.example`, `CHANGELOG.md`) updated if applicable
