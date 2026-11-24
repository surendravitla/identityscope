# Security

identityscope reads identity data, which is sensitive. This page explains how the tool handles it and
how to report a problem.

## Threat model

| Risk | How it is handled |
| --- | --- |
| The tool changes or deletes data in a tenant | Every request goes through `assertReadOnly`, an allow-list of sixteen read-only endpoints (fifteen `GET`s and `POST /search/v1`, which is a read). Anything else throws before a request is sent. The UI Development Kit adapter applies the same check. |
| Credentials leak through files or logs | Secrets come from environment variables (`env:NAME` in configuration files); the loader warns when one is written in a file. Tokens and secrets never appear in logs or error messages, and webhook URLs are never logged. |
| Over-privileged credentials | The README lists the scope each dataset needs, so a dedicated identity can hold read permissions only. |
| Data reaches the wrong people | Emails carry data only as attachments; bodies show counts unless `previewRows` is set. Chat webhooks never receive rows. A job's `scope` is applied after the report's own filters and cannot be overridden by parameters. |
| Report files emailed to the wrong people | Every recipient must be an active ISC identity with that exact email, checked when the schedule is saved and again before each send; leavers are always refused. Shared mailboxes and lists must be allowed one by one and only when no identity has that address. Mail requires TLS (implicit or STARTTLS). Each delivery is logged in `logs/deliveries.log` (time, report, rows, recipients). |
| Connector diagnostics | Test connection, ping cluster and peek (`POST /sources/v1/{id}/connector/...`) change nothing, but make the Virtual Appliance contact the application, and peek returns live objects. They are refused by the allow-list unless the request is marked as a diagnostic, which the screen does only when diagnostics are switched on (off by default) and the user confirms each action. Peek is limited to 25 objects, password-like attributes are hidden, results are shown and not saved, and every use is written to `logs/diagnostics.log`. |
| Source configuration | Shown with every value under a password, secret, token, key or credential field hidden, and encrypted values hidden. |
| Local history | `history.json` (next to the schedules, owner-only) keeps, per tenant and check, the numbers and status of past checks and the identifiers of rows already seen (for example a source name, or a time, action and person of a failed change), so it can tell what is new. It holds no full report data and is never sent anywhere. Delete it to start over. |
| Alerts | Chat messages (Teams, Slack, JSON) carry counts, check statuses and error causes with names, emails and IDs removed, never rows. Emails go only to active ISC identities, as before. |
| Saved secrets | The token, mail password and webhook addresses the screen saves for automatic runs are kept in `~/.identityscope/secrets.json` with owner-only permissions, never in the schedules file and never sent to the page. Environment variables take precedence. |
| Sign in with SailPoint | Authorization code flow with PKCE (S256) and a random single-use `state` (expires after 10 minutes), so a sign-in started elsewhere or replayed is refused. The sign-in page address comes from the tenant's own `/oauth/info`. Tokens live only in memory, are refreshed while the screen runs and are never written to disk; only the tenant address and client ID are saved (`settings.json`). A sign-in cannot be saved for automatic runs. The user works with their own ISC permissions. |
| The local report screen | Listens on 127.0.0.1 only; every API call needs a random key from the address; other host names and origins are refused; strict content security policy; no secrets returned to the page. |
| Malicious values from source systems | HTML output escapes every value. Excel cells are written as inline text, never formulas. CSV cells that start with `=`, `+`, `-`, `@`, tab or carriage return get a leading apostrophe. Control characters that break XML are removed. |
| Report files accumulate | `output.keepDays` deletes the tool's own files (matched by exact name pattern) after the retention period. |
| Supply chain | Three runtime dependencies (`yaml`, `croner`, `nodemailer`), none of them with install scripts. The XLSX and ZIP writers are built in. |

## What you should do

- People running reports by hand: use Sign in with SailPoint so each person has only their own access.
- Automatic runs: a personal access token of a dedicated reporting identity that has read permissions only.
- Keep the output folder and the email recipients as restricted as the data in the reports.
- Store secrets in a secret manager or CI secrets, not in files.

## Reporting a vulnerability

Please open a private security advisory on the repository instead of a public issue.
