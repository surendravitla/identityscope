# Security

IdentityScope reads identity data, which is sensitive. This page explains how the tool handles it and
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
| Configuration snapshots | The change history keeps, per tenant and day, the configuration of sources, transforms, identity profiles, roles, access profiles and workflows in `changes/` next to the schedules (owner-only files, at most 400 days). Values under password, secret, token, key or credential fields and encrypted values are removed before saving. They contain host names and settings, so keep the folder as restricted as the tenant's configuration. |
| Audit evidence pack | Built in memory and downloaded by the user; nothing is sent anywhere. The last three packs stay in the screen's memory until it closes. SHA-256 fingerprints let auditors detect changes; they are not a signature, so hand the zip over through a channel you trust. |
| Partner overview (many tenants) | `tenants.json` (owner-only) holds customer names, tenant addresses and client IDs. Each tenant's client secret is stored separately in the owner-only secrets file as `ISC_TENANT_<ID>_SECRET`, is tested before it is saved and is never sent to the screen. Each tenant gets its own connection through the same read-only allow-list, its own history, and results are never mixed between tenants. Only https tenant addresses are accepted. Removing a tenant removes its secret. Ask customers for credentials of a read-only identity, and keep the computer that holds them as protected as the customers' own admin accounts. The scheduled summary carries customer names, counts and check statuses, never people's names. |
| Report packs | A pack contains report definitions only (no data, no credentials). Imports are validated, shown before they are added, never replace ready-made reports and only write to the reports folder. |
| Alerts | Chat messages (Teams, Slack, JSON) carry counts, check statuses and error causes with names, emails and IDs removed, never rows. Emails go only to active ISC identities, as before. |
| Saved secrets | The token, mail password, webhook addresses and partner-tenant secrets the screen saves for automatic runs are kept in `~/.identityscope/secrets.json`, encrypted with AES-256-GCM (each value bound to its name, so a changed or moved value is detected). The key is in `secrets.key`: on Windows it is protected by Windows data protection (DPAPI) for the signed-in user on that computer, so a copy of the folder, a backup or another user cannot read the secrets; on macOS and Linux it is protected by owner-only file permissions only. Files from earlier versions are encrypted on first use. Secrets that cannot be opened are never overwritten. Never in the schedules file, never sent to the page. Environment variables take precedence. The Health check shows how secrets are protected. |
| Sign in with SailPoint | Authorization code flow with PKCE (S256) and a random single-use `state` (expires after 10 minutes), so a sign-in started elsewhere or replayed is refused. The sign-in page address comes from the tenant's own `/oauth/info`. Tokens live only in memory, are refreshed while the screen runs and are never written to disk; only the tenant address and client ID are saved (`settings.json`). A sign-in cannot be saved for automatic runs. The user works with their own ISC permissions. |
| Support file | Built on this computer and only downloaded (Help → Download a support file). Versions, settings, schedules, recent errors and log lines, with tokens, secrets, email addresses, tenant addresses, URLs' hosts, IDs and user folder names removed. Job names you chose are kept, so read it before sending. |
| New version check | Only in builds that name a release address, and only when the user clicks **Check now** or turned on checking at start. It asks the release page for the latest version number; nothing about the user or the tenant is sent. |
| API credentials | Reads the list of personal access tokens and API clients (two GETs on the allow-list; nothing can be created, changed or deleted). ISC does not return token values; any field named like a secret, password or key is dropped before anything else sees it, so a client secret is never shown, saved or exported. |
| Warnings page | Only search and list reads already on the allow-list. Two small files are kept on this computer, owner-only: `identity-counts.json` (dates and two numbers per tenant) and `isc-admins-seen.json` (identity IDs of people with an ISC user level at the last look, to mark new ones). The end-date attribute name is checked to contain only letters, digits and `_` before it is used. The reminder email draft opens in your own mail program; IdentityScope sends nothing. |
| Accepted exceptions | Kept on this computer only, owner-only (`exceptions.json`): the check, the item's key (for example a person's name), the reason, who accepted it and until when. Nothing is written to ISC; an exception only hides that item in IdentityScope's own checks until its end date, and every one stays on record. |
| Stopping a job | **Stop** ends a job at its next request to ISC. A stopped instant check saves nothing partial. |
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
