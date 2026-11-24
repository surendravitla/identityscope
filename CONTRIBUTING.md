# Contributing

Thank you for helping. A few rules keep IdentityScope safe for everyone:

- **Read-only, always.** New ISC calls must be read-only and added to the allow-list in
  `src/core/transport.ts` with a test. Anything that changes a tenant will not be accepted.
- **No secrets in output.** Tokens, passwords and secret-like source settings never reach the page,
  logs, files or chat messages.
- **Tests.** `npm test` must pass. Add mock data to `src/test/mock-isc.ts` for new endpoints.
- **New reports** are YAML files in `reports/`; `identityscope validate <file>` checks them.
- **Plain words** in the screen: say what to do, not how the API works.

Build: `npm ci && npm run build && npm test`. Windows program: `node scripts/build-exe.mjs` (see the
script for the Node.js versions it needs).
