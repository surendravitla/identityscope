# IdentityScope: one page for the team that decides whether it may run

Someone in your organisation wants to run IdentityScope against a SailPoint Identity Security Cloud
(ISC) tenant and your controls stopped it. This page is what you need to decide. Every statement
here can be checked in the source, which is public and MIT-licensed:
https://github.com/surendravitla/identityscope

## What it is

A reporting and health-check tool for ISC. It runs on the user's own computer, opens a screen in
their browser on `127.0.0.1`, reads from the tenant's API and shows reports. There is no server
component, no account to create and no vendor cloud.

## What it does to the tenant

Nothing. It reads.

- Every call to ISC passes one function, `assertReadOnly` in `src/core/transport.ts`. It holds a
  list of 47 allowed calls: 46 `GET`s and `POST /search/v1`, which is ISC's search and is a read.
  Any other call is refused before it is sent.
- Three more calls exist for connector diagnostics (test connection, ping cluster, peek). They
  change nothing in the tenant but make a Virtual Appliance contact the application. They are off
  by default, need a setting switched on, and the user confirms each one. Every use is logged.
- It cannot create, change or delete identities, accounts, access, sources, workflows or settings.

Give it a personal access token or API client that holds read scopes only. The README lists the 29
read scopes and what each is for. With read-only credentials the tenant itself enforces the limit.

## Where it connects

| To | When |
|---|---|
| The tenant's API host (`<tenant>.api.identitynow.com` or your vanity address) | Always; this is its purpose |
| A mail server, or a Teams, Slack or other webhook address | Only if the user sets one up for scheduled summaries. Webhooks receive counts, never rows |
| Nothing else | No telemetry, no update check, no licence check, no analytics |

The screen is served on `127.0.0.1` only, on a random port, and every request needs a random key
created at start. Other computers on the network cannot reach it.

## What it stores on the computer

Everything is in one folder, `.identityscope` in the user's home folder.

- **Nothing about a tenant is saved unless the user ticks a box.** Without it, the tenant address,
  client ID and secret live in memory and are gone when the program closes.
- **Saved secrets** (only when chosen) are in `secrets.json`, encrypted with AES-256-GCM. On Windows
  the key is protected by Windows data protection (DPAPI) for that user on that computer.
- **Reports the user downloads** are files they save themselves, like any export.
- **History** keeps counts per check, and, if the user takes snapshots, the tenant's configuration
  (no passwords: fields named like a secret are removed before saving).
- `identityscope forget --yes` removes saved secrets, the tenant list and the remembered sign-in.
  Deleting the folder removes everything.

## What you are being asked to allow

There are three ways to run it. Pick the one that fits your controls.

| Form | What runs | How to check it |
|---|---|---|
| Signed edition | `node.exe` exactly as published by the Node.js project, signed by the OpenJS Foundation, plus IdentityScope as one readable script, `identityscope.cjs` | The signature on `node.exe` (Properties → Digital Signatures), and the SHA-256 of the zip against `SHA256SUMS.txt`. Allow by publisher |
| `IdentityScope.exe` | Node.js with IdentityScope inside, as one file. Not signed, so SmartScreen does not know it | SHA-256 against `SHA256SUMS.txt` of the release. Allow by file hash |
| npm package `identityscope` | The Node.js you already have | `npm view identityscope dist.integrity`, and the source |

The script in the signed edition is not signed; the signature covers Node.js only. If you want to
review what runs, `identityscope.cjs` is plain JavaScript built from the public source, and you can
build it yourself: `npm ci`, `npm run build`, `node scripts/build-node-zip.mjs --out <folder>`.

It needs no administrator rights, installs no service or driver, and writes nothing outside the
user's own folders. Scheduled runs, if the user turns them on, are ordinary Windows scheduled tasks
under that user.

## What it depends on

Node.js, and three libraries: `yaml`, `croner` and `nodemailer`. The Excel, PDF, Word and zip
writers are part of the tool. `package-lock.json` pins exact versions.

## Honest limits

- It is maintained by one person. There is no company, support contract or SLA behind it.
- `IdentityScope.exe` is not code-signed yet. The plan is in `CODE_SIGNING_POLICY.md`.
- "Read-only" describes what the tool sends. What it may read is decided by the credentials you
  give it, so use a dedicated identity with read scopes.

## Reporting a problem

Open a private security advisory on the repository. `SECURITY.md` has the full threat model.
