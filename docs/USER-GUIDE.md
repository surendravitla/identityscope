# IdentityScope user guide

Version 0.31.1. This guide lists every screen and report, where to find it, how to run it, an
example of what you get, how to read it and what to do next. It is built from the same help text
the tool shows under **? Help**, so it matches what you see.

IdentityScope only reads from Identity Security Cloud. It never changes anything in your tenant.

## Contents

- [Getting started](#getting-started)
- [How every screen works](#how-every-screen-works)
- [Reports and schedules](#reports-and-schedules)
- [Instant check and All tenants](#instant-check-and-all-tenants)
- [Investigate](#investigate)
- [Warnings: joiners, movers, leavers](#warnings-joiners-movers-leavers)
- [Warnings: accounts](#warnings-accounts)
- [Warnings: provisioning](#warnings-provisioning)
- [Warnings: requests and reviews](#warnings-requests-and-reviews)
- [Warnings: threat signals](#warnings-threat-signals)
- [Logs](#logs)
- [Warnings: tenant health](#warnings-tenant-health)
- [Audit: reviews](#audit-reviews)
- [Audit: who has what](#audit-who-has-what)
- [Audit: samples](#audit-samples)
- [Audit: speed and history](#audit-speed-and-history)
- [Health: what changed](#health-what-changed)
- [Audit: evidence](#audit-evidence)
- [Go-Live Readiness](#go-live-readiness)
- [Tenant](#tenant)
- [Developer toolkit](#developer-toolkit)
- [Access Model](#access-model)
- [Insights and owner statements](#insights-and-owner-statements)
- [Non-employees (NERM)](#non-employees-nerm)
- [Ready-made reports](#ready-made-reports)
- [If something shows nothing](#if-something-shows-nothing)

## Getting started

1. **Start it.** Windows: unzip and double-click `IdentityScope.exe`. Node.js edition: `node bin/identityscope.js ui`. Your browser opens the local page; nothing is installed and nothing leaves your computer except calls to your own tenant.
   - **Windows says "Windows protected your PC".** This is expected: the exe is not code-signed, so SmartScreen shows "Unknown publisher". It is not a virus warning. First check the download is the original: in PowerShell run `Get-FileHash IdentityScope-<version>-windows.zip -Algorithm SHA256` and compare the result with that file's line in `SHA256SUMS.txt`. If they match, click **More info**, then **Run anyway**.
   - **Your company blocks unknown exe files.** Use the Node.js edition (`IdentityScope-<version>-node.zip`): the same program for an installed Node.js 22 or later, with no exe.
2. **Create a sign-in in ISC.** In ISC, create a personal access token (Preferences > Personal Access Tokens) or an API client with the read scopes listed under *Permissions* in the README. An org admin's token sees everything; a narrower one sees less and the tool tells you what it could not read.
3. **Connect.** Enter the tenant address (for example `acme.api.identitynow.com`), the client ID and the client secret. The secret is kept only in memory, or in an encrypted file only you can read if you tick *Remember*.
4. **Run the health check.** Press **Health check** at the top right. It tells you which features your sign-in can use.
5. **Find anything.** Press **Ctrl+K** and type what you are looking for, for example "who approved" or "unused rules".

## How every screen works

1. Open the section from the bar at the top, then the page in the row under it, then the tab (the path is given with each feature below).
2. Set the options next to the button (period, source, attribute).
3. Press the blue button. A progress line shows what is being read. Large tenants take longer; you can open other tabs meanwhile.
4. Read the numbers at the top, then the table. Yellow notes say what the result is based on and what was left out.
5. Type in **Filter** to narrow the table. **Excel**, **CSV** and **HTML** download everything, not only what is shown.
6. Press **? Help** on any screen for the same explanation you find here.

## Reports and schedules

### Reports

Ready-made reports and the ones you build. Pick a report, fill in its options and press Preview (first 500 records, quick) or Run report (everything).

- **Where:** Reports
- **Run it:** press **Preview or Run report**
- **Example:** Pick "Terminated identities with active accounts", press Run report: one row per identity and account, e.g. "Carl Diaz · Active Directory · carl.diaz · enabled". Download as Excel.
- **How to read it:**
  - "Show: Count by" turns any report into a summary: one row per value with how many.
  - Click a column heading to sort; type in "Filter these rows" to search what is shown.
  - Downloads (Excel, CSV, HTML) always contain every row, also when the screen shows only the first part.
- **What to do next:**
  - Customize makes your own copy you can change with drop-downs.
  - New report: pick what a row is (identities, accounts, access...), add filters, choose columns, save.
  - Schedule this report sends it by email or Teams on a schedule.
- **Needs:** Depends on the data: search needs sp:search:read; accounts, entitlements and sources need their read permissions. The Health check shows what your sign-in can read.

### Schedules

Send reports or the instant check by email or Teams/Slack automatically, using Windows Task Scheduler.

- **Where:** Reports > Schedules
- **Run it:** press **New schedule**
- **Example:** Run "Provisioning failures" every weekday at 07:00 and send it to the IAM team's active ISC identities.
- **How to read it:**
  - Email goes only to addresses of active identities in ISC (shared mailboxes can be allowed one by one).
  - Chat messages carry counts and check results only, never names.
- **What to do next:**
  - "Only when something is new or got worse" keeps alerts quiet on good days.
  - Automatic runs need "Remember my tenant" with a token of a read-only reporting identity, because sign-ins expire.
- **Needs:** The saved token needs read access to what the scheduled reports read.

## Instant check and All tenants

![Instant check](images/instant-check.jpg)

*Instant check (demo tenant, made-up data)*

![Provisioning errors: what has not succeeded yet, and what went through on a later try](images/retries.jpg)

*Provisioning errors: what has not succeeded yet, and what went through on a later try (demo tenant, made-up data)*

### Instant check

Every daily check in one click. Each tile is green (fine), amber (look at it) or red (act now), based on the limits you set.

- **Where:** Health > Instant check
- **Run it:** press **Run all checks**
- **Example:** A red tile "Provisioning failures: 37 (12 new)" with a link to the rows behind it.
- **How to read it:**
  - "N new" means rows that were not there at the previous check, so you see what changed since yesterday.
  - The small line is the trend: the value of each past check, kept on this computer.
  - Grey "(last time)" tiles show the previous result until you run the checks again.
  - "Could not check" usually means the sign-in or token lacks a permission for that check.
- **What to do next:**
  - Click a tile for the rows behind it, how to fix it and a link to the full report.
  - Limits sets when a check turns amber or red, the period it looks at, or switches it off.
  - Schedules > New schedule > "Instant check" with "only when something is new or got worse" gives a quiet daily alert.
- **Needs:** Each check needs read access to its data (search, sources, VA clusters, workflows, campaigns, access requests).

### All tenants (partner overview)

The instant check of every tenant you look after, side by side: sandbox, QA and production of one company, or each customer of a partner.

- **Where:** All tenants
- **Run it:** press **Refresh**
- **Example:** One row per saved tenant: sources down, failures, stuck requests. Click a number to open that report in that tenant.
- **How to read it:**
  - Each row is one tenant; each column one check. Green is OK, amber needs a look, red is a problem, grey could not be checked.
  - "new" marks a check that is new or worse since that tenant's previous check.
  - Rows with problems come first. Click a number for the cause and how to fix it; Open switches to that tenant with all pages.
- **What to do next:**
  - Schedule "All tenants" daily (Schedules page) to get one summary by email or Teams, only when something is new or worse.
  - Use a read-only token for each tenant: the overview never changes anything, but a read-only identity keeps it that way by design.
- **Needs:** Per tenant: the read scopes the instant check uses (search, sources, account activities, events, clusters, workflows, campaigns, access request status).

## Investigate

![Access map of one identity](images/access-map.jpg)

*Access map of one identity (demo tenant, made-up data)*

![Non-human identities](images/non-human.jpg)

*Non-human identities (demo tenant, made-up data)*

### Identity lookup

One identity on one page: lifecycle state, manager, every account, all access, the last 30 days of provisioning, access requests and audit events.

- **Where:** Investigate > Identity or source > Identity
- **Run it:** Type a name
- **Example:** Search "carl": his lifecycle state, manager, 4 accounts, 23 access items, last 30 days of provisioning, and one timeline of everything that happened to him.
- **How to read it:**
  - The coloured lines at the top are hints: red needs action (locked account, failed provisioning), amber is worth checking (disabled account, no manager or email).
  - "Assigned directly" means the entitlement was given on its own, not through a role or access profile.
- **What to do next:**
  - Use it for "why can't this identity log in" and "why does this identity have this access".
  - Open in ISC jumps to the identity in the admin console.
- **Needs:** Search (identities, account activities, events); access requests need an admin.

### Incident pack and leaver proof

On the page of one identity: the incident pack puts everything known about the identity in one file; the leaver proof shows which accounts are closed, which are still open, and when each change happened.

- **Where:** Investigate > Identity or source
- **Run it:** Find an identity, then Incident pack or Leaver proof
- **Example:** "1 account is still enabled: carl on Active Directory".
- **How to read it:**
  - Dates come from the events ISC still holds.
  - An account with no date was changed before that period or outside ISC.
- **What to do next:**
  - Send the incident pack to the security team.
  - Give the leaver proof to the auditor, or act on what is still enabled.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

### Source lookup

Every source with its connection status and last aggregation; click one for counts, aggregations, errors, configuration and what depends on it.

- **Where:** Investigate > Identity or source > Source
- **Run it:** Click a source
- **Example:** Active Directory: healthy, last good aggregation 02:10, 4,812 accounts, 31 uncorrelated, used by 2 identity profiles.
- **How to read it:**
  - "Last successful aggregation" comes from audit events, so it only reaches back as far as ISC keeps them.
  - "Used by" lists the identity profiles that read this source; a failing authoritative source affects every identity in that profile.
  - The configuration hides passwords, secrets, keys and encrypted values.
- **What to do next:**
  - Open in ISC goes to the source's configuration (Admin > Connections > Sources).
  - Connector diagnostics (test connection, ping VA cluster, peek) are off until you turn them on, and ask before every action.
- **Needs:** Sources, accounts and entitlements read; diagnostics need source admin rights.

### Ownership

Who owns every source, role, access profile, entitlement, workflow and identity profile, what has no owner, and what is owned by identities who left.

- **Where:** Investigate > Identity or source > Ownership
- **Run it:** Type an owner
- **Example:** Everything "Frank Ito" owns: 3 roles, 12 access profiles, 2 sources, 40 entitlements, to hand over before he leaves.
- **How to read it:**
  - Owners who left or no longer exist cannot approve requests or review access, so those requests and reviews get stuck.
  - "Not found" means the owner identity no longer exists.
- **What to do next:**
  - Hand over the objects listed under "Owned by identities who left" (Excel download for the handover).
  - Click an owner to see everything they own before they change jobs.
- **Needs:** Read access to sources, roles, access profiles, entitlements, workflows and identity profiles.

### Stuck requests

Access requests still running after the limit, the phase each is in and on whom it waits, with the sources ISC keeps re-sending the same change to.

- **Where:** Investigate > Request > Stuck requests
- **Run it:** press **Find stuck requests**
- **Example:** "VPN Users for Kim · running 3.2 days · Provisioning for 3 days · waiting for the change to be made on the application".
- **How to read it:**
  - ISC shows a request as pending until its last phase ends, even after it was approved.
  - A churning source fills the queue that requests wait in.
- **What to do next:**
  - Waiting for an approver: remind or reassign in ISC. Waiting in provisioning: check the source, its Virtual Appliance and Warnings > Provisioning loops.
- **Needs:** An org admin token for all requests; sp:search:read on account activities.

### Request trail

Every access request in the period with each approval step: who decided, approved or rejected, their comment and when, and how the request ended.

- **Where:** Investigate > Request > Request trail
- **Run it:** press **Build the trail**
- **Example:** "VPN Users for Eve, requested by Dana · 1. Frank approved ‘ok for 90 days' · 2. Ida approved · completed". Also how fast each approver decides.
- **How to read it:**
  - "Was" shows the original approver when a step was forwarded or reassigned.
  - A request with no approval step was auto-approved or needed no approval.
  - "How fast approvers decide" times each step from the step before it (or from submission) to the decision.
  - The download has one row per approval step.
- **What to do next:**
  - Give the download to auditors as approval evidence.
  - Requests that failed after approval: check the error on the request and the source.
- **Needs:** An org admin token (idn:access-request-status:read); other users only see their own requests.

### Approver chain

For every access profile, role and requestable entitlement: who approves a request, in what order, and who approves a revoke.

- **Where:** Investigate > Request > Who approves what
- **Run it:** press **Read approval settings**
- **Example:** "VPN · 1. Manager of the identity · 2. Governance group: IAM Team · revoke: Owner".
- **How to read it:**
  - Steps are in approval order; "Manager of the identity" is the manager of whoever the access is for.
  - Problems: no approval at all, an owner step with no owner, a governance group that is empty or deleted.
  - At most 300 requestable entitlements are read (one call each).
- **What to do next:**
  - Add an owner, fix the governance group, or add an approval step in the access item settings in ISC.
- **Needs:** Read access to access profiles, roles, entitlements, sources and governance groups.

### Access map

Draws what one identity can reach and through what path (accounts, roles, access profiles, entitlements), who can reach one entitlement, or what gives access on one source.

- **Where:** Investigate > Access map
- **Run it:** Search for an identity, an entitlement or pick a source
- **Example:** "Carl Diaz: 3 entitlements, 1 privileged, 2 direct".
- **How to read it:**
  - Red boxes and lines are privileged access.
  - A box with a dashed edge holds several items; click it to open them.
  - Click a box to see the path to it in words. "Direct" means the entitlement sits on the account itself, not in a role or access profile.
  - Numbers on roles and access profiles are how many identities hold them.
- **What to do next:**
  - Use "Who else can reach it?" on a privileged entitlement.
  - Download the picture for a ticket or an audit file.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

### Non-human identities

Service accounts, machine accounts, API clients and personal access tokens in one list, with owner, last use and what stands out. The two detail tabs are the earlier Service accounts and API credentials pages.

- **Where:** Investigate > Non-human identities
- **Run it:** press **Read them (choose sources first to also find unclassified accounts)**
- **Example:** "2 classified in ISC, 3 found and not classified: 2 suggested by ISC, 2 named like one, 1 both".
- **How to read it:**
  - The list opens on "Everything". "Needs attention" shows only entries with a finding: no owner, an owner who left, not used, never signed in, never expires, or able to change things. The card counts the same entries.
  - Last-used dates and owners of machine accounts come from ISC where the tenant has them.
  - Choose sources to add two groups ISC has not classified: accounts named like a service account (the word must be a separate part of the name) and accounts ISC's machine account discovery suggests.
  - "Compared with ISC" shows, per source, ISC's machine account list beside the accounts ISC flags as machine. They should be the same.
  - Only the accounts of the sources you choose are read.
  - "A word counts when it is" sets how strict the name match is: a separate part (svc_backup, svcBackup), also the start or end (svcbackup), or anywhere.
  - For every account found on a chosen source, the last sign-in comes from an attribute of the account (per source, under "Where the last sign-in comes from"). Active Directory updates it only every 9 to 14 days.
  - When a source sends no sign-in date, last used reads "not known" and its accounts are not marked.
  - An account ISC suggests that also has one of the words in its name is one row with both labels.
  - "Holds entitlements" says whether an account found on a chosen source holds at least one entitlement there.
  - Your words and settings are remembered on this computer, per tenant.
  - A name match is a guess; treat that group as a list to review.
- **What to do next:**
  - Classify the accounts that are machine accounts in ISC, so they get an owner there.
  - Give every entry an owner who is still active.
  - Remove or rotate what is no longer used.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

### Service accounts

Service and machine accounts with no owner, an owner who left, or no recent use.

- **Where:** Investigate > Non-human identities > Service accounts in detail
- **Run it:** press **Check service accounts**
- **Example:** "svc-backup · owner Carl Diaz (terminated) · not used for 200 days".
- **How to read it:**
  - Owners and last-used dates come from Machine Identity Security when the tenant has it.
- **What to do next:**
  - Give every enabled account an owner; disable the unused ones after checking.
- **Needs:** idn:mis-account:read, or read access to accounts.

## Warnings: joiners, movers, leavers

### Coming up

Identities whose start or end date falls in the next days, the lifecycle state they are in now, and what the states of their identity profile do.

- **Where:** Health > Warnings > Joiners, movers, leavers > Coming up
- **Run it:** press **Show who is coming up**
- **Example:** "2026-12-01 · Ends · Sam Roe · Employees · active · To check: leaver state leaves accounts on".
- **How to read it:**
  - ISC decides the state from the profile's mapping; this page does not predict it.
  - "To check" lists what could go wrong on the day: no manager, no leaver state, a leaver state that leaves accounts on.
- **What to do next:**
  - Fix the lifecycle state or the manager before the date; for starters, check the birthright accounts exist.
- **Needs:** sp:search:read on identities; idn:identity-profile:read, idn:identity-profile-lifecycle-state:read and idn:sources:read for the states.

### Missed joiners

Active identities missing an account on a source that nearly everyone in their identity profile has (a birthright account), and identities past their start date still in a pre-hire lifecycle state.

- **Where:** Health > Warnings > Joiners, movers, leavers > Missed joiners
- **Run it:** press **Find missed joiners**
- **Example:** "User 0004: Create Account on Active Directory failed 3 days ago (Constraint violation)".
- **How to read it:**
  - Birthright sources are worked out per identity profile; nothing needs setting up.
  - Identities created within the grace period are not flagged yet.
- **What to do next:**
  - Check the provisioning policy and the account activity for the identity; a failed create often explains it.
  - Fix the lifecycle state or the start date for identities stuck in pre-hire.
- **Needs:** sp:search:read on identities.

### Mover leftovers

Access that almost nobody else in the identity's group (department by default) has.

- **Where:** Health > Warnings > Joiners, movers, leavers > Mover leftovers
- **Run it:** press **Find leftovers**
- **Example:** "Dana moved from Sales to Finance 20 days ago and still holds 4 Sales entitlements".
- **How to read it:**
  - Often left over from a previous job, or granted as a one-off.
  - Groups need at least 10 identities.
- **What to do next:**
  - Ask the manager whether the identity still needs it; remove what is left from a previous job.
- **Needs:** sp:search:read on identities.

### Missed leavers

Identities whose account on their own authoritative (HR) source is disabled while ISC treats them as active, and leavers who still have enabled accounts, roles or access profiles.

- **Where:** Health > Warnings > Joiners, movers, leavers > Missed leavers
- **Run it:** press **Find missed leavers**
- **Example:** "Terminated 12 days ago, Salesforce account still enabled".
- **How to read it:**
  - Accounts on the HR source and on ISC itself are not counted for leavers.
  - Identities active after their end date are on the End dates tab.
- **What to do next:**
  - For "HR says gone", check the lifecycle state rules: they should follow the HR status.
  - Disable or remove what leavers still have, starting with privileged accounts.
- **Needs:** sp:search:read on identities.

### Manager left

Active identities whose manager has left or is not in ISC.

- **Where:** Health > Warnings > Joiners, movers, leavers > Manager left
- **Run it:** press **Find identities**
- **Example:** "14 active identities report to Moe Park (terminated)".
- **How to read it:**
  - Narrow to contractors with a search query.
- **What to do next:**
  - Fix the manager in the HR or NERM source.
- **Needs:** sp:search:read on identities.

### End dates

Active identities whose end date is coming up, and identities still active after their end date.

- **Where:** Health > Warnings > Joiners, movers, leavers > End dates
- **Run it:** press **Find end dates**
- **Example:** Contractors whose end date falls in the next 30 days, and identities past their end date who are still active.
- **How to read it:**
  - Uses the identity attribute you set as the end date; contractors often have one.
  - Saving the attribute turns on the "Active after end date" tile in the instant check.
- **What to do next:**
  - Check with HR whether the identity really left, then fix the HR record or the lifecycle state.
- **Needs:** sp:search:read on identities.

### Accounts expiring

Accounts whose expiry attribute is within the period, and accounts that expired but ISC still shows as enabled.

- **Where:** Health > Warnings > Joiners, movers, leavers > Accounts expiring
- **Run it:** press **Find expiring accounts**
- **Example:** "svc-batch · Active Directory · expires 2026-12-05 · in 8 days". 358 read, 301 set to never expire.
- **How to read it:**
  - Read: never (in words, 0, -1, the AD maximum), FILETIME, Unix seconds or milliseconds, LDAP time, ISO dates, MM/dd/yyyy and dd/MM/yyyy with or without a time, and month names.
  - Day-first dates are detected per source (a value like 31/12/2026 anywhere).
  - The attribute must be in the source account schema and aggregated.
- **What to do next:**
  - Ask the manager whether the account should be extended; for expired but enabled accounts, check the leaver process.
- **Needs:** Read access to accounts on the chosen sources.

## Warnings: accounts

![Uncorrelated account diagnosis](images/account-diagnosis.jpg)

*Uncorrelated account diagnosis (demo tenant, made-up data)*

### Changed outside ISC

Account states that ISC did not cause: disabled without an ISC disable, or enabled again after ISC disabled them.

- **Where:** Health > Warnings > Accounts > Changed outside ISC
- **Run it:** press **Find changes made outside ISC**
- **Example:** "Sarah.Campbell · disabled, but ISC has sent no disable on record".
- **How to read it:**
  - Account state is from the last aggregation.
  - By default every disable and enable ISC still has on record is checked, not only recent ones.
  - The last column shows the last disable or enable ISC itself sent to the account.
- **What to do next:**
  - Ask the application team who changed it; turn on native change detection where the source supports it.
- **Needs:** Read access to accounts and account activities.

### Uncorrelated account diagnosis

For one source: every account ISC could not link to an identity, the value it tried to match on, and the reason it found nobody.

- **Where:** Health > Warnings > Accounts > Uncorrelated account diagnosis
- **Run it:** press **Diagnose accounts**
- **Example:** "ALICE.NG · Email = Alice@Example.com · close, but not equal · Alice Ng · the difference is upper and lower case".
- **How to read it:**
  - The box at the top shows how the source matches accounts to identities, from its correlation settings in ISC.
  - Reasons: nothing to match on, no identity has the value, close but not equal, more than one identity, matches now.
  - "Matches now" means one identity has the value today; the account should link at the next aggregation.
  - A correlation rule written in code cannot be run here; the page says when a source has one.
- **What to do next:**
  - Empty or wrong values: correct them on the application, or match on another attribute.
  - More than one identity: find and merge the duplicate identity.
  - Service accounts will not match a person: give them an owner in ISC.
- **Needs:** Read access to sources, accounts and identities (search).

### Attribute sync drift

Attributes ISC syncs to a source whose value on the account differs from ISC, plus failed syncs.

- **Where:** Health > Warnings > Accounts > Attribute sync drift
- **Run it:** press **Compare values**
- **Example:** "Ben · email → mail · ISC: ben@x.com · account: old@x.com".
- **How to read it:**
  - Only active identities and enabled accounts are compared.
  - Manager is compared by display name.
- **What to do next:**
  - Run an attribute sync for the identity, or fix the target attribute mapping.
- **Needs:** idn:attr-sync-source-config:read (ORG_ADMIN or HELPDESK) and read access to accounts.

### Several accounts

Identities with more than one account on the same source.

- **Where:** Health > Warnings > Accounts > Several accounts
- **Run it:** press **Find identities with several accounts**
- **Example:** "Ann · Workday (authoritative) · 2 accounts: E1001, E2044".
- **How to read it:**
  - On the authoritative source it usually means a duplicate HR record or a rehire.
- **What to do next:**
  - Fix the correlation or merge the HR records.
- **Needs:** sp:search:read on identities.

### ISC admins

Everyone with a user level in ISC itself (Org admin, Source admin, Help desk and others), found as "IdentityNow" source entitlements.

- **Where:** Health > Warnings > Accounts > ISC admins
- **Run it:** press **Check admins**
- **Example:** Who holds ORG_ADMIN and other ISC admin levels, which of them left, and admins added since the last look.
- **How to read it:**
  - "New" means not there at the previous look on this computer.
  - Last sign-in is not shown.
- **What to do next:**
  - Remove user levels of identities who left first, then review whether each Org admin still needs it.
  - Download the list as evidence for your yearly admin review.
- **Needs:** sp:search:read on identities.

## Warnings: provisioning

### Mass changes

Provisioning per day, with a spike flagged when today or yesterday is far above the usual day.

- **Where:** Health > Warnings > Provisioning > Mass changes
- **Run it:** press **Check for spikes**
- **Example:** "Accounts disabled: 900 on 2026-11-20 (usual 20): spike. Source: Active Directory 880".
- **How to read it:**
  - Usual = the median day of the period before.
  - A spike lists the sources behind it.
- **What to do next:**
  - Check the last HR file, transform or role change before the next aggregation; pause the source if needed.
- **Needs:** sp:search:read on account activities.

### Provisioning loops

The same change for the same identity and source sent many times.

- **Where:** Health > Warnings > Provisioning > Provisioning loops
- **Run it:** press **Find loops**
- **Example:** "Pat · AD · Modify · Set title=CFO · sent 14 times in 7 days".
- **How to read it:**
  - Often an attribute sync whose value the connector changes back, or a request ISC keeps re-sending.
- **What to do next:**
  - Fix the transform or the connector mapping; remove the stale assignment.
- **Needs:** sp:search:read on account activities.

### Aggregation safety

Per source: the delete threshold, how many account aggregations ran and failed, and sources that did not aggregate.

- **Where:** Health > Warnings > Provisioning > Aggregation safety
- **Run it:** press **Check aggregations**
- **Example:** "Workday · delete threshold 100% · a broken read could remove every account in one run".
- **How to read it:**
  - A high delete threshold lets one broken read remove most accounts.
  - Sources fed by file upload aggregate only when a file is loaded.
- **What to do next:**
  - Lower thresholds of 50% or more; fix sources whose aggregations keep failing.
- **Needs:** Read access to sources; sp:search:read on events.

### Password failures

Password changes, resets and syncs that failed.

- **Where:** Health > Warnings > Provisioning > Password failures
- **Run it:** press **Find failed password changes**
- **Example:** "ann · Password Change Failed · Salesforce · password does not meet policy".
- **How to read it:**
  - From audit events of type password activity.
- **What to do next:**
  - Fix the source connection or password policy mismatch; ask the person to change the password again.
- **Needs:** sp:search:read on events.

## Warnings: requests and reviews

![Open manual tasks](images/manual-tasks.jpg)

*Open manual tasks (demo tenant, made-up data)*

### Access ending

Access granted through a request with an end date. ISC removes it on that date without asking anyone.

- **Where:** Health > Warnings > Requests and reviews > Access ending
- **Run it:** press **Find access ending**
- **Example:** Access with a remove date in the next 30 days, per identity and item.
- **How to read it:**
  - Grouped by manager so you can tell each manager what their people will lose.
  - Comes from completed access requests that had an end date.
- **What to do next:**
  - If the access is still needed, the identity requests it again with a later end date before it ends.
- **Needs:** idn:access-request-status:read (an admin sees everyone's requests); search on identities for managers.

### Waiting on leavers

Open certification reviews and pending access approvals assigned to someone who left or is no longer in ISC.

- **Where:** Health > Warnings > Requests and reviews > Waiting on leavers
- **Run it:** press **Find stuck work**
- **Example:** Approvals and reviews assigned to identities who have left.
- **How to read it:**
  - "Has left" means inactive or in a leaver lifecycle state.
  - Approvals assigned to a governance group are not listed; a group has other members.
- **What to do next:**
  - Reassign the reviews in the campaign and forward the approvals in ISC.
  - Hand over objects owned by identities who left on Lookup > Ownership.
- **Needs:** idn:campaign:read, idn:access-request-status:read, search on identities.

### Group approvals

Pending approvals assigned to a governance group, with how many members are still active.

- **Where:** Health > Warnings > Requests and reviews > Group approvals
- **Run it:** press **Check group approvers**
- **Example:** "VPN for Eve · waiting 9 days on Ops · 0 of 2 members active: nobody can approve".
- **How to read it:**
  - "Nobody can approve" means every member has left.
- **What to do next:**
  - Add active members to the group or forward the approval.
- **Needs:** An org admin token; idn:workgroup:read.

### Manual tasks

Open manual tasks of source owners, governance group members and the identities you add, with who each is for and how long it has been open.

- **Where:** Health > Warnings > Requests and reviews > Manual tasks
- **Run it:** press **Read tasks**
- **Example:** "Create account on HR Extract · for Eve Ward · waiting on Alice Ng · open 41 days".
- **How to read it:**
  - ISC lists tasks one holder at a time, so a task held by someone who was not asked is not found.
  - "For" comes from the task itself and is empty where ISC does not record it.
  - Red: open 7 days or longer, for an identity who left, or held by someone who left.
- **What to do next:**
  - Chase the holder, or forward the task in ISC to someone who can do it.
  - For a leaver, do the removal on the application first.
- **Needs:** An org admin sign-in or token (ISC only lets an admin read other people's tasks); read access to sources, governance groups and identities (search).

### Review deadlines

Open certifications due within the period you choose, grouped by reviewer.

- **Where:** Health > Warnings > Requests and reviews > Review deadlines
- **Run it:** press **Find deadlines**
- **Example:** Certifications due in the next days with decisions still open, per reviewer.
- **How to read it:**
  - Decisions left is decisions total minus decisions made.
  - Reviewers who left are not in the copied emails.
- **What to do next:**
  - Copy the emails or open an email draft with the reviewers in BCC.
  - Reassign reviews of reviewers who are away.
- **Needs:** idn:campaign:read; search on identities.

### Revokes not done

Items a reviewer revoked in a certification that the identity still holds.

- **Where:** Health > Warnings > Requests and reviews > Revokes not done
- **Run it:** press **Check revokes**
- **Example:** "Carl Diaz · VPN Users · revoked in Q3 review, signed off 20 days ago · still held".
- **How to read it:**
  - ISC removes revoked access only after sign-off, so unsigned certifications show "waiting for sign-off".
  - "Still held" after sign-off: the removal failed, is still running, or the item also comes from a role, access profile or another assignment.
- **What to do next:**
  - Look at the account activity for the identity (Identity lookup), fix the source or connector, and remove the item again.
- **Needs:** A certification admin token sees every campaign; others only see their own reviews.

## Warnings: threat signals

### Risk by identity

The signals of the threat screens added up per identity.

- **Where:** Health > Warnings > Threat signals > Risk by identity
- **Run it:** press **Add up the signals**
- **Example:** "Pat Lee · score 13 · 3 screens · Sign-in: signed in after 6 failures | Self-approval: VPN Admins | Access spike: 48 items".
- **How to read it:**
  - Identities on more than one screen come first.
  - The score only orders the list.
  - Matched by display name: two identities with the same name count as one.
- **What to do next:**
  - Start with the identities on several screens; open the screen named in each signal for the detail.
- **Needs:** Those of the threat screens; a screen this sign-in cannot read is left out and named.

### Privileged access gained

Privileged entitlements an identity holds now and did not hold at the previous look, each checked against what ISC itself provisioned in between.

- **Where:** Health > Warnings > Threat signals > Privileged access gained
- **Run it:** press **Find new privileged access**
- **Example:** "Pat Lee · Domain Admins · Active Directory · direct · No ISC record".
- **How to read it:**
  - The first run only remembers who holds what; findings appear from the second run.
  - "No ISC record" means the access appeared at aggregation without ISC provisioning it: granted on the application, or arrived with a new account.
  - Kept on this computer: identity and entitlement IDs, and the findings of the last 90 days.
- **What to do next:**
  - Ask the application owner who granted it; remove it or put it through a request so it is approved and reviewed.
- **Needs:** sp:search:read on identities and account activities.

### Accounts created outside ISC

Accounts that appeared in the period and that ISC marks as aggregated, not provisioned, on sources that are not authoritative.

- **Where:** Health > Warnings > Threat signals > Accounts created outside ISC
- **Run it:** press **Find accounts created outside ISC**
- **Example:** "svc-backup2 · Active Directory · appeared 2026-11-24 · nobody (uncorrelated) · already has access".
- **How to read it:**
  - A source where most accounts are new was probably just connected; its accounts are listed last.
  - Accounts without an origin in ISC are left out and counted in a note.
- **What to do next:**
  - An account nobody owns that already has access: find who created it on the application, then correlate or remove it.
- **Needs:** idn:accounts:read, idn:sources:read; sp:search:read for the owners.

### Sign-in signals

Sign-ins to ISC that deserve a look: many failures for one identity, a success right after a run of failures, sign-ins by identities who have left, and one network address trying many identities.

- **Where:** Health > Warnings > Threat signals > Sign-in signals
- **Run it:** press **Read sign-ins**
- **Example:** "ann · 42 failed sign-ins on 2026-11-19 · signed in after 5 or more failures the same day".
- **How to read it:**
  - From ISC audit events of type AUTH. Sign-ins handled by a separate identity provider are recorded there, not here.
  - The address table appears only if the events carry a network address.
- **What to do next:**
  - Check with the identity; reset the password and sign-in method if they did not do it; disable identities that left.
- **Needs:** sp:search:read on events and identities.

### Self-approvals

Access requests approved by the identity who gets the access, or by whoever requested it for someone else.

- **Where:** Health > Warnings > Threat signals > Self-approvals
- **Run it:** press **Find self-approvals**
- **Example:** "Domain Admins for Dan, requested by Dan, approved by Dan · approved their own access".
- **How to read it:**
  - Approvals by a governance group are not attributed to a member.
- **What to do next:**
  - Change the approval settings so the owner or manager step cannot be the requester; review what was granted.
- **Needs:** An org admin token (idn:access-request-status:read).

### Access spikes

Identities who were given many access items in one day.

- **Where:** Health > Warnings > Threat signals > Access spikes
- **Run it:** press **Find access spikes**
- **Example:** "Pat · 2026-11-19 · 48 access items added on Active Directory · requested by Pat".
- **How to read it:**
  - New joiners and role changes do this legitimately.
- **What to do next:**
  - Check who requested it and whether the identity changed job; review what was added.
- **Needs:** sp:search:read on account activities and identities.

## Logs

### Connector log (ccg.log)

Reads the connector log of a Virtual Appliance from a copy on this computer and shows the errors and warnings grouped and counted, per source, with the full error detail.

- **Where:** Health > Logs > Connector log (ccg.log)
- **Run it:** press **Read the log**
- **Example:** "ERROR · Active Directory · Aggregate · 412 times · javax.naming.CommunicationException: dc01.acme.com:636 · first 02:10, last 03:55".
- **How to read it:**
  - ISC has no API for this file: copy it from the appliance (/home/sailpoint/log/ccg.log) or point to a folder where it is dropped.
  - Repeats are one row with a count; IDs, numbers and names are ignored when grouping.
  - Times are as written in the log (UTC).
  - Values that look like passwords, tokens or keys are hidden.
- **What to do next:**
  - Open the detail of the most frequent error for the source that fails; the first line of the error detail usually names the cause (timeout, permission, certificate, bad attribute).
  - Compare the time with "What ISC recorded".
- **Needs:** None in ISC. The file must be readable on this computer.

### What ISC recorded

One timeline of aggregations, source changes and provisioning errors per source, and the state of the Virtual Appliances now.

- **Where:** Health > Logs > What ISC recorded
- **Run it:** press **Read what ISC recorded**
- **Example:** "2026-11-26 02:14 · Workday · Aggregation · FAILED · Aggregate Source Account Failed".
- **How to read it:**
  - This is ISC's summary of each error, not the full connector log.
  - Event names and statuses are shown as ISC wrote them.
- **What to do next:**
  - A source failing while its cluster is not NORMAL: fix the appliance first.
  - For the detail behind an error of a Virtual Appliance source, read its ccg.log in the other tab.
- **Needs:** sp:search:read on events and account activities; idn:sources:read; idn:remote-client:read for the appliances.

## Warnings: tenant health

### Lifecycle settings

What each lifecycle state of each identity profile does to accounts and access.

- **Where:** Health > Warnings > Tenant health > Lifecycle settings
- **Run it:** press **Read lifecycle states**
- **Example:** "Employees · Terminated · turns off Active Directory · Accounts stay on for: Salesforce, ServiceNow".
- **How to read it:**
  - A leaver state is one where ISC marks identities inactive, or whose name says so.
  - Findings: leaver states that turn nothing off, or leave some sources on; states switched off that still hold identities.
- **What to do next:**
  - Add the missing sources to the state's account settings in the identity profile, or confirm a workflow handles them.
- **Needs:** idn:identity-profile:read, idn:identity-profile-lifecycle-state:read and idn:sources:read.

### Governance groups

Every governance group with its owner, members and where it is used.

- **Where:** Health > Warnings > Tenant health > Governance groups
- **Run it:** press **Check governance groups**
- **Example:** "App Approvers · 0 of 3 members active · used in 12 places".
- **How to read it:**
  - A group with no active member cannot approve or review anything sent to it.
- **What to do next:**
  - Add active members, replace owners who left, delete groups that are not used.
- **Needs:** idn:workgroup:read; sp:search:read on identities.

### Access catalog

Requestable entitlements, access profiles and roles without a description or owner, or whose owner left.

- **Where:** Health > Warnings > Tenant health > Access catalog
- **Run it:** press **Check the catalog**
- **Example:** Access items with no owner, no description, or that nobody holds.
- **How to read it:**
  - The score is the share of requestable items with a description and an active owner.
  - Sources with the lowest score come first.
- **What to do next:**
  - Ask application owners to write one plain sentence per item, starting with the lowest-scoring sources.
  - Give every requestable item an owner so approvals have someone to go to.
- **Needs:** sp:search:read on entitlements, access profiles and roles.

### Identity count

How many identities you have, how many are new each month, and when you reach your licensed number.

- **Where:** Health > Warnings > Tenant health > Identity count
- **Run it:** press **Read the count**
- **Example:** Identities per lifecycle state over time, against your licence limit.
- **How to read it:**
  - Until four weeks of counts are kept on this computer, the pace counts new identities only, so it is an upper estimate.
  - Scheduled instant checks keep one count per day.
- **What to do next:**
  - Enter your licensed number and check which identities your contract counts.
  - Plan the renewal before you reach it.
- **Needs:** sp:search:read on identities.

### Identity data

Active identities without a manager, an email or an attribute you choose, and emails used by more than one identity.

- **Where:** Health > Warnings > Tenant health > Identity data
- **Run it:** press **Check identity data**
- **Example:** Identities missing a manager, email or department; duplicates by email.
- **How to read it:**
  - Identities who left are not checked.
  - Shared emails often mean duplicate identities, test accounts or a mapping problem.
- **What to do next:**
  - Fix the data in the HR source; ISC takes it from there.
  - Missing managers first: approvals and manager certifications depend on them.
- **Needs:** sp:search:read on identities.

## Audit: reviews

### Certifications

Campaign progress, every reviewer's progress and decisions, and reviews that may be rubber-stamped.

- **Where:** Audit > Certifications > Certifications
- **Run it:** press **Read campaigns**
- **Example:** Per campaign: progress, reviewers behind, and reviewers who approved everything within minutes.
- **How to read it:**
  - At risk: due within 7 days and under 80% complete. Overdue: past the deadline and not complete.
  - Approve % close to 100 on large reviews, or a sign-off minutes after the review opened, are signals worth a conversation, not proof.
  - A high share of revokes is usually healthy: reviewers are actually removing access.
- **What to do next:**
  - Download the reviewer list and send reminders to the reviewers who are behind.
  - Reassign reviews of reviewers who are absent, or extend the deadline in ISC.
- **Needs:** A certification admin's sign-in or token sees every reviewer; others may see only their own reviews.

### Review coverage

Which sources and privileged entitlements a certification campaign reviewed in the period, and which none did.

- **Where:** Audit > Certifications > Review coverage
- **Run it:** press **Check coverage**
- **Example:** Access that no campaign of the last year has reviewed.
- **How to read it:**
  - A source counts as reviewed when at least one review item named it.
  - Privileged entitlements are matched by ID, or by name and source.
- **What to do next:**
  - Add the sources and privileged entitlements that were not reviewed to your next campaign.
  - Download the list as evidence that coverage was checked.
- **Needs:** idn:campaign:read, idn:sources:read, sp:search:read.

### Reassigned reviews

Certifications passed on to another reviewer.

- **Where:** Audit > Certifications > Reassigned reviews
- **Run it:** press **Find reassigned reviews**
- **Example:** "Mgr review · from Bob to Megan · reason: on leave · 3 of 9 decided".
- **How to read it:**
  - Shows who passed it on, the reason given, and whether the new reviewer is still active.
- **What to do next:**
  - Ask for a reason where none was given; reassign reviews that sit with someone who left.
- **Needs:** A certification admin token (idn:campaign:read).

### Separation of duties

Rules for access one identity should not hold together, and everyone who breaks them.

- **Where:** Audit > Certifications > Separation of duties
- **Run it:** press **Check rules**
- **Example:** "Create vendor + Approve payment: 3 identities hold both".
- **How to read it:**
  - An identity breaks a rule when they hold any item of side A and any item of side B, however they got it (role, access profile, request).
  - Write items as ISC shows them; add the source in brackets to be exact, e.g. "Domain Admins (Active Directory)". Case is ignored.
  - Some ISC editions have their own SOD policies; these rules work without them and stay on this computer.
- **What to do next:**
  - Remove one side, or record an approved exception (mitigating control) for the auditors.
  - The Evidence pack can include the violations list.
- **Needs:** Search on identities (sp:search:read).

### Exceptions

Findings someone accepted, with a reason, who accepted it and an end date.

- **Where:** Audit > Certifications > Exceptions
- **Run it:** press **Add an exception**
- **Example:** A register of accepted findings with owner, reason and expiry, kept on this computer.
- **How to read it:**
  - In force: left out of the instant check until the end date.
  - Expired: shown again; decide again or fix it.
- **What to do next:**
  - Accept from the details of an instant check tile; end an exception here when the reason no longer holds.
  - Include the register in the evidence pack.
- **Needs:** None: kept on this computer.

## Audit: who has what

### Access outliers

Active identities with far more access items than the median of their group (department by default).

- **Where:** Audit > Who has what > Access outliers
- **Run it:** press **Find outliers**
- **Example:** Identities holding far more access than others with the same department and title.
- **How to read it:**
  - Groups need at least 5 identities; the difference must be at least 10 items.
  - Admins and long-serving staff often have more access; an outlier is a place to start, not a finding.
- **What to do next:**
  - Review the top outliers with their managers first.
  - Compare by job title or another attribute if department is too broad.
- **Needs:** sp:search:read on identities.

### Admin accounts

Accounts named like admin, svc, test or shared that are linked to an identity.

- **Where:** Audit > Who has what > Admin accounts
- **Run it:** press **Find admin accounts**
- **Example:** Privileged accounts per source, with owner and last sign-in.
- **How to read it:**
  - A word matches only as a separate part of the account name.
  - You can change the words.
- **What to do next:**
  - Give service accounts an owner instead of linking them to an identity; remove test accounts; keep admin accounts separate and reviewed.
- **Needs:** sp:search:read on identities.

### Entitlement owners

Each entitlement owner with what they own and how many identities hold it.

- **Where:** Audit > Who has what > Entitlement owners
- **Run it:** press **Read owners**
- **Example:** "Sam Lee · 14 entitlements · 320 holders"; filter by owner and download their list.
- **How to read it:**
  - Owners who left come first.
  - Holders are counted for up to 3,000 entitlements.
- **What to do next:**
  - Give each owner their filtered download; replace owners who left.
- **Needs:** Read access to entitlements; sp:search:read on identities.

## Audit: samples

### Sample workbench

Draws a random sample for an auditor from leavers, joiners or access requests of a period, and tests each sampled item.

- **Where:** Audit > Sample workbench
- **Run it:** press **Draw sample**
- **Example:** "Sample 877118: 25 of 412 leavers, 23 passed, 2 need explaining".
- **How to read it:**
  - The sample number makes the draw repeatable: the same number, period and data give the same items.
  - "Explain" means the item did not pass the test printed under the options; it is a prompt to look, not a verdict.
- **What to do next:**
  - Download the sample with its results for the auditor.
  - Open a leaver from the table to get the leaver proof.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

## Audit: speed and history

### Provisioning speed

How long account changes take per source, and access removals (disable, delete) that took longer than your limit or are still not done.

- **Where:** Audit > Speed and history > Provisioning speed
- **Run it:** press **Measure**
- **Example:** Median and slowest time to provision per source.
- **How to read it:**
  - Time runs from when ISC started the change to its last update.
  - For connectors that work through tickets or queues, waiting time is included.
- **What to do next:**
  - Follow up removals "not done" first: someone who left may still have access.
  - Use the 90% figure per source to agree a realistic target with application owners.
- **Needs:** sp:search:read on account activity.

### Leaver removal times

Per leaver: when leaving started and how long each account took to be disabled.

- **Where:** Audit > Speed and history > Leaver removal times
- **Run it:** press **Time the leavers**
- **Example:** "Moe Park · lifecycle change 09:02 · slowest removal 5 h · Salesforce still enabled · late".
- **How to read it:**
  - Start is the lifecycle state change event when ISC has one, otherwise the first disable ISC sent.
  - Accounts on the authoritative source are left out.
- **What to do next:**
  - Fix slow sources first; give auditors the download.
- **Needs:** sp:search:read on identities, events and account activities.

### Attribute changes

Changes of the attributes you follow, between looks by IdentityScope.

- **Where:** Audit > Speed and history > Attribute changes
- **Run it:** press **Look now**
- **Example:** "Ann · title · Clerk → Boss · seen 2026-11-21".
- **How to read it:**
  - The first look records values only.
  - Kept on this computer, owner-only.
- **What to do next:**
  - Schedule a look every day for a running history.
- **Needs:** sp:search:read on identities.

## Health: what changed

### Admin activity

Changes to tenant settings, sources, users and access items, by who made them.

- **Where:** Health > What changed > Who changed what
- **Run it:** press **Read admin activity**
- **Example:** "Carl Diaz (terminated) · 6 changes to sources · last 2026-11-18".
- **How to read it:**
  - Changes ISC made itself are left out.
  - "Not an identity in ISC" is an API client, a token or a deleted identity.
  - Event names are shown as ISC wrote them.
- **What to do next:**
  - Confirm each change was planned; remove admin rights and tokens of identities who left.
- **Needs:** sp:search:read on events and identities.

### Sensitive changes

What changed in the configuration that touches a control, compared with an earlier snapshot on this computer, plus API clients and tokens created since.

- **Where:** Health > What changed > Sensitive changes
- **Run it:** press **Find sensitive changes**
- **Example:** "high · Source · Active Directory · deleteThreshold: 10 → 100 · who: ann.admin".
- **How to read it:**
  - Needs two snapshots: the first run takes one; schedule a daily snapshot for a steady record.
  - "Who" is the last identity ISC's audit log names for an object of the same name; it can be empty.
  - High: rules, lifecycle states, password and SOD policies, event subscriptions, anything removed, and source safety settings.
- **What to do next:**
  - Confirm each change was planned and approved; revert what was not.
- **Needs:** The reads of Change history; sp:search:read for who; an org admin token for API credentials.

### Change history

What changed in the configuration between two days: sources, transforms, identity profiles, roles, access profiles and workflows.

- **Where:** Health > What changed > Setup history and drift
- **Run it:** press **Take a snapshot / Compare**
- **Example:** What changed in the tenant configuration since the last snapshot: roles, access profiles, sources, transforms, rules, workflows.
- **How to read it:**
  - Drift from an approved baseline: approve the snapshot of a release, then "Check for drift now" lists what was added, removed or changed since. The baseline is a copy kept on this computer.
  - Added and Removed are by name; a renamed object shows as one removed and one added.
  - Snapshots hide secrets and ignore IDs and timestamps, so only real setting changes show.
  - Snapshots are kept on this computer (the "changes" folder), one per day, at most 400 days.
- **What to do next:**
  - Schedule the instant check daily: it saves a snapshot every day by itself.
  - Use it after "something broke yesterday": compare yesterday with today.
- **Needs:** Read on sources, transforms, identity profiles, workflows; search on roles and access profiles.

### Drift check

Compare the configuration now with an approved baseline: what was added, removed or changed since.

- **Where:** Health > What changed > Setup history and drift (drift)
- **Run it:** press **Check drift**
- **Example:** What differs from the saved baseline of the tenant.
- **How to read it:**
  - The baseline is a copy of a change-history snapshot, kept on this computer, so later snapshots cannot change it.
  - IDs, timestamps and secrets are not compared.
- **What to do next:**
  - Approve a baseline after each release to production, and check for drift before the next one.
- **Needs:** The scopes of the Tenant page plus idn:sources:read, idn:identity-profile:read, idn:role-unchecked:read and sp:search:read.

## Audit: evidence

### Evidence pack

One zip with the reports auditors ask for, a README and SHA-256 fingerprints of every file.

- **Where:** Audit > Evidence pack
- **Run it:** press **Build the pack**
- **Example:** One zip of the reports auditors ask for, with a cover sheet.
- **How to read it:**
  - README.txt says which tenant, when, by whom and with which version it was produced.
  - SHA256SUMS.txt lets an auditor check that no file was changed afterwards (sha256sum -c SHA256SUMS.txt).
  - A part the sign-in cannot read is listed as NOT INCLUDED, with the reason.
- **What to do next:**
  - Build it at the start of the audit and hand the zip over as is.
  - Keep a copy: rebuilding later gives today's data, not the data of that day.
- **Needs:** Whatever each part reads: search, sources, campaigns and certifications, access requests.

## Go-Live Readiness

### Go-live checklist

Checks whether the tenant is ready: owners, source connections, Virtual Appliances, lifecycle states, workflows, owners of roles and access profiles, and controls.

- **Where:** Go-Live Readiness > Go-live checklist
- **Run it:** press **Run the checklist**
- **Example:** "7 of 10 checks pass; 3 roles have no owner".
- **How to read it:**
  - A tick means the tenant passes that check today.
  - A red item is a prompt to look; it may be right for your design.
- **What to do next:**
  - Use "Look" to open the page with the detail.
  - Download the list for the go-live meeting.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

### Compare and sign off

Compares this tenant with another one, for example sandbox with production, and turns the differences into a sheet to review and sign.

- **Where:** Go-Live Readiness > Compare and sign off
- **Run it:** Connect the other tenant, compare, then Make sign-off sheet
- **Example:** "9 of 11 differences reviewed".
- **How to read it:**
  - Tick a difference when you have reviewed it. The ticks stay in this browser tab only.
  - "Only in this tenant" has not been promoted yet; "Changed" differs between the two.
- **What to do next:**
  - Make the sign-off sheet and attach it to the change record.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

### Campaign preview

Estimates a manager certification before you start it in ISC: identities and access items in scope, who would review them, and reviewers who have left.

- **Where:** Go-Live Readiness > Campaign preview
- **Run it:** press **Preview**
- **Example:** "2,604 identities, 41,200 access items, 180 reviewers, 12 identities without a manager".
- **How to read it:**
  - The numbers are an estimate from search; ISC builds the real campaign.
  - A reviewer with a very large number of items is a sign to split the campaign.
- **What to do next:**
  - Give identities without a manager a manager, or plan a reviewer for them.
  - Reassign reviews of managers who left before starting.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

### Deprecated APIs

Finds calls to ISC APIs in your workflows, and in a folder of scripts on this computer if you name one, and marks the ones SailPoint has deprecated.

- **Where:** Go-Live Readiness > Deprecated APIs
- **Run it:** press **Check**
- **Example:** "Workflow Leaver notification calls a deprecated API".
- **How to read it:**
  - The list of deprecated APIs is the one packed with this version; the page shows its date.
  - It reads API addresses written in workflow steps and files. It cannot see calls other programs make to the tenant.
  - A deprecated API still works until SailPoint switches it off.
- **What to do next:**
  - Move deprecated calls to the replacement named in SailPoint's deprecation notice.
  - Check again after installing a newer IdentityScope.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

## Tenant

![Governance groups: where each one is used](images/governance-groups.jpg)

*Governance groups: where each one is used (demo tenant, made-up data)*

![Event triggers: deliveries per day and the errors ISC recorded](images/event-triggers.jpg)

*Event triggers: deliveries per day and the errors ISC recorded (demo tenant, made-up data)*

### Architecture document

Writes a document about how this tenant handles joiners, movers and leavers, from the tenant's own configuration: gaps and risks, a chapter for each identity profile, a page for each source, each workflow as a flow chart and each transform in words. As PDF or Word, short for leadership or full for the team.

- **Where:** Tenant > Architecture document
- **Run it:** press **Create document**
- **Example:** A PDF or Word file with a flow chart for joiners, movers and leavers.
- **How to read it:**
  - It describes how the tenant is set up. Add the reasons in the notes box of a chapter; a note is kept on this computer and printed at the end of that chapter.
  - One active identity per identity profile is read as the worked example, so its name and attribute values appear in the full document.
  - Gaps and risks are found from the configuration alone; each is a prompt to look.
  - The PDF uses standard fonts; the Word file keeps every character and can be edited.
- **What to do next:**
  - Create it again after a change so it stays current.
  - Give the short version to leadership and the full one to the team.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

### Tenant

The size and health of the setup: counts, Virtual Appliances, workflows, transforms, API credentials and a comparison with another tenant. To try transforms and workflows before changing them, see Developer > Test lab.

- **Where:** Tenant (Overview, Virtual Appliances, Workflows, Transforms, API credentials, Compare tenants)
- **Run it:** Open a tab
- **Example:** Virtual appliance cluster "prod-va": 2 of 2 healthy; 3 workflows failed this week; 12 transforms not used anywhere.
- **How to read it:**
  - A dash in the overview means the sign-in or token cannot read that number.
  - Virtual Appliances: anything not NORMAL is listed first. A VA in error stops aggregation and provisioning for its sources.
  - Transforms "not referenced" are not used by an identity profile or another transform; they may still be used in provisioning policies or rules.
  - API credentials: personal access tokens show their expiry date; API clients have none in ISC. "Owner has left" means the owner is inactive or in a leaver lifecycle state; the token keeps working until someone deletes it.
- **What to do next:**
  - API credentials: renew tokens that expire soon before scripts and schedules stop, and delete tokens of identities who left after checking with their team.
  - Compare tenants: connect production with a token (kept in memory only) to see what differs from sandbox before you move changes.
- **Needs:** idn:remote-client:read, sp:workflow:read, sp:workflow-execution:read, idn:transform:read. API credentials: sp:all-personal-access-tokens:read (or sp:my-personal-access-tokens:read for your own) and sp:oauth-client:read.

### Workflow health

Runs and failures of each workflow per week, and the causes of failed runs grouped.

- **Where:** Tenant > Overview > Workflows
- **Run it:** press **Read workflow health**
- **Example:** Per workflow: runs, failures, trend, trigger and owner.
- **How to read it:**
  - Causes come from the history of failed runs; IDs, numbers and names are taken out so the same problem groups together.
  - Runs older than 90 days have no history in ISC.
  - "Enabled, never ran" can be normal for rare events; check the trigger if it should have run.
- **What to do next:**
  - A workflow that fails every run usually has an expired credential: see the Credential map.
- **Needs:** sp:workflow:read, sp:workflow-execution:read.

### Transform impact

Where each transform is used: identity profiles, other transforms and provisioning policies, also through chains of transforms, and how many identities that covers.

- **Where:** Tenant > Overview > Transforms
- **Run it:** Pick a transform
- **Example:** Where the transform is used and how many identities a change would touch.
- **How to read it:**
  - "Through A → B" means the transform is used inside A, which is used by B.
  - Identities counts are the identities in the identity profiles that use it.
  - Rules run code IdentityScope cannot read, so anything a rule does is not included.
- **What to do next:**
  - Before changing a transform, try the change in the Transform lab on identities of every profile listed.
  - Transforms used by nothing are candidates for clean-up; check rules first.
- **Needs:** idn:transform:read, idn:identity-profile:read, idn:sources:read, sp:search:read.

### Credential map

Every client ID, user and endpoint used in workflows and source connections.

- **Where:** Tenant > Overview > Credential map
- **Run it:** press **Build the map**
- **Example:** Which API client or token is used where, and which belong to identities who left. Never shows a secret.
- **How to read it:**
  - Secret values are never read; "typed in" only means the field is filled in.
  - HTTP Request steps before version 3 cannot use Parameter Storage.
- **What to do next:**
  - When a secret is rotated in an application, update each place listed (or once in Parameter Storage).
- **Needs:** sp:workflow:read, idn:sources:read.

### Rule usage

Every connector and cloud rule and where it is used.

- **Where:** Tenant > Overview > Rule usage
- **Run it:** press **Find where rules are used**
- **Example:** "BP Rule · connector rule · used by Active Directory"; "Old Rule · not used anywhere".
- **How to read it:**
  - Cloud rules can only be listed with the opt-in SP-Config export.
  - Rules called from other rules or workflows are not seen.
- **What to do next:**
  - Remove unused rules after a check; deploy missing ones before they are called.
- **Needs:** Read access to sources, transforms, identity profiles and connector rules; sp:config:read for the export.

### Governance groups: where each one is used

Every governance group with its owner, its members and everything that depends on it: access profiles, roles, sources, SoD policies and workflows.

- **Where:** Tenant > Overview > Governance groups
- **Run it:** press **Read governance groups**
- **Example:** "Finance Approvers · 0 of 2 active · used in 4 places · Access profile Finance Apps: reviews access requests".
- **How to read it:**
  - "Used in" comes from the list ISC keeps for each group, plus the workflows whose steps name the group.
  - Red means the group is still used but nobody in it is active, so whatever is sent to it reaches no one.
  - Certification campaigns and forms are not searched.
- **What to do next:**
  - Add active members or point the access at another approver before requests pile up.
  - A group that is not used anywhere can be deleted in ISC after a check with its owner.
- **Needs:** Read access to governance groups, workflows and identities (search).

### Event triggers: are the deliveries arriving?

Every event trigger subscription with the deliveries that worked and that went wrong, and the number per day kept on this computer.

- **Where:** Tenant > Overview > Event triggers
- **Run it:** press **Read deliveries**
- **Example:** "Leaver webhook · Identity attributes changed · web address · 0 delivered, 14 failed · every delivery failed".
- **How to read it:**
  - ISC keeps the result of a delivery for 24 hours, 48 when it went wrong, and returns the latest 2,000 at most.
  - Counts per day are kept from the first read. "Gone quiet" needs two weeks of them.
  - Only the time, the event and the error are shown. The content of an event is not kept.
- **What to do next:**
  - Fix the receiving system or its address and credentials, then watch the next deliveries here.
  - Switch on the check "Event trigger deliveries" and schedule the daily check to keep the counts without opening this page.
- **Needs:** Read access to event trigger subscriptions and to their invocation status (ISC names the scope sp:trigger-service-invocation-status:read).

## Developer toolkit

![A real workflow run, step by step](images/workflow-run.jpg)

*A real workflow run, step by step (demo tenant, made-up data)*

### Transform lab

Run a transform on this computer and see each step. Nothing is saved to ISC.

- **Where:** Developer > Test lab > Transform lab
- **Run it:** press **Run**
- **Example:** Paste a transform and sample values, see the result for each step without touching the tenant.
- **How to read it:**
  - "Only ISC can say" marks custom rules, uniqueness checks and anything else the offline engine cannot know.
  - Assumptions are listed where SailPoint's documentation does not say what happens.
  - Try it on real identities with an attribute to compare: "different" shows where the result is not what ISC holds now. Check a mapping this way before trusting a result.
- **What to do next:**
  - Save test cases for a transform and run them after every change.
- **Needs:** idn:transform:read; on identities also sp:search:read, idn:accounts:read and idn:identity-profile:read.

### Account create preview

What a source's provisioning policy would produce for one identity, worked out on this computer. Nothing is created.

- **Where:** Developer > Test lab > Account create preview
- **Run it:** press **Preview**
- **Example:** What a create-account policy would produce for a chosen identity.
- **How to read it:**
  - "Not set here" means the field has no transform in the policy; the value comes from the source, a rule or the connector.
  - Password fields are never worked out or shown. Generators and rules are only known to ISC.
  - A required field that would be empty stops the account from being created.
- **What to do next:**
  - Preview a joiner before their start date to find empty required fields.
- **Needs:** idn:sources:read, sp:search:read, idn:accounts:read, idn:transform:read.

### Workflow lab

Walk a workflow step by step on this computer with a trigger you give it. Nothing is called, so the workflow does not need to be disabled.

- **Where:** Developer > Test lab > Workflow lab
- **Run it:** press **Run**
- **Example:** Walk a workflow definition with sample input and see which branch it takes.
- **How to read it:**
  - Replay reads the history of real runs (kept 90 days by ISC). "Same path" means the simulator took the branches ISC took.
  - Secrets in steps show as "(hidden)".
  - Loops run their first five items.
  - "A real run, step by step" shows one real run with each step's input, output, time and error, beside the lab's walk through the same trigger. Blank means ISC recorded nothing for that step.
  - The lab never starts a workflow, so it leaves no run in ISC. Test in ISC's workflow builder, then press Latest runs from ISC.
- **What to do next:**
  - "Replay with my edits" shows which real runs would take a different path before you publish a change.
- **Needs:** sp:workflow:read, sp:workflow-execution:read.

### Builders

Forms that produce the JSON of a transform, an account create policy or a workflow, and starter code for every rule type, to copy into ISC yourself. IdentityScope never creates anything in the tenant.

- **Where:** Developer > Builders
- **Run it:** Pick a tab, fill the form and press **Copy JSON** or **Copy code**
- **Example:** A transform that builds an email address from first and last name.
- **How to read it:**
  - The workflow builder offers the triggers and actions your own tenant has.
  - The rule check reads the text for common mistakes; it does not compile or run the rule.

### Web Services helper

Helps build a Web Services connector from a sample response: the root path, the response mapping, the paging steps and the settings from a curl command. All of it is worked out in this browser tab; nothing is sent to ISC.

- **Where:** Developer > Web Services helper
- **Run it:** Paste a sample response
- **Example:** Root path $.data and the mapping line "profileEmail = profile.email".
- **How to read it:**
  - The root path points at the list that holds one item per account. Attribute paths are then written from one item of that list.
  - Check the paging steps against the paging page of your connector version before relying on them.

### Connector review

Reads one source and lists what is set up and what is missing: owner, connection, schema, matching rule, create policy and, for a Web Services source, every operation.

- **Where:** Developer > Connector review
- **Run it:** press **Review**
- **Example:** "No matching rule is set, so every account stays unlinked."
- **How to read it:**
  - Fix: something will not work as it is. Look: worth a check. OK: in place.
  - Addresses are shown with secrets hidden. Passwords and tokens are never read.

### Explain this

Reads the JSON of a transform or a workflow and writes it in plain words, with notes on anything that looks broken.

- **Where:** Developer > Explain this
- **Run it:** press **Explain**
- **Example:** "Writes mail from HR in lower case."
- **How to read it:**
  - Worked out on this computer.

### Testers

Try a regular expression, a date pattern or a search query before you use it.

- **Where:** Developer > Testers
- **Run it:** Type a pattern, or press **Count** for a search query
- **Example:** "2,601 found".
- **How to read it:**
  - The regular expression runs in the browser; Java reads nearly all patterns the same way.
  - The search query runs in your tenant as a read and shows the count only.

## Access Model

![What is in every access profile](images/access-profiles.jpg)

*What is in every access profile (demo tenant, made-up data)*

![Who has an entitlement, and through which role](images/who-has-entitlement.jpg)

*Who has an entitlement, and through which role (demo tenant, made-up data)*

### Role tools

Compare roles side by side, and preview who would gain or lose a role before you change its membership criteria in ISC.

- **Where:** Access Model > Compare roles
- **Run it:** press **Compare**
- **Example:** What two or more roles share and where they differ.
- **How to read it:**
  - The preview evaluates the criteria like ISC does, ignoring upper and lower case in values.
  - "Each condition on its own" shows how many identities match each condition, how many have the attribute at all, and its most common values: the quickest way to spot a typo.
  - Only attributes that are searchable in ISC can be checked.
  - "Keeps it (other way)" are identities who hold the role by request or assignment, not by the criteria.
- **What to do next:**
  - Show JSON gives the criteria in the format of the ISC role API.
  - Download the list of identities affected for the change approval.
- **Needs:** Role read (idn:role-unchecked:read or idn:role-checked:read) and search.

### Role or access profile

Answers two questions about one role or access profile: why an identity is in it or not, and what depends on it before you change or remove it.

- **Where:** Access Model > Role or access lookup
- **Run it:** Pick a role, then a question
- **Example:** "Dana does not meet the rules: lifecycle state is inactive".
- **How to read it:**
  - "Why" checks the identity against every rule of the role and shows the value the identity has.
  - "What depends on it" counts the identities who have it and lists the roles, lifecycle states, policies and open requests that mention it.
  - Nothing is removed or changed.
- **What to do next:**
  - A rule shows "No": fix the attribute at its source, then let ISC refresh the identity.
  - Before removing a role, hand the list to its owner.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

### What is in every role

One row per role, access profile and entitlement.

- **Where:** Access Model > What is in every role
- **Run it:** press **Read every role**
- **Example:** "Sales · Olga · by criteria · VPN · vpn-users · Active Directory".
- **How to read it:**
  - Entitlements put straight into a role have no access profile.
  - Empty roles grant nothing.
- **What to do next:**
  - Give the download to role owners for review; remove or fill empty roles.
- **Needs:** idn:role-unchecked:read and idn:access-profile:read.

### What is in every access profile

One row per access profile and entitlement, and a second view of the entitlements that sit in more than one access profile.

- **Where:** Access Model > What is in every access profile
- **Run it:** press **Read access profiles**
- **Example:** "VPN · Active Directory · Domain Users · also in Standard employee"; "Old sales portal · empty: grants nothing".
- **How to read it:**
  - "Nobody holds it" comes from one search per access profile; untick the count on a very large tenant.
  - An entitlement in more than one access profile is listed, not marked as wrong.
  - Empty access profiles grant nothing.
- **What to do next:**
  - Remove or fill empty access profiles; give the ones without an owner an owner.
  - Where the same entitlement sits in several access profiles, decide which one should grant it.
- **Needs:** Read access to access profiles and identities (search).

### Who has an entitlement

For one entitlement: the roles that contain it, every identity that holds it, and through which role.

- **Where:** Access Model > What is in every role > Who has an entitlement
- **Run it:** press **Pick a source and an entitlement, then Show who has it**
- **Example:** "VPN Users: 2 roles contain it, 1 access profile contains it"; "Dana Fox · Operations"; "Eve Park · Assigned directly".
- **How to read it:**
  - ISC records whether an entitlement was assigned directly. It does not record which role delivered it.
  - A role is named when the identity holds that role and the role contains the entitlement, directly or through an access profile.
  - "No role found for it" means the identity holds no role that contains it. It can come from an access profile held on its own, from a request, or from the source itself.
- **What to do next:**
  - Where two or more roles grant the same entitlement, taking one role away does not take the entitlement away.
  - Look at "Assigned directly" and "No role found" first when the entitlement is meant to come from roles only.
  - Download the list to review it with the entitlement owner.
- **Needs:** Read access to entitlements, roles, access profiles and identities (search).

### Outside roles

Entitlements active identities hold directly instead of through a role or access profile.

- **Where:** Access Model > Access outside roles
- **Run it:** press **Find direct access**
- **Example:** "Domain Admins · 6 holders · 5 directly (83%)", then the identities behind it.
- **How to read it:**
  - Directly = by request, by an admin, or found on the source by aggregation.
  - "Never given by a role" entitlements are not in any role or access profile that someone has.
- **What to do next:**
  - Put common direct access into a role or access profile; review privileged direct access first.
- **Needs:** sp:search:read on identities.

### Role change preview

Who would gain or lose a role if its membership criteria changed.

- **Where:** Access Model > Role change preview
- **Run it:** press **Preview**
- **Example:** "Changing the criteria adds 12 identities and removes 3".
- **How to read it:**
  - "Keeps it" are identities who hold the role another way (request or assignment).
- **What to do next:**
  - Try the criteria here before saving them in ISC.
- **Needs:** idn:role-unchecked:read, sp:search:read; account conditions also idn:accounts:read.

### Find candidate roles

Entitlements most identities with the same attribute value (for example the same department) already hold: candidates for a birthright role.

- **Where:** Access Model > Role mining
- **Run it:** press **Find**
- **Example:** Groups of identities who share the same access and could become a role.
- **How to read it:**
  - "Held by" shows how many identities of the group hold the item.
  - "Already in a role" means an existing role gives it, directly or through an access profile.
- **What to do next:**
  - Try the candidate in "Preview a role change" with the attribute as criteria, then create the role in ISC.
- **Needs:** Search on identities, roles and access profiles.

## Insights and owner statements

### Monthly report

How every daily check moved during a month, with highlights and the tenant's size, for management.

- **Where:** Reports > Insights > Monthly report
- **Run it:** press **Build**
- **Example:** One page of the month: joiners, leavers, requests, failures, review progress.
- **How to read it:**
  - Each day counts once: the last check of that day.
  - Lower is better for every check; green change is an improvement.
- **What to do next:**
  - Download it and open it in a browser, then print to PDF to send.
  - Schedule the instant check daily so every month has data.
- **Needs:** None beyond the checks themselves; built from this computer's history.

### License reclaim

Enabled accounts of identities who left, and accounts nobody signed in with for a long time, with what they cost.

- **Where:** Reports > Insights > License reclaim
- **Run it:** press **Find**
- **Example:** Accounts not used for 90 days on licensed applications, with the saving.
- **How to read it:**
  - Authoritative sources (HR) and disabled accounts are skipped.
  - Dormant accounts need a sign-in date attribute per source; without one only leavers are listed.
  - Savings are an estimate: accounts times the monthly cost you entered.
- **What to do next:**
  - Download the list and agree with the application owners which accounts to disable or delete in ISC.
  - Check service and shared accounts before removing them.
- **Needs:** Search on identities, accounts and sources read.

### Access requests

How fast access requests are approved and fulfilled, who approves slowly, and what is requested and rejected most.

- **Where:** Reports > Insights > Access requests
- **Run it:** press **Read**
- **Example:** Most requested items, slowest approvals, and what gets rejected.
- **How to read it:**
  - "Typical" is the median: half of the requests were faster.
  - Waiting now counts approvals that are still open, per approver.
  - A high reject rate on an item often means it is requestable by the wrong people or badly described.
- **What to do next:**
  - Remind or replace slow approvers; add a backup approver.
  - Make often-approved items part of a role so nobody has to request them.
- **Needs:** Access request status read; an admin sees everyone's requests.

### Owner statements

One page for one owner about what they own: the size of each source, role and access profile and what needs their attention.

- **Where:** Reports > Owner statements
- **Run it:** press **Read owners, then Make statement**
- **Example:** "Frank Ito owns 3 roles and 2 sources; 31 accounts are not linked to an identity".
- **How to read it:**
  - Sizes are accounts for a source and identities for a role or access profile.
  - Entitlements are listed without a size.
- **What to do next:**
  - Download the statement and send it to the owner.
  - An owner who left: everything listed needs a new owner.
- **Needs:** Reads only. Uses the read scopes in the README; nothing is changed in ISC.

## Non-employees (NERM)

### End dates and sponsors

Active non-employees past or near their end date, and sponsor problems.

- **Where:** Tenant > Non-employees > End dates and sponsors
- **Run it:** press **Check non-employees**
- **Example:** "Vera Vendor · end date 2026-11-01 · 26 days ago · still active"; "Tom Temp · sponsor Carl Diaz has left".
- **How to read it:**
  - The end date comes from a date attribute with end, expiry or termination in its name, unless you name one.
  - Sponsors are owner attributes, matched to ISC by email.
- **What to do next:**
  - Ask sponsors to renew or end the engagement; give profiles without a sponsor a new one.
- **Needs:** A NERM scope on the API token (nerm:api:read-only), plus sp:search:read in ISC.

### NERM vs ISC

Profiles whose NERM status and ISC identity state differ.

- **Where:** Tenant > Non-employees > NERM vs ISC
- **Run it:** press **Compare with ISC**
- **Example:** "Gone Identity · Terminated in NERM but active in ISC".
- **How to read it:**
  - Matched through the accounts on the NERM source in ISC.
  - Only profile types marked as synced to ISC are compared.
- **What to do next:**
  - Aggregate the NERM source, then check the identity profile and lifecycle states.
- **Needs:** nerm:api:read-only, and read access to accounts in ISC.

### Waiting workflows

NERM workflow sessions still waiting on a step.

- **Where:** Tenant > Non-employees > Waiting workflows
- **Run it:** press **Find waiting sessions**
- **Example:** "Onboard contractor · pending approval · 12 days".
- **How to read it:**
  - Age shows only when NERM returns the start date.
- **What to do next:**
  - Follow up with the approver or reviewer in NERM.
- **Needs:** nerm:api:read-only (or workflow-operator).

### High risk

Profiles at the highest NERM risk level.

- **Where:** Tenant > Non-employees > High risk
- **Run it:** press **Read risk**
- **Example:** Profiles at the highest NERM risk level, active ones first.
- **How to read it:**
  - Risk levels and scores come from NERM.
- **What to do next:**
  - Review these first in certifications and end dates.
- **Needs:** nerm:api:read-only.

### Portal users who left

NERM users who can still sign in although their ISC identity has left.

- **Where:** Tenant > Non-employees > Portal users who left
- **Run it:** press **Check portal users**
- **Example:** "Carl Diaz · active in NERM · terminated in ISC".
- **How to read it:**
  - Users not linked to an ISC identity are counted in a note.
- **What to do next:**
  - Disable the user in NERM.
- **Needs:** nerm:api:read-only, plus sp:search:read in ISC.

## Ready-made reports

50 reports under **Reports**. To run one: pick it in the list, fill in its options, press **Preview** (first 500 records) or **Run report** (everything), then download. Any of them can be scheduled under **Schedules** and sent to active ISC identities. You can also build your own with **New report**.

### Access model

| Report | What it lists | Options |
|---|---|---|
| Access profiles without an owner | Access profiles with no owner, so approvals and reviews have nobody to go to. | Sources (leave empty for all) |
| Entitlements without an owner | Entitlements with no owner. Approvals and certifications that route to the entitlement owner have nobody to go to for these. | Sources (leave empty for all) |
| Identities that hold an entitlement | Everyone holding an entitlement whose name contains the text you give, optionally only on some sources, and whether it was assigned directly or through a role or access profile. | Entitlement name contains; Sources (leave empty for all) |
| Identities with privileged access | Everyone who holds privileged access, one row per privileged item. | Sources (leave empty for all) |
| Members of a role | Everyone who holds the roles you pick, one row per identity and role. | Roles |
| Members of an access profile | Everyone who holds the access profiles you pick, one row per identity and access profile. | Access profiles |
| Number of members per access profile | How many identities hold each access profile, by source. Access profiles nobody holds do not appear here. On screen, click a number to open the identities behind it; that list has its own download. | Access profiles (leave empty for all); Sources (leave empty for all) |
| Number of members per role | How many identities hold each role. Roles nobody holds do not appear here; compare with the full role list to find them. On screen, click a number to open the identities behind it; that list has its own Excel and CSV download. | Roles (leave empty for all) |
| Roles and access profiles nobody holds | Roles and access profiles that no identity holds today: clean-up candidates, or criteria that match nobody. Pick sources to also list the entitlements of those sources that nobody holds. ISC has no query for this, so every role, access profile and entitlement is counted with one search; on a large tenant this takes a while. | What to check (default roles and access profiles); Only access profiles of these sources (leave empty for all); Also check the entitlements of these sources (leave empty for none) |
| Roles without an owner | Roles with no owner, so role approvals and reviews have nobody to go to. | none |

### Application owners

| Report | What it lists | Options |
|---|---|---|
| All accounts on an application (source) | All accounts on the sources you pick, with the identity behind each account. Meant for application owners; the scheduled runner can lock each owner to their own source. | Sources |
| Entitlements held on an application (source) | One row per identity and entitlement on the sources you pick, with how it was granted. | Sources |

### Certifications

| Report | What it lists | Options |
|---|---|---|
| Certification campaign progress | Open campaigns with their deadline and how many certifications are done. | Campaign statuses to include (default ACTIVE,STAGED) |
| Certification decisions | Every decision in the selected campaigns: who reviewed what, the decision and the comment. ISC only returns certifications the credential may review, so run it with a certification admin's token. | Campaigns to include, as an API filter (default status eq "COMPLETED"); Only campaigns whose name contains this text (leave empty for all) |
| Open certification items per reviewer | How many certification decisions each reviewer still has to make, per campaign. Send it to campaign owners before the deadline. Needs a certification admin's token. | Campaign (a name or part of one; leave empty for all); Reviewer (a name or part of one; leave empty for all) |

### Configuration

| Report | What it lists | Options |
|---|---|---|
| Identity attribute mappings | For every identity profile, where each identity attribute comes from: the source attribute, saved transform, rule or static value. Useful to document the setup or to find attributes mapped from the wrong source. | Only this identity attribute (optional) |

### Hygiene

| Report | What it lists | Options |
|---|---|---|
| Accounts with an old password | Accounts of active identities whose password was last set more than the given number of days ago, on the sources you pick. Only sources that report a password date can appear. | Password older than how many days (default 90); Sources (leave empty for all) |
| Active identities without a manager | Active identities with no manager. Manager approvals and manager certifications have no one to go to for them. | Lifecycle states (leave empty for all) |
| All sources (ID, connector, owner, status) | Every source with its ID, connector, owner and health status. Use the IDs to narrow other reports. | none |
| Disabled accounts of active identities | Accounts that are disabled although the identity is active. Often a missed re-hire, a leave of absence that ended, or a manual change in the application. | Sources (leave empty for all) |
| Last logon of accounts on a source | Every account on the sources you pick with the date it last signed in, how many days ago that was, and the lifecycle state of its identity. The date comes from the account attribute lastLogonTimestamp, which Active Directory sources send when it is in the source's account schema; Active Directory itself only updates it about every two weeks, so read it as "around that date". Accounts without a date never signed in, or the source does not send the attribute. Pick lifecycle states (for example disabled or terminated) and a number of days to see who in those states signed in recently. | Sources (for example your Active Directory sources); Lifecycle states of the identity (leave empty for all); Only accounts that signed in within the last how many days (leave empty for all) |
| Number of accounts per source (correlated, uncorrelated, active, disabled) | For every source: how many accounts it has, how many are linked to an identity and how many are not, how many are active or disabled, and how many of the unlinked ones are still active. Totals and uncorrelated come from ISC's own counts. Active and disabled do too where ISC gives them; otherwise the accounts of that source are read, which takes longer on large sources. Pick one or more sources to count only those. On screen, click any number to open the accounts behind it; that list has its own Excel and CSV download. | Sources (leave empty for all) |
| Service and machine accounts | Accounts ISC classifies as machine accounts, linked or not, on the sources you pick. Picking sources makes this much faster on large tenants. | Sources (leave empty for all) |
| Sources without an owner or in error | Sources that have no owner, or whose health status is an error or failure. Sources ISC has not checked yet are not counted as errors. | none |
| Uncorrelated accounts (not linked to an identity) | Accounts that ISC could not correlate to an identity. They are not covered by certifications or leaver processing until someone links or removes them. Pick one or more sources to read only those (much faster on large tenants). For the reason an account did not link, open Warnings > Accounts > Uncorrelated account diagnosis. | Sources (leave empty for all) |

### Identities

| Report | What it lists | Options |
|---|---|---|
| Access of a manager's team | The access of everyone who reports to a manager, one row per identity and access item. Give the manager's username or display name. | Manager (username or display name) |
| Active identities missing key attributes | Active identities with no email, manager, department or lifecycle state. These break notifications, approvals, role criteria and leaver processing, and usually point to a mapping or HR data problem. | Lifecycle states (leave empty for all) |
| All access of an identity | All roles, access profiles and entitlements of the identities you name (username or email), with how each was granted. Useful for investigations and access reviews. | Usernames or emails |
| Email addresses used by more than one identity | Email addresses shared by two or more identities: often duplicates created by a second authoritative source or a re-hire. Duplicates confuse correlation, notifications and reviews. | none |
| Identities with processing errors | Identities that ISC could not process (refresh) cleanly, with the error it recorded. Their attributes, roles and access may be out of date until the cause is fixed. | Lifecycle states (leave empty for all) |
| Identities with the most access | The 100 identities with the most access items, a starting point for least-privilege clean-up. | Lifecycle states (leave empty for all) |
| Last logon of a manager's team | For everyone who reports to a manager: their accounts on the sources you pick, when each last signed in, and the identity's lifecycle state. A manager can see at a glance an account that signed in while its owner is on leave or has left. The date comes from the account attribute lastLogonTimestamp (Active Directory), accurate to about two weeks. Give the manager's username or display name. For a team of up to 60 only their accounts are read; for a larger team every account on the source is read, which takes longer. | Manager (username or display name); Sources (for example your Active Directory sources); Lifecycle states of the identity (leave empty for all); Only accounts that signed in within the last how many days (leave empty for all) |
| Managers and the identities reporting to them | Every manager with the identities who report to them, one row per identity. No access, just who reports to whom. Filter by manager on the screen, or use Count by Manager for team sizes. | Manager (username or display name; leave empty for all) |
| New identities (joiners) | Identities created in the last few days, with their manager and how many accounts they already have. | Created in the last how many days (default 30) |
| Number of direct reports per manager | How many active identities report to each manager, largest teams first. Managers with very large teams are slow reviewers in manager certifications. | Manager (username or display name; leave empty for all) |
| Number of identities per lifecycle state | How many identities are in each lifecycle state, per identity profile. A quick picture of joiners, movers and leavers, and of identities with no lifecycle state at all. | none |

### Lifecycle

| Report | What it lists | Options |
|---|---|---|
| Accounts that signed in although the identity is inactive | Accounts on the sources you pick that signed in within the last days although ISC holds their identity as inactive (left, terminated or on long leave). Pick lifecycle states (for example disabled, terminated or on leave) to look at exactly those states instead. Someone else may be using the account, or the leaver process missed it: check each one. The date comes from the account attribute lastLogonTimestamp (Active Directory), which is accurate to about two weeks, so choose a period longer than that. | Sources (for example your Active Directory sources); Signed in within the last how many days (default 30); Lifecycle states that should not be signing in (leave empty for every identity ISC holds as inactive) |
| Entitlements still held by identities that have left | Every entitlement that an inactive identity still holds, with whether it was assigned directly or through a role or access profile. | Lifecycle states that mean the identity has left (default inactive,terminated) |
| Recent leavers and the access they still hold | Identities in a leaver lifecycle state whose identity changed in the last few days, with how many accounts and access items they still hold. | Changed in the last how many days (default 30); Lifecycle states that mean the identity has left (default inactive,terminated) |
| Terminated identities with active accounts | Identities who have left (inactive identity or a leaver lifecycle state) but still have enabled accounts on non-authoritative sources. Each row is one account that should probably be disabled. | Lifecycle states that mean the identity has left (default inactive,terminated); Sources (leave empty for all) |

### Operations

| Report | What it lists | Options |
|---|---|---|
| Aggregation runs per source (passed and failed) | How many aggregations ran per source in the last days and how many passed or failed. Sources that are missing from the list did not aggregate at all in that time. | In the last how many days (default 7); Sources (leave empty for all) |
| All audit events in the last days | Everything ISC recorded in the last few days. Use "Count by" to see the busiest event types, or narrow it to identities or event names. | In the last how many days (default 1); Only events about this identity or object (name, optional) |
| Failed aggregations (daily) | Account and entitlement aggregations that failed in the last days, by source, with the details ISC recorded. A failed aggregation means ISC is working with old data for that source. | In the last how many days (default 1); Sources (leave empty for all) |
| Failed audit events in the last days | Audit events that failed in the last few days (provisioning, access, source operations), with who or what they were about. A daily look at this catches stuck joiners and leavers early. | In the last how many days (default 1) |
| Failed workflow runs (daily) | Runs of enabled workflows that failed in the last days, with the step that failed. A failed run is left out when a later run of the same workflow for the same identity (or the same input) completed; choose "everything" to list those too. "No later run" means nothing has retried it. ISC does not mark retries, so the match is IdentityScope's own. | In the last how many days (default 1); What to list (default not yet succeeded) |
| Provisioning errors (daily) | Account changes ISC tried to make in the last days that ended with an error, one row per item (an attribute change, or the account itself), with the error text. A failure is left out when the same change for the same identity, source and item went through on a later try; choose "everything" to list those too. ISC does not mark retries, so the match is IdentityScope's own. Run it every morning or schedule it. | In the last how many days (default 1); What to list (default not yet succeeded); Sources (leave empty for all) |
| Provisioning errors grouped by cause | The provisioning errors of the last days collapsed into their causes: names, emails, IDs and numbers are removed from each message, so 200 errors about 200 identities show as the few problems behind them. Fix the top line first. | In the last how many days (default 1) |

### Requests

| Report | What it lists | Options |
|---|---|---|
| Access request audit trail | Every access request of the last days with each approval step: who decided, the decision, the approver's comment and when, and how the request ended. One row per approval step, so it can go to auditors as approval evidence. Needs an org admin's token. | Submitted in the last how many days (default 30); Requested for (a name or part of one; leave empty for everyone); Access requested (a name or part of one; leave empty for all) |
| Access requests in the last days | All access requests submitted in the last few days and where each one stands. Needs an org admin's token. | Submitted in the last how many days (default 7); Requested for (a name or part of one; leave empty for everyone); Access requested (a name or part of one; leave empty for all) |
| Access requests stuck in progress | Access requests that are still running after the given number of days, with who they are waiting on. Needs an org admin's token. | Only requests older than this many days (default 3); Requested for (a name or part of one; leave empty for everyone); Access requested (a name or part of one; leave empty for all) |

## If something shows nothing

- **Zero rows and a yellow note about permission:** the sign-in lacks a scope. Run **Health check** to see which.
- **Zero rows, no note:** the tenant has nothing of that kind in the period. Widen the period first.
- **"No account has a value in ...":** the attribute name differs on your source; the note suggests names that look right.
- **Non-employees says "no permission":** add the `nerm:api:read-only` scope to the token and check the NERM address.
- **A value looks wrong:** open the identity or source in **Lookup** to see the raw data ISC returned, then report it with a screenshot.
