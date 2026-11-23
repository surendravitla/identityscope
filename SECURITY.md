# Security

isc-reports reads identity data, which is sensitive. This page explains how the tool handles it and
how to report a problem.

## Threat model

| Risk | How it is handled |
| --- | --- |
| The tool changes or deletes data in a tenant | Every request goes through `assertReadOnly`, an allow-list of eight read-only endpoints (seven `GET`s and `POST /search/v1`, which is a read). Anything else throws before a request is sent. The UI Development Kit adapter applies the same check. |
| Credentials leak through files or logs | Secrets come from environment variables (`env:NAME` in configuration files); the loader warns when one is written in a file. Tokens and secrets never appear in logs or error messages, and webhook URLs are never logged. |
| Over-privileged credentials | The README lists the scope each dataset needs, so a dedicated identity can hold read permissions only. |
| Data reaches the wrong people | Emails carry data only as attachments; bodies show counts unless `previewRows` is set. Chat webhooks never receive rows. A job's `scope` is applied after the report's own filters and cannot be overridden by parameters. |
| Malicious values from source systems | HTML output escapes every value. Excel cells are written as inline text, never formulas. CSV cells that start with `=`, `+`, `-`, `@`, tab or carriage return get a leading apostrophe. Control characters that break XML are removed. |
| Report files accumulate | `output.keepDays` deletes the tool's own files (matched by exact name pattern) after the retention period. |
| Supply chain | Three runtime dependencies (`yaml`, `croner`, `nodemailer`), none of them with install scripts. The XLSX and ZIP writers are built in. |

## What you should do

- Run it with a personal access token of a dedicated reporting identity that has read permissions only.
- Keep the output folder and the email recipients as restricted as the data in the reports.
- Store secrets in a secret manager or CI secrets, not in files.

## Reporting a vulnerability

Please open a private security advisory on the repository instead of a public issue.
