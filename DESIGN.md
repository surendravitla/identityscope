# Design notes

Why identityscope is built the way it is. Read this before changing the engine.

## Goals

1. Answer the recurring audit and operations questions about an ISC tenant without custom scripts.
2. Be safe to point at production: read-only, least privilege, no third-party services.
3. One report format that works everywhere: command line, scheduler, and a visual builder.
4. Small enough to review: three runtime dependencies, no native code.

## Architecture

```
report definition (YAML)
        │
        ▼
  engine (src/core) ── Transport ──► ISC APIs (HttpTransport, or the UI kit's SDK session)
        │
        ▼
  ReportResult (columns + cells)
        │
        ├─► XLSX / CSV / HTML / JSON writers (src/core/output)
        └─► runner (src/node): files, email, Teams/Slack/JSON webhooks, schedules
```

- `src/core` has no Node APIs, so the same engine runs in the CLI, the Docker scheduler and the
  browser-based UI Development Kit.
- `Transport` is the only way the engine reaches ISC. `HttpTransport` handles OAuth client credentials,
  token refresh, rate limits and retries; `SdkTransport` (in the UI kit) reuses the user's session.

## Decisions

**Declarative definitions instead of code.** Reports are data: they can be validated, diffed, reviewed
by auditors, edited in a form, and run unattended without executing user code. The cost is that very
unusual reports need the API directly; the `Transport` and `runReport` APIs remain available for that.

**Datasets map to specific APIs.** Search covers identities and the access model and scales well; list
APIs are used where search lacks the data (entitlement owners, uncorrelated accounts, campaigns,
certification decisions, access request states). Each dataset declares the scopes it needs, which feeds
the permissions table.

**Search paging with `searchAfter`, sorted by id.** A search window stops at 10,000 results. Sorting by
id and continuing after the last id has no such limit and returns each document once.

**Joins load the joined dataset once and index it.** Joined datasets (usually sources) are small, so an
in-memory index keyed by a lower-cased value is simpler and faster than per-row lookups.

**Rows are reduced to cells immediately.** The engine keeps only formatted cells and sort keys per row,
never the source documents, so memory grows with the report, not with the tenant.

**Filter placement is explicit.** `where` (base records), `expand.where` (list elements) and `filter`
(final rows) make it clear what a filter applies to, which matters when one identity becomes many rows.

**List semantics.** A filter on a field that holds a list matches if any element matches; negative
operators (`ne`, `notIn`, `notContains`, `isFalse`) require that none match. That is what people mean
by "has an account on X" and "has no account on X".

**Optional parameters remove their filter.** A comparison whose value is exactly an unset optional
parameter is dropped, so one report serves "all sources" and "one source".

**Scope is separate from parameters.** The runner's `scope` is ANDed after everything else and is not
reachable from parameters, so delegated recipients cannot widen their own data.

**Own XLSX writer.** An XLSX file is a ZIP of XML parts. Writing it directly (stored ZIP entries,
inline strings) avoids a large dependency tree, works in the browser, and guarantees that no cell
is ever a formula.

**Read-only allow-list, not a block-list.** New endpoints must be added deliberately, in one place.

## Testing

`src/test/mock-isc.ts` is a small fake tenant with ISC's paging rules (limit 250 for lists, 10,000 for
search, `searchAfter`), OAuth, token expiry and rate limiting. Every built-in report has a test with
expected rows. Excel output is parsed back with openpyxl and was also opened in LibreOffice. The UI
Development Kit component was exercised in Chrome against the same fake tenant.

## Ideas for later

- Saved report history and "what changed since last run" diffs.
- A per-dataset field discovery call that lists the tenant's actual identity attributes.
- More datasets: machine identities, SoD violations, workflows executions.
