# IdentityScope

*A read-only companion for **SailPoint Identity Security Cloud (ISC)**.*

Connect it to a tenant, run the first check, and you see what needs attention: provisioning that
failed and never recovered, approval groups nobody is in, service accounts nobody owns, event
triggers that stopped delivering. It comes with 50 ready-made reports you can schedule. It only
reads from ISC: it cannot change a tenant.

| | | |
|---|---|---|
| ![Instant check](docs/images/instant-check.jpg) One click, every daily check | ![Governance groups](docs/images/governance-groups.jpg) An approval group nobody is in, and what depends on it | ![Accounts per source](docs/images/accounts-per-source.jpg) Accounts per source, with the list behind every number |

**Get it**

| | How |
|---|---|
| Windows, nothing to install | Download the signed edition from the [releases page](https://github.com/surendravitla/identityscope/releases), unzip, double-click **IdentityScope** |
| Node.js 22 or later, any system | `npx identityscope ui` |
| Just looking | Start it, click **Try the demo tenant**, then **Take the 2-minute tour**. No sign-in, no token |

Free and open source (MIT). [User guide](docs/USER-GUIDE.md) · [For security teams](docs/FOR-SECURITY-TEAMS.md) · [Code signing policy](CODE_SIGNING_POLICY.md) · [Report a problem or an idea](https://github.com/surendravitla/identityscope/issues/new)

## Who it is for

- **ISC administrators and identity teams.** Build your own reports with point-and-click filters
  (50 ready-made), export them to Excel, CSV or HTML, deliver them on a schedule by email, Teams or
  Slack, get alerts that explain *why* things fail, preview a role change before saving it, and
  hand auditors an evidence pack.
- **Anyone with more than one tenant.** Almost every company has at least a sandbox or QA tenant
  next to production. The **All tenants** overview runs the daily checks on all of them side by
  side and sends one summary when something is new or worse.
- **Partners and consultants who look after several customer tenants.** The same overview, one row
  per customer.

**How it fits with ISC.** ISC is where identity is managed: its dashboards, Access Intelligence
Center, Configuration Hub and role discovery are the place to start, and IdentityScope does not
replace any of them. It is a convenience on top, for day-to-day questions: error causes grouped by
pattern, alerts only when something is new or worse, results delivered to people who do not sign in
to ISC, a role change preview, an audit evidence pack, and several tenants on one page. Everything
it shows comes from ISC's own public, read-only APIs.

IdentityScope is an independent tool and is not made or endorsed by SailPoint. The command is
`identityscope`; `isc-reports` still works as an alias.

It has four parts that share one engine:

| Part | For | What it does |
| --- | --- | --- |
| Report screen (`identityscope ui`, or double-click `launcher/IdentityScope.cmd` on Windows) | Everyone | Connect, pick a report, run it, see the table, download Excel/CSV/HTML, design your own, health check |
| Report library | Everyone | 50 ready-made reports |
| `identityscope` command line and scheduler | Admins, ops | Run reports, save files, email them or post to Teams or Slack on a schedule (Docker, cron, GitHub Actions) |
| Report Builder in the SailPoint UI Development Kit | Admins, auditors | Pick or design a report on screen, preview it, export it |

## Windows: nothing to install

There are two Windows downloads. Both are the same program, need no installation and no admin
rights, and keep everything on your computer.

| Download | What is in it | Pick it when |
|---|---|---|
| **Signed edition** (`IdentityScope-<version>-windows-signed.zip`) | `node.exe` exactly as published on nodejs.org, signed by the OpenJS Foundation, with IdentityScope as a script beside it | You are not sure, or your company restricts what may run. Start here |
| **Single file** (`IdentityScope-<version>-windows.zip`) | `IdentityScope.exe`: Node.js and IdentityScope in one file. Not signed | You want one file and your computer lets you run unsigned programs |

### Signed edition

Unzip it and double-click **IdentityScope** (the file `IdentityScope.cmd`, not `node`). A black
window opens (keep it open while you work) and the report screen opens in your browser. Windows
sees a signed program from a known publisher, so there is no "Windows protected your PC" screen to
click through. It has been tried on a company computer that refuses the unsigned
`IdentityScope.exe` and gives no **Run anyway** button, and it started there. That is one computer:
a company that only allows programs from an approved list will refuse this one too.

To see the signature, right-click `node.exe` → Properties → Digital Signatures. `START-HERE.txt` in
the zip gives the SHA-256 of `node.exe`. The script `identityscope.cjs` is not signed; the
signature covers Node.js only.

From a command prompt in that folder every command below works through the same file, for example
`IdentityScope.cmd doctor`.

### Single file

Download **IdentityScope.exe** and double-click it. Windows may say "Windows protected your PC"
because the file is not code-signed: click **More info** → **Run anyway**. This is not a virus
warning: SmartScreen shows it for any program without a publisher's signature ("Unknown
publisher"). If there is no **Run anyway** button, your company has switched it off; use the signed
edition. The same file also works from a command prompt, for example `"IdentityScope.exe" doctor`.

### With either download

Automatic schedules created from the screen run the file you started, so keep the folder in a
permanent place (for example `C:\Tools\IdentityScope`) before turning schedules on.

Before you run a download, check that it is the original. In PowerShell, in the folder with the zip:

```
Get-FileHash IdentityScope-<version>-windows-signed.zip -Algorithm SHA256
```

The result must match the line for that file in `SHA256SUMS.txt` from the same release. If it does
not, delete the file and download it again.

### If Node.js is already on the computer

Then nothing new has to be downloaded as a program:

| Way | Use it when |
|---|---|
| **npm** (`npx identityscope ui`) | Node.js 22 or later is installed and allowed |
| **Node.js edition** (`IdentityScope-<version>-node.zip`) | Node.js is installed but npm is closed off. Double-click `IdentityScope.cmd` (Windows) or run `./identityscope.sh` (macOS, Linux) |

### If your company still refuses it

[docs/FOR-SECURITY-TEAMS.md](docs/FOR-SECURITY-TEAMS.md) is one page written for the team that
decides: what the tool reads, what it never does, what it stores and how to check a download. Do
not work around a block on a client's computer; ask for it to be allowed.

### Building and signing it yourself

`npm run build`, then for the signed edition
`node scripts/build-node-zip.mjs --out <folder> --with-node <node.exe> --node-license <LICENSE>`
(leave the last two out for the Node.js edition), and for the single file
`node scripts/build-exe.mjs --target <node.exe> --blob-node <node of the same version> --out "IdentityScope.exe"`.
The Windows `node.exe` comes from nodejs.org, unchanged.

**Signing the exe with your company's certificate** removes the "Windows protected your PC" warning
and helps with antivirus tools that distrust unsigned programs. On Windows, with the certificate
installed: `signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a IdentityScope.exe`
(signtool comes with the Windows SDK; use your certificate provider's timestamp server). Sign after
building and do not change the file afterwards. The project's own plan for a signed
`IdentityScope.exe` is in the [code signing policy](CODE_SIGNING_POLICY.md).

## Report screen

**Eight sections, one place for each thing.** The bar at the top has Home and eight sections; the
pages of a section are listed in a panel on the left (in a row under the bar on a narrow window).

| Section | The question it answers | Pages |
|---|---|---|
| **Health** | Is everything working today? | Instant check (with a health score), Warnings, What changed, Logs |
| **Investigate** | Tell me everything about this one thing | Identity or source (with incident pack and leaver proof), Request |
| **Reports** | Give me a list across the tenant | Report library, Schedules, Monthly insights, Owner statements |
| **Audit** | What can I hand to an auditor? | Certifications, Who has what, Speed and history, Evidence pack, Sample workbench |
| **Access Model** | What is in our roles, who has them and why? | Compare roles, Role or access lookup, What is in every role, Access outside roles, Role change preview, Role mining |
| **Go-Live Readiness** | Is this tenant ready to go live? | Go-live checklist, Compare and sign off, Campaign preview, Deprecated APIs |
| **Developer** | How do I build and test this? | Test lab (transform lab, account create preview, workflow lab), Builders, Web Services helper, Connector review, Explain this, Testers |
| **Tenant** | How is this tenant set up? | Overview, Architecture document, Non-employees |

Pictures from the built-in demo tenant (every name and number in them is made up):

| | |
|---|---|
| ![Home](docs/images/home.jpg) Home | ![Instant check](docs/images/instant-check.jpg) Instant check |
| ![Failures that succeeded later](docs/images/retries.jpg) Provisioning errors, with retries counted apart | ![Access map](docs/images/access-map.jpg) Access map |
| ![Non-human identities](docs/images/non-human.jpg) Non-human identities | ![Accounts per source](docs/images/accounts-per-source.jpg) Accounts per source |
| ![A real workflow run](docs/images/workflow-run.jpg) A real workflow run, step by step | ![Event triggers](docs/images/event-triggers.jpg) Event trigger deliveries |
| ![Manual tasks](docs/images/manual-tasks.jpg) Open manual tasks | ![Access profiles](docs/images/access-profiles.jpg) What is in every access profile |
| ![Who has an entitlement](docs/images/who-has-entitlement.jpg) Who has an entitlement, and through which role | |

**All tenants** and a search box (**Ctrl+K**, Cmd+K on a Mac) stay at the top of every page. The
search finds every page, tab and report by name or by what you need ("rotate secret", "drift", "joiner").

What the newer pages do:

- **Health score** (Instant check): one number from the last instant check. Every check
  counts the same; a check in trouble costs its full share, one to look at costs half. It is
  IdentityScope's own calculation, not a SailPoint figure, and the page lists what lowers it.
- **What changed** (Health): who changed what in ISC, changes to sensitive settings, and how the
  setup differs between two days.
- **Incident pack** and **Leaver proof** (Investigate, on the page of one identity): everything
  about the identity in one file; and for a leaver, which accounts are closed, which are still
  enabled, and when each change happened. Dates go back as far as ISC keeps its events.
- **Access map** (Investigate): a picture of what one identity can reach and through what path:
  accounts, roles, access profiles and entitlements, with privileged access in red. It can also
  start from an entitlement (who can reach it, and through which roles) or from a source. Large
  sets are folded into one box until opened; the picture can be downloaded. A direct entitlement
  is shown as direct; the map cannot tell whether it was requested or set outside ISC.
- **Non-human identities** (Investigate): service accounts, machine accounts, API clients and
  personal access tokens in one list with owner, last use and what stands out. The earlier
  Service accounts and API credentials pages are its two detail tabs. Last-used dates and owners
  of machine accounts are shown where ISC has them. Choose sources and it also reads their
  accounts for two more groups, kept apart from ISC's own classification: accounts **named like a
  service account** (a word list you can edit: svc, service, bot, app, api, batch and so on, as a
  separate part of the name) and accounts **ISC's machine account discovery suggests**, with ISC's
  reasons. ISC answers for one account at a time, so you set how many to ask about. A table per
  source shows whether ISC's machine account list and the machine flag on accounts give the same
  number. On a tenant without Machine Identity Security the name group is the main list. A name
  match is a guess. Only the accounts of the chosen sources are read. A word can be required as a
  separate part of the name (svc_backup, svcBackup), accepted at the start or end too (svcbackup,
  the default), or anywhere in the name. For accounts found by name the **last sign-in** is read
  from an attribute of the account itself (for Active Directory, lastLogonTimestamp); the page
  proposes the attribute most accounts have a date in, per source, and marks enabled accounts with
  no sign-in for 90 days (changeable) or none at all. Active Directory updates that attribute only
  every 9 to 14 days. The words, the match setting and the chosen attributes are remembered on
  this computer, per tenant.
- **Role or access** (Investigate): why an identity is in a role or not, rule by rule; and what
  depends on a role or access profile (identities, roles, lifecycle states, separation-of-duties
  policies, open requests) before you change or remove it.
- **Request** (Investigate): stuck requests with the phase and who each waits on, the trail of
  approvals, and who approves what.
- **Owner statements** (Reports): one page per owner with what they own, its size and what needs
  attention, to download and send. Sending them on a schedule is not built in.
- **Sample workbench** (Audit): a random sample of leavers, joiners or access requests with a
  pass or "explain" for each item. The sample number makes the same draw repeatable.
- **Campaign preview** (Audit): an estimate of a manager certification before you start it:
  identities, access items, reviewers by workload, reviewers who left. ISC builds the real campaign.
- **Compare and sign off** (Go-Live Readiness): the tenant comparison with a tick per reviewed difference
  and a sign-off sheet. The ticks stay in the browser tab.
- **Go-live checklist** (Go-Live Readiness): owners, connections, Virtual Appliances, lifecycle states,
  workflows and controls in one list.
- **Deprecated APIs** (Go-Live Readiness): finds ISC API calls in your workflows, and in a folder of scripts
  on this computer if you name one, and marks those SailPoint's specification lists as deprecated.
  The list is packed with each version (its date is shown), so it is as current as the version
  you run. It cannot see calls other programs make to the tenant. IdentityScope also notes when
  ISC answers one of its own calls with `X-Deprecated: true`.
- **Architecture document** (Tenant): how the tenant handles joiners, movers and leavers, written
  from its configuration. It has a summary, a **gaps and risks** chapter (no owner, no approval,
  no leaver state and the like, each a prompt to look), a chapter for **every identity profile**
  with its own joiner and leaver flow charts and the identities in each lifecycle state, the access
  model, approvals and separation-of-duties policies, **each workflow as a flow chart** with its
  branches, **a page per source** (connector, how accounts are matched to identities, account
  counts, which lifecycle states disable its accounts) and **every transform explained in words**.
  A short version for leadership and a full one for the team, each as **PDF** and **Word**; both
  files are written by IdentityScope itself, with no added library. Each chapter has a notes box
  for the business reason: a note is kept on this computer and printed at the end of its chapter.
  One active identity per identity profile is read as the worked example, so its name and
  attribute values appear in the full document. The PDF uses the standard fonts, so names in
  non-Latin scripts show as "?" there; the Word file keeps every character. A very large workflow
  is drawn up to 24 steps, and an unusual transform is described by its settings. The code of
  cloud rules is not included.

**Appearance.** The slider button in the top bar switches between light and dark (or follows the
computer) and offers six single colours, six colourful gradient themes and two text sizes. The choice is remembered in the browser on that computer;
nothing about the tenant is stored with it. **A way back:** when a link takes you to another page,
a bar at the top leads back to where you were.

```bash
identityscope ui
```

Opens the report screen in your browser (http://localhost:4317). It runs only on your computer
(127.0.0.1), with a random key in the address so other web sites cannot use it. Your client secret stays
in that process's memory and is never sent to the page.

After connecting you land on **Home**: the counts from the last instant check, what needs
attention today, and the eight sections; the name at the top left brings you back to it. The **Reports** page has a searchable gallery of the ready-made reports and a point-and-click **report
designer**: pick what a row is (identities, identities and their accounts or access, accounts, entitlements,
roles, access profiles, sources, audit events, requests, review decisions, campaigns), add filters,
choose columns or counts, sort, preview and save. Fields and value suggestions come from a sample of
your own tenant, so custom identity attributes are offered too. Any filter can be marked **"ask each
time the report runs"**, which turns it into an option for the people who run or schedule the report.

**Instant check** (Health) runs every daily check in one click and shows a green, amber or red
tile for each: provisioning errors (with their top causes), failed aggregations, sources not
aggregated, sources in error or without owner, identities with processing errors, stuck access
requests, leavers with enabled accounts, certification campaigns at risk, growth of uncorrelated
accounts, API credentials, access ending soon, items waiting on identities who left, ISC admins who left,
and (once set up) identities active after their end date. Each tile shows what is new since the previous check and a trend line; click it for the
rows and a link to the full report. **Limits** sets when a check turns amber or red, its period, or
switches it off. The page can refresh itself every few minutes, for a team screen. The numbers and
the identifiers of rows already seen are kept on this computer in `history.json` (no report data),
which is what makes trends and "new since the previous check" work; scheduled instant checks add to
the same history.

**Warnings** (Health): things that break on a date or stall quietly, found before someone notices
the hard way. Its tabs:

- **Aggregation safety**: per source, the delete threshold, how many account aggregations ran and
  failed, and sources that did not aggregate at all.
- **Lifecycle settings**: what each lifecycle state of each identity profile does to accounts and
  access, and leaver states that turn nothing off or leave some sources on.
- **Governance groups**: groups with no members, only members who left, an owner who left, or no
  use anywhere.
- **Service accounts**: service and machine accounts without an owner, with an owner who left, or
  not used for a long time, and who owns which. Uses Machine Identity Security when the tenant has
  it; otherwise the accounts ISC marks as machine accounts.
- **Several accounts**: identities with more than one account on the same source; on the authoritative
  source this usually means a duplicate HR record or a rehire.
- **Password failures**: password changes, resets and syncs that failed, per identity and source.
- **Threat signals** (eight tabs; signals to look at, not verdicts):
  - **Risk by identity**: the signals of the other threat tabs added up per identity, so someone who
    shows on several comes first.
  - **Privileged access gained**: privileged entitlements an identity holds now and did not hold at
    the previous look, each checked against what ISC itself provisioned in between. "No ISC record"
    means it was granted on the application. The first run only remembers who holds what
    (identity and entitlement IDs, in an owner-only file on this computer); findings appear from
    the second run and stay listed for 90 days while the access is still held.
  - **Accounts created outside ISC**: accounts that appeared in the period and that ISC marks as
    aggregated, not provisioned, on sources that are not authoritative; the ones nobody owns or
    that already have access come first. A source that was just connected is recognised and its
    accounts are listed last.
  - **Sensitive changes**: configuration changes that touch a control (rules, lifecycle states,
    source safety settings, password and SOD policies, event subscriptions, anything removed) and
    API clients and tokens created since, compared with an earlier configuration snapshot on this
    computer, with who made the change where ISC's audit log names someone.
  - **Sign-in signals**: many failed sign-ins for one identity in a day, a successful sign-in right
    after a run of failures, sign-ins by identities who have left, and (when the events carry one) a
    network address trying many identities. From ISC's own sign-in events; sign-ins handled by a
    separate identity provider are recorded there, not in ISC.
  - **Self-approvals**: access requests approved by the identity who gets the access, or by whoever
    requested it for someone else.
  - **Admin activity**: changes to tenant settings, sources, users and access items by who made
    them, with people who have left and non-person actors (API clients, tokens) marked.
  - **Access spikes**: identities given unusually many access items in one day.
- **Mass changes**: provisioning per day (all changes, disables, deletes, new accounts, removed access),
  with today or yesterday flagged when it is far above the usual day, and the sources behind a spike.
  A bad HR file or transform can change thousands of accounts overnight.
- **Provisioning loops**: the same change for the same identity and source sent again and again (an
  attribute sync that never sticks, a request ISC keeps re-sending).
- **Changed outside ISC**: accounts disabled on the application although ISC never disabled them, and
  accounts enabled again after ISC disabled them. Compared with every disable and enable ISC still
  has on record (not only recent ones), and the last one ISC sent is shown per account.
- **Attribute sync drift**: for a source with attribute sync, values on the account that differ from
  ISC, plus attribute syncs that failed. Target attributes that no account has a value for (not
  aggregated) are left out and named.
- **Group approvals**: access approvals waiting on a governance group, with how many members can
  still approve; "nobody can approve" when all have left.
- **Manager left**: active identities, contractors included, whose manager or sponsor has left or is not
  in ISC. Narrow it with a search query.
- **Coming up**: who starts or ends in the next days (by the start-date and end-date attributes you
  name), the lifecycle state they are in now and what the states of their identity profile are set
  to do, with what to check before the day: no manager, no leaver state, a leaver state that leaves
  accounts on, a starter with no account yet. It does not predict the state ISC will choose.
- **Stuck requests**: access requests still running after a day (or the limit you pick), the phase
  each waits in and on whom, next to the sources ISC keeps re-sending the same change to, because a
  churning source delays everything queued behind it.
- **Missed joiners**: active identities missing an account on a source that nearly everyone in their
  identity profile has (birthright accounts are worked out per profile, nothing to set up), and
  optionally identities past their start date still in a pre-hire lifecycle state.
- **Missed leavers**: identities whose account on their own HR source is disabled while ISC treats them as
  active, and leavers who still have enabled accounts, roles or access profiles.
- **Accounts expiring**: accounts whose expiry date is close (Active Directory `accountExpires`, or
  any date attribute you name, on the sources you pick), and expired accounts ISC still shows as
  enabled. Reads every form the value comes in: never (the word, 0, -1, the AD maximum, year 9999),
  FILETIME, Unix seconds or milliseconds, LDAP time (yyyyMMddHHmmssZ), yyyyMMdd, ISO dates,
  MM/dd/yyyy and dd/MM/yyyy with or without a time (day-first is detected per source), and dates
  with a month name (24-Dec-2026, Thu Dec 24 00:00:00 UTC 2026). The result says how many accounts
  never expire, how many have no value, and shows any value it could not read.
- **Revokes not done**: items a reviewer revoked in a certification that the identity still holds after
  sign-off (the removal failed, is still running, or the item also comes another way), and revokes
  still waiting for sign-off.
- **Access ending**: access granted with an end date (from completed access requests), which ISC
  removes on that date, grouped by manager so each manager can be told in time.
- **Waiting on leavers**: open certification reviews and pending access approvals assigned to
  someone who left or is no longer in ISC. They do not move until someone reassigns them.
- **Review deadlines**: open certifications due within the days you choose, per reviewer, with
  decisions left. Copy the reviewers' emails or open an email draft with them in BCC.
- **End dates**: active identities whose end date (an identity attribute you name, e.g. for contractors)
  is near, and identities still active after it. Saving the attribute turns on its instant check tile.
- **ISC admins**: everyone with a user level in ISC itself (Org admin, Source admin, Help desk and
  others), who of them has left, and who is new since the last look. Evidence for a yearly admin
  review.
- **Mover leftovers**: access that almost no one else in the identity's group has, often left over from a
  previous job.
- **Access catalog**: requestable entitlements, access profiles and roles without a description or
  owner, or whose owner left, with a score per source; and **Nobody has it**: roles and access profiles
  that no identity holds (counted one by one with ISC's search), candidates to retire or roles whose
  criteria match nobody.
- **Identity data**: active identities without a manager, email or an attribute you choose, and emails
  used by more than one identity (often duplicates or test accounts).
- **Identity count**: identities and active identities, new identities per month for a year, and
  when you reach your licensed number at the current pace. Scheduled instant checks keep one count
  per day on this computer (`identity-counts.json`), so the pace becomes a net change after four weeks.

All of it uses scopes you already have (`sp:search:read`, `idn:access-request-status:read`,
`idn:campaign:read`).

**Reviews and evidence** (Audit) also brings together three questions auditors often ask:

- **Review coverage**: which sources and privileged entitlements a certification reviewed in the last
  6, 12 or 24 months, and which none did.
- **Access outliers**: active identities with far more access items than the median of their group
  (department by default, or any attribute), as a place to start reviews.
- **Provisioning speed**: how long account changes take per source (median, 90%, longest), and access
  removals (disable, delete) that took longer than your limit or are still not done.

- **Admin accounts**: admin, service and test accounts (by words in the account name) linked to an identity.
- **Request trail**: every access request of the period with each approval step: who decided, the
  decision, their comment and when, the original approver when a step was forwarded, and how the
  request ended. Filter by access item and identity; the download has one row per step, ready as
  approval evidence. Also shows how fast each approver decides (usual time, slowest, waiting now),
  and is a schedulable report, *Access request audit trail*.
- **Approver chain**: who approves a request, in what order, and who approves a revoke, for every
  access profile, role and requestable entitlement (at most 300, one call each). Flags requestable
  access that needs no approval, owner steps without an owner, and governance groups that are empty
  or deleted.
- **Outside roles**: entitlements active identities hold directly instead of through a role or access
  profile, by entitlement (how many holders got it directly) and by identity. Privileged first.
- **What is in every role**: one row per role, access profile and entitlement, with owner and source,
  to filter and download. Flags empty roles, empty access profiles and references that no longer
  exist.
- **Reassigned reviews**: certifications that were passed on, from whom to whom, the reason given,
  and whether the new reviewer is still here.
- **Leaver removal times**: per leaver, when leaving started (the lifecycle state change event, or
  the first disable ISC sent), how long each account took to be disabled, and which accounts are
  still enabled. The per-identity figure auditors ask for.
- **Attribute changes**: who changed manager, department, title, lifecycle state or any attribute you
  name, from what to what. ISC keeps no attribute history without the Identity History add-on, so
  IdentityScope remembers the values at each look (on this computer, owner-only, values of the chosen
  attributes only) and lists the changes between looks.
- **Entitlement owners**: each owner with what they own and how many identities hold each item; owners
  who left come first. Filter by owner and download to give each owner their own list.
- **Exceptions**: a register of accepted findings. Accept an item from an instant check tile with a
  reason, who accepted it and an end date (at most two years); until then it is left out of that
  tile, here and in scheduled and all-tenant checks. Expired and ended exceptions stay on record.
  Kept on this computer in `exceptions.json`.

Review coverage, access removal times and the exceptions register can also go into the evidence pack.

**Tenant > Overview**: the size of the tenant at a glance (identities, accounts, sources,
entitlements, roles, access profiles, identity profiles, transforms, workflows, VA clusters); every
Virtual Appliance cluster and appliance with its status, last contact and version; workflows with
their failed runs in the last day, week or month; and transforms with the identity profiles and
transforms that use them (to find ones nobody uses). The instant check also has tiles for VA
problems and failed workflow runs. The header shows how many API calls the screen has made.

**Reviews and evidence** (Audit) has these tabs, among others. **Certifications**: every active and recent campaign with its progress, deadline and
"at risk" or "overdue" flags; every reviewer with decisions made, approvals, revokes, approve rate
and overdue reviews; and reviews that may be rubber-stamped (everything approved and signed off
within minutes, or a large review without a single revoke). Excel download of the reviewer table.

- **Separation of duties**: write rules for access one identity should not hold together ("SF Admin
  (Salesforce)" on one side, "Approve Payments" on the other; entitlements, access profiles or roles,
  with or without the source). IdentityScope lists everyone who holds both sides, however they got the
  access. Rules are kept on this computer (`settings.json`); they work without ISC's own SOD policies.
- **Change history**: a daily snapshot of the configuration of sources, transforms, identity
  profiles, roles, access profiles and workflows (secrets hidden, IDs and timestamps removed), kept on
  this computer in the `changes` folder for up to 400 days. Pick two days to see what was added,
  removed or changed: the quickest answer to "something broke yesterday". Scheduled instant checks
  save one snapshot a day by themselves (`configSnapshot: false` on the job turns that off).
  **Drift from an approved baseline**, on the same tab: approve the snapshot of a release (for example
  the day it went to production; IdentityScope keeps a copy) and **Check for drift now** lists what was
  added, removed or changed since, setting by setting.
- **Evidence pack**: one zip for auditors with an Excel file per part (accounts per application,
  leavers with enabled accounts, leavers in the period, privileged access, orphan accounts,
  certification campaigns and decisions, access requests, separation of duties violations), a README
  saying which tenant, when, by whom and with which version, and `SHA256SUMS.txt` so an auditor can
  check that no file was changed afterwards (`sha256sum -c SHA256SUMS.txt`).

**Insights** (Reports) has three tabs. **Monthly report**: how every daily check moved during a month (first and last day,
change, days red or amber, a trend line), automatic highlights such as "Provisioning errors went
down from 40 to 4 (-90%)", and the tenant's size today. Download it as a standalone page to send or
print to PDF. It is built from the instant checks recorded on this computer, so schedule the instant
check daily.

- **License reclaim**: enabled accounts of identities who left (authoritative sources and disabled
  accounts are skipped) and accounts nobody signed in with for 90 days or more, per application, with
  the possible saving per month and per year. Enter a monthly cost per account for paid applications
  and, per source, the account attribute that holds the last sign-in (for example
  `lastLogonTimestamp` for Active Directory; it must be in the source's account schema). ISO dates,
  Active Directory FILETIME, LDAP time and Unix times are understood.
- **Access requests**: how many requests, the typical (median) wait for an approval and for the
  access, approvers with their decisions, speed and requests waiting now, and the most requested
  and most rejected access, with a weekly trend.

**Compare and sign off** (Go-Live Readiness): connect a second tenant with a personal access token (kept in
memory only) and compare by name: sources, provisioning policies, transforms, connector rules (code included), where
rules are used, identity profiles, lifecycle states, identity attributes, roles, access profiles,
governance groups, access request segments, SOD policies, password policies, workflows, event trigger
subscriptions, forms and email templates. It shows what exists only in one tenant and which settings
differ, with the settings that differ most often per type; **Ignore** one that is meant to differ
between tenants (a cluster, an owner) and it is left out of later comparisons; for code and templates, the first line that differs and how many lines do. IDs, timestamps and
secrets are ignored; lifecycle states compare access profiles and sources by name. Cloud rules cannot
be read with a plain read in ISC (only through an SP-Config export job), so "Where rules are used"
compares which objects use each rule instead. To compare cloud rule code too, turn on **Also compare
cloud rule code**: IdentityScope then starts one SP-Config export job of rules (type RULE only) in each
tenant, waits for it and compares the code. The export reads configuration and changes nothing, but it
is a job that shows in the tenant, and the API client needs SP-Config access (sp:config:read or
sp:config:manage). It is off by default and never used by change history or the drift check. Role
membership criteria are not compared yet.

**Developer toolkit** (Developer): everything for the person who builds connectors, transforms,
workflows and rules, in one place. All of it either works on text you paste or reads ISC; what a
builder produces is text for you to copy into ISC yourself. Nothing is created in the tenant.

- **Builders.** A transform from a recipe (email from names, first filled value, lookup table,
  lifecycle state from dates, date format, part of a text, condition, name capitals, phone number,
  zero padding, manager attribute, unique user name) or from any of the 37 transform types; an
  account create policy from a form; a workflow skeleton from the triggers and actions your own
  tenant offers, with starters for the ones it supports; and starter code with the inputs and the
  return value for 19 rule types (cloud, connector, JDBC, SAP, Web Services and the six PowerShell
  rules), plus a check of your own rule text for common mistakes.
- **Web Services helper.** From a sample JSON or XML response: the root path, the response mapping
  and a path tester; paging steps for five paging styles; a curl command split into the settings
  ISC asks for, with secrets hidden; and the usual reasons an aggregation reads 0 accounts.
- **Connector review.** For one source: owner, connection, schema, matching rule, create policy
  and, for a Web Services source, every operation, each marked Fix, Look or OK.
- **Explain this.** The JSON of any transform or workflow in plain words, with what looks broken.
- **Testers.** Regular expression, date pattern, and a search query counted in your tenant.

The rule starters and paging steps follow SailPoint's documentation as read when this version was
written; check them against the guide for your connector version. The rule check reads text only:
it does not compile or run a rule.

**Test lab** (Developer): try changes before you make them in ISC. Everything on this page runs on
this computer or only reads ISC: nothing is created, changed, tested or started in the tenant.

- **Transform lab**: run a transform on this computer and see each step, without
  saving anything to ISC. Start from one of your transforms or identity profile mappings, or paste a
  draft; give an input value, identity attributes and accounts. It supports the documented transform
  types (Velocity in static values with `$__dateTool`, `$__mathTool` and `$__numberTool`, dates in GMT,
  lookups, references to your other transforms, account selection with filters). Results are marked
  when only ISC can know them (custom rules, username uniqueness, some phone and country formats) and
  the engine lists what it assumed where SailPoint's documentation is silent. Keep **test cases** per
  transform (saved in `lab-tests.json` on this computer) and run them all at once. **Try it on real
  identities** reads up to 2,000 identities with their accounts and works the value out for each; with an
  attribute to compare, it shows where the result differs from what ISC holds now, which checks a
  change before you make it, and checks the engine against your own tenant. The engine matches 31 of
  the 34 runnable examples in SailPoint's transform documentation; the other three are formats only
  ISC can work out (three further examples contain errors in the documentation itself).
- **A real run, step by step** (Workflow lab): pick a workflow, press **Latest runs from ISC** and
  see one real run with every step's input, output, time and error as ISC recorded them, beside the
  lab's own walk through the same trigger input. The lab never starts a workflow, so it creates no
  run in ISC; to get a new one, press Test in ISC's workflow builder and read it here. What ISC
  did not record for a step stays blank.
- **Transform lab on a real identity**: fill the input boxes from one identity and see the value
  ISC holds now beside the result worked out here.
- **Workflow lab**: walk a workflow step by step on this computer with a trigger you give
  it: which branch each comparison takes, what each Define Variable step produces and what each action
  would send (secrets hidden). Nothing is called, so the workflow does not need to be disabled. Pretend
  the output of any step. **Replay real runs** reads the history of recent executions (ISC keeps 90
  days) and runs each again: "as it ran" checks the simulator against ISC, "with my edits" shows which
  real runs would take a different path with your draft. Loops run their first five items; forms,
  external triggers and custom actions are described, not run.
  **Examples** fill every box with a worked case: account attributes (one source, several accounts
  with a filter), references and chains of transforms, lifecycle state from HR dates, lookup,
  conditional and first valid value. **Other transforms** takes draft transforms that references
  use before the tenant's saved ones, so a chain can be tested before any of it is saved.
- **Workflow lab examples**: leaver ticket, joiner email with Define Variable, a loop over changed
  attributes and an aggregation alert, plus trigger input samples in the shapes SailPoint documents
  (Identity Attributes Changed, Identity Created, Access Request Submitted, Account Aggregation
  Completed).
- **Account create preview**: what a source's create (or update, enable, disable) policy would produce
  for one identity, field by field, worked out with the Transform lab engine. Required fields that would
  be empty are flagged; password fields are never worked out or shown; generators and rules are marked
  as only known to ISC.

**Tenant > Overview** also has, one home each:

- **Roles and access profiles nobody holds** (report): roles and access profiles that no identity
  holds today, with owner, state, how they are assigned and what is in them. Pick sources to also
  list the entitlements of those sources that nobody holds. ISC has no query for this, so each item
  is counted with one search.
- **Uncorrelated account diagnosis** (Health > Warnings > Accounts): for one source, every account
  ISC could not link to an identity, with the value it tried to match on and one reason: nothing to
  match on, no identity has the value, close but not equal (upper and lower case, spaces at the
  ends, leading zeros), more than one identity, or matches now. The box at the top shows how the
  source matches, read from its correlation settings in ISC. A correlation rule written in code
  cannot be run here; the page says when a source has one. The list of uncorrelated accounts
  behind a number of the accounts-per-source report has a button that opens it for that source.
- **Pages that can be narrowed.** The pages that used to read the whole tenant take a choice of
  roles, sources or governance groups, so a large tenant can be looked at one part at a time.
- **Options on most reports.** 45 of the 50 reports can be narrowed: by source, role, access
  profile, lifecycle state, manager, days, or part of a name. An option left empty means all.
- **Member counts open the members.** In "Number of members per role" and "Number of members per
  access profile", a click on a count opens the identities behind it, with its own download.
- **What is in every access profile** (Access Model): one row per access profile and entitlement,
  with the source, the owner and how many identities hold the profile. A second view lists the
  entitlements that sit in more than one access profile; empty access profiles and ones nobody
  holds are flagged. Counting who holds each profile is one search per access profile and can be
  switched off.
- **Who has an entitlement** (Access Model > What is in every role): pick a source, type three letters
  of an entitlement and choose it. The page lists the roles that contain it, directly or through an
  access profile, the access profiles that contain it even when no role does, and every identity that holds it with the role it comes through. Filters show the
  identities with two or more roles that grant it, those it was assigned to directly, and those with
  no role for it. ISC does not record which role delivered an entitlement, so a role is named only
  when the identity holds it and it contains the entitlement; otherwise the page says no role was
  found. Entitlements are searched as you type and never listed whole, so a source with tens of
  thousands of them stays quick. Reads up to 50,000 holders.
- **Manual tasks** (Health > Warnings): manual tasks that are still open, with who each is for, who
  holds it and for how long. ISC has no list of all open tasks in a tenant, only the tasks of one
  holder at a time, so the page asks for source owners, governance group members and any identity
  you add; a task held by someone else is not found, and the page says so at the top. It needs an
  org admin's sign-in or token and only reads: no task is completed, forwarded or approved.
- **Governance groups**: every group with its owner, its members and everything that depends on
  it. "Used in" is the list ISC keeps for each group (access profiles, roles, sources and SoD
  policies, as request reviewer, owner or managing group) plus the workflows whose steps name the
  group. A group that is still used but has nobody active in it is flagged: whatever is sent to it
  reaches no one. Certification campaigns and forms are not searched.
- **Event triggers**: every event trigger subscription with the deliveries that worked and that
  went wrong. ISC keeps the result of a delivery for 24 hours (48 when it went wrong) and returns
  the latest 2,000 at most, so each read keeps the number per subscription and day on this
  computer: a subscription that broke last week still shows, and one that used to fire and has
  stopped is flagged as gone quiet after two weeks of counts. Only counts and error texts are
  kept, never the content of an event. The opt-in check "Event trigger deliveries" does the same
  read with the daily check. This tab needs the right to read trigger invocation status (ISC names
  the scope `sp:trigger-service-invocation-status:read`); without it the subscriptions are listed
  without counts.
- **Rule usage**: every connector rule (and, with the opt-in SP-Config export, every cloud rule) with
  the sources, provisioning policies, transforms, identity profiles and identity attributes that use
  it. Unused rules are cleanup candidates; rules used but missing fail when they are called.
- **Transforms** (where each is used): before you change a transform, every identity profile mapping, other transform
  and source provisioning policy that uses it, also through chains of transforms ("through Clean
  Name → Build Email"), and how many identities those identity profiles cover. Lists transforms nothing
  uses. Rules run code IdentityScope cannot read, so anything a rule does is not included.
- **Workflows** (health): runs and failures of every workflow per week over 7 to 90 days, flags (fails
  every run, failing more this week, enabled but never ran, last run failed) and why runs failed,
  read from the history of failed runs and grouped, with IDs, numbers and names taken out so the
  same problem counts once.
- **Credential map**: every client ID, user and endpoint used in workflow steps and source
  connections, grouped by credential, with secrets typed into a step, steps too old to use Parameter
  Storage, calls to another ISC tenant and credential providers marked: a checklist for rotating a
  secret or promoting to production. Secret values are never read; only whether a field is filled in.

**Ownership** (Lookup tab): who owns every source, role, access profile, entitlement, workflow and
identity profile; how many have no owner; and everything owned by identities who left or no longer
exist, ready to hand over. Click an owner to see everything they own.

**Logs** (Health): find out why a source failed without signing in to a server.

- **Connector log (ccg.log)**: ISC has no API that returns the connector log of a Virtual
  Appliance, so IdentityScope reads a copy. Copy `/home/sailpoint/log/ccg.log` from the appliance
  to this computer or a shared folder once (or have it dropped there), then give the path of the
  file or its folder, or choose the file in the browser. A folder reads every log file in it,
  rotated and `.gz` files included. You get the errors and warnings **grouped and counted** (4,000
  lines that differ only in a name or a number are one row), per source and per hour, with the
  full error detail on a click, and filters for source, level, text and time. The file is read
  line by line, so its size does not matter (5,000,000 lines need about 30 MB of memory). Nothing
  from the log is stored or sent anywhere, and values that look like passwords, tokens or keys are
  hidden. Lines that are not in the ccg.log format are counted and never shown.
- **What ISC recorded**: one timeline per source of what ISC itself has: aggregations and source
  changes from the audit log, provisioning that ended with an error, and the state of the Virtual
  Appliances now. This is ISC's own summary of each error, and it works for every source, SaaS
  connectors included, with no file.

Not included: the logs of SaaS connectors. SailPoint's CLI can tail them, but the endpoint it uses
is not in the published API, so IdentityScope does not call it.

**Non-employees** (Tenant) reads Non-Employee Risk Management (NERM) with the same sign-in and
checks it against ISC. Enter the NERM address once per tenant (`acme`, or
`https://acme.nonemployee.com`). Only `GET` requests on seven NERM read endpoints are sent (profiles,
profile types and their attributes, users, workflow sessions, risk levels and risk scores); anything
else is refused before it leaves your computer.

- **End dates and sponsors**: active non-employees past their end date or ending soon, and those
  without a sponsor or whose sponsor has left ISC. The end date comes from a date attribute with end,
  expiry or termination in its name, unless you name one; sponsors are owner attributes, matched to
  ISC by email.
- **NERM vs ISC**: profiles terminated in NERM but active in ISC, the reverse, and active profiles
  with no identity in ISC (matched through the accounts on the NERM source in ISC).
- **Waiting workflows**: NERM workflow sessions still waiting on an approval, review or another step.
- **High risk**: profiles at the highest NERM risk level, active ones first.
- **Portal users who left**: sponsors, managers and admins who can still sign in to NERM although
  their identity in ISC has left.

**Identity or source** (Investigate) puts one identity or one source on one page:

- **Identity**: search by name, username or email. Shows lifecycle state, manager and profile, every
  account (disabled, locked, privileged, password date), all access and whether it was assigned
  directly, provisioning of the last 30 days with errors, access requests, audit events, a **timeline**
  that puts lifecycle changes, audit events, account changes and access requests in one list, and plain
  hints such as "Locked account: Active Directory" or "1 provisioning change failed: Create Account on
  Salesforce: Duplicate username". Made for "why can't this identity log in?"
- **Source**: every source with its connection status and last aggregation, then per source: account,
  uncorrelated and entitlement counts, entitlements without owner, the aggregations of the last 30
  days with their errors, and provisioning errors of the last 7 days grouped by cause. Also the
  source's configuration with secrets hidden, an **Open in ISC** button, and opt-in **connector
  diagnostics**: test connection, ping the VA cluster and peek up to 25 live objects. Diagnostics are
  off until you switch them on, ask before every action and are logged in `logs/diagnostics.log`.

**Error causes**: provisioning errors are grouped by cause by removing names, emails, DNs, IDs,
numbers and quoted values from each message, so 200 errors about 200 identities show as the two or three
problems behind them (`provisioning-error-causes` report, the instant check and the source page).

**Role tools** (Access Model) answer two questions before anyone changes a role. The preview also
shows, for each condition on its own, how many identities match it, how many have any value for the
attribute and its most common values, so a typo in a value or an attribute that is not searchable
in ISC is easy to spot.

- **Compare roles**: pick two to six roles to see their access side by side (including the
  entitlements that come through access profiles), which items they share, how similar the first two
  are, and how many identities hold each, both or only one. Good for finding duplicate roles to merge.
- **Preview a role change**: load a role's membership criteria (or start a new role), change them with
  drop-downs (identity attributes, account attributes, entitlements; AND/OR groups as in ISC) and see
  who would gain or lose the role, before anyone saves it in ISC. Criteria are evaluated the way ISC
  does, ignoring case; identities who hold the role by request or assignment are listed separately.
  "Show JSON" gives the criteria in the format of the ISC role API.
- **Find candidate roles** (role mining): group active identities by an identity attribute (department,
  job title, location...) and list the entitlements at least 80% (adjustable) of each group already
  hold, marking those an existing role already gives. Groups with access no role gives yet are
  candidates for a birthright role.

**All tenants**: see several tenants in one place. It is for a single company as much as for a
partner: sandbox, QA and production side by side show at once when one of them is failing or has
drifted from the others. Open it from the sign-in page (**Open All tenants**) or with **All
tenants** in the header. Add each tenant (your own environments, or each customer's) with a read-only personal access token or API client from that tenant; IdentityScope tests it
before saving. **Check all tenants** checks one tenant after the other and shows one row per tenant
and one column per check, problems first. The page runs the **nine quick checks** that say whether a
tenant is running (provisioning errors, failed aggregations, sources not aggregated, Virtual
Appliances, failed workflow runs, sources in error, identities with processing errors, stuck access
requests, API credentials); they take about the same time on a tenant of any size. The checks that
read every identity or account (leavers with enabled accounts, uncorrelated accounts, joiner and
leaver gaps and the rest) stay on each tenant's own **Instant check**; **Checks** on this page adds
any of them back, for the screen and the scheduled summary alike. Click a number for the cause and how to
fix it, or **Open** to switch to that tenant with every page. A tenant that cannot be checked (for
example an expired token) shows why and does not stop the others. Schedule **All tenants** on the
Schedules page for one daily summary by email, Teams or Slack, sent only when something is new or worse
in any tenant. The list (`tenants.json`) holds names, addresses and client IDs; each tenant's secret
never reaches the screen. **A tenant you add is kept for this session only**: nothing about it (name,
address, client ID or secret) is written to this computer, and it is gone when you close IdentityScope.
Tick **Save this tenant and its secret on this computer** to keep it; it is then stored encrypted in
the owner-only secrets file, which scheduled runs need. **Forget all saved secrets** on the same page
removes everything that was saved. From a command prompt, `identityscope forget` lists what this
computer has saved about tenants (secrets, the tenant list, the remembered sign-in) and
`identityscope forget --yes` removes it; schedules and history are left alone.

**Share reports** (Reports page): export your own reports to one `.json` pack and import packs from
colleagues or other companies. You see each report before it is added; ready-made reports are never
replaced. A pack holds report definitions only, never data or credentials.

**Help and guidance**: the **? Help** button explains the page you are on (how to read it, what to
do next, which ISC permissions it needs) and has a **Getting started** checklist that ticks itself off
as you connect, run the instant check, set limits, add email or a webhook and schedule the daily
check. Each instant-check tile has **How to fix** steps for its problem. The home page and the tenant
overview show today's results at a glance. The identity page sums up access (accounts, roles, access
profiles, entitlements and how many were assigned directly, privileged items, sources), and the source
page shows what depends on the source: identity profiles that use it as authoritative source, identity
attribute mappings that read it, and access profiles built on it.

Connect in one of two ways:

- **Sign in with SailPoint** (recommended for people running reports by hand): the normal ISC sign-in
  page opens, with your SSO and MFA. The screen then works with *your* ISC access, so each person sees
  only what ISC already lets them see, and nobody creates a token. Missing permissions show up in
  **Health check**. The sign-in is kept in memory only and renews itself while the screen is open.
- **Personal access token**: needed for automatic (scheduled) runs, because sign-ins expire. Use a token
  of a dedicated read-only reporting identity.

### One-time setup for Sign in with SailPoint (ISC admin)

1. ISC: **Admin** → **Global** → **Security Settings** → **API Management** → **New**.
2. Grant types: **Authorization Code** and **Refresh Token**. Redirect URL: `http://localhost:4317/callback`.
3. Scopes: the 29 read scopes listed under [Permissions](#permissions). (`sp:scopes:all` also
   works and is simpler to set, but it lets the client ask for everything its user may do; the
   read scopes are the careful choice. Either way users are limited by their own user level.)
4. Give the **client ID** to report users. If ISC created the client with a secret, users enter it under
   "Client secret"; it is used only to sign in and is not saved.

The screen finds the sign-in page from the tenant's `/oauth/info`, uses PKCE (S256) and a single-use
`state` that expires after 10 minutes, and only accepts the answer at `localhost:4317/callback`. If
port 4317 is busy the screen starts on another port and sign-in is unavailable until 4317 is free. Reports you design are saved in `~/.identityscope/reports`. Close the window
that runs it to stop.

The **Schedules** page sends reports by email and/or Teams/Slack: pick a report, daily/weekly/monthly
and a time, recipients, and file types; set the mail server once (with a test email); **Run now** to try
it. **Turn on** creates a Windows Task Scheduler entry that runs the report while the computer is on,
even with the screen closed. Automatic runs need the tenant saved on the computer ("Remember my
tenant"); it and the mail password are kept in `~/.identityscope/secrets.json`, readable only by you.
Email recipients must be **active identities in ISC** whose email matches exactly; identities who have
left are refused, and shared mailboxes or distribution lists must be allowed one by one (an allowed
address can never belong to an identity who has left). The check runs when a schedule is saved and again
before every send. Mail is only sent over TLS, and every delivery is recorded in
`~/.identityscope/logs/deliveries.log`. Schedules are stored in `~/.identityscope/schedules.yaml`, the same format `identityscope schedule` reads,
so they can move to a server later.

## Ready-made reports

Report options that name sources, roles or access profiles are drop-downs on the screen (pick one or
several); on the command line give IDs, for example `--param sources=2c91...,2c92...`.

| Area | Report | Answers |
| --- | --- | --- |
| Identities | `identities-by-lifecycle-state` | How many identities are in each lifecycle state, per identity profile? |
| | `new-identities` | Who joined in the last N days, and do they have accounts yet? |
| | `person-access` | Everything one or more identities can access, and how it was granted |
| | `team-access` | The access of everyone who reports to a manager |
| | `team-last-logon` | For a manager's team: each account on the sources you pick, when it last signed in, and the identity's lifecycle state |
| | `most-access` | The 100 identities with the most access items |
| Lifecycle | `terminated-users-with-active-accounts` | Who has left but still has enabled accounts on non-authoritative sources? |
| | `entitlements-held-by-inactive-identities` | Which entitlements do identities who left still hold? |
| | `recent-leavers` | Who became a leaver in the last N days, and how much access is left? |
| | `logon-after-leaving` | Which accounts signed in within the last N days although their identity is inactive (left, terminated or on long leave)? |
| Hygiene | `uncorrelated-accounts` | Which accounts are not linked to any identity? (pick sources to read only those) |
| | `accounts-by-source` | Per source: accounts, correlated, uncorrelated, active, disabled, and uncorrelated accounts that are still active, with a bar chart. Click a number on the screen to list the accounts behind it. "Over time" shows the trend from earlier runs: each full run keeps its counts (numbers only) on this computer for 400 days. Totals come from ISC; active and disabled too where ISC gives them, otherwise the source's accounts are read |
| | `machine-accounts` | Service and machine accounts, linked or not |
| | `old-passwords` | Accounts of active identities with a password older than N days |
| | `last-logon-by-source` | Every account on the sources you pick with its last logon date (Active Directory `lastLogonTimestamp`), days since, and the identity's lifecycle state |
| | `disabled-accounts-of-active-people` | Disabled accounts of identities who are active |
| | `active-identities-without-manager` | Active identities whom manager approvals and reviews cannot reach |
| | `sources-needing-attention`, `all-sources` | Sources without an owner or in error; every source with ID, owner and status |
| Access model | `privileged-access` | Who holds privileged access, item by item? |
| | `role-members`, `access-profile-members` | Who holds the roles or access profiles you pick? |
| | `entitlement-holders` | Who holds an entitlement (name contains), directly or through a role? |
| | `entitlements-without-owner`, `roles-without-owner`, `access-profiles-without-owner` | What has nobody to route approvals and reviews to? |
| Application owners | `application-accounts`, `application-entitlements` | Everyone with an account / entitlement on the sources you pick |
| Certifications | `certification-decisions`, `campaign-progress`, `pending-reviews-by-reviewer` | Decisions, progress against deadlines, and open items per reviewer |
| Requests | `stuck-access-requests`, `recent-access-requests` | Requests still running after N days; everything requested in the last N days |
| Operations | `provisioning-errors` | Account changes that failed today (or in the last N days), one row per item, with the error text. Failures where the same change went through on a later try are left out unless you choose "everything" |
| | `workflow-failures` | Failed runs of enabled workflows, with the step that failed; runs followed by a completed run for the same identity are left out unless you choose "everything" |
| | `aggregation-failures`, `aggregation-history` | Failed aggregations today; aggregations per source and their outcome |
| | `provisioning-error-causes` | The same errors grouped by cause, with names and IDs removed |
| | `provisioning-failures`, `recent-activity` | Failed audit events and all audit events in the last N days |
| Identities (data quality) | `identities-missing-key-attributes`, `identities-with-processing-errors`, `duplicate-emails` | Missing email/manager/department/lifecycle, identities ISC could not process, shared emails |
| Access model (counts) | `role-membership-counts`, `access-profile-membership-counts` | How many identities hold each role or access profile |
| Configuration | `identity-attribute-mappings` | Where each identity attribute comes from, per identity profile |

The three last-logon reports read the account attribute `lastLogonTimestamp`. An Active Directory
source sends it only when the attribute is in the source's account schema; add it there and run an
account aggregation if the reports show "No date" for every account. Active Directory updates the
value only about every two weeks, so it means "around that date", not the exact moment. To use
another attribute (for example a sign-in date another source sends), copy the report and change the
attribute name.

`identityscope show <id>` prints any of them as YAML to copy and adapt.

## Try it without a tenant

Start the program and click **Try the demo tenant** on the sign-in screen, or run
`identityscope ui --demo`. The yellow bar has a **Take the 2-minute tour** button: seven steps, each
opening one page and saying what to press and what to look for.

![The tour of the demo tenant](docs/images/demo-tour.jpg) You get every screen on a made-up tenant of about 2,600 identities with
sources, roles, requests, certifications and non-employees, dated around today. No sign-in, no
internet, nothing to set up. A yellow bar says the data is made up for as long as you are in the
demo; **Disconnect** leaves it. The made-up tenant runs inside the program on this computer only
and is the same one the automated tests use.

## Quick start

```bash
npm install -g identityscope

export ISC_BASE_URL=https://acme.api.identitynow.com   # or just: acme
export ISC_CLIENT_ID=...       # personal access token of a read-only reporting identity
export ISC_CLIENT_SECRET=...

identityscope doctor           # checks sign-in, permissions and your tenant's data in one go
identityscope list
identityscope run terminated-users-with-active-accounts --format xlsx,csv --out ./reports
identityscope run application-accounts --param sourceName="Active Directory"
identityscope run uncorrelated-accounts --preview 200     # quick check on the first 200 records
identityscope run privileged-access --group-by access.source.name   # count per source instead of listing
```

The SailPoint CLI variables (`SAIL_BASE_URL`, `SAIL_CLIENT_ID`, `SAIL_CLIENT_SECRET`) work too.

## Writing a report

A report reads one dataset, can turn a list into rows (one row per account, per access item),
can look up other datasets, filters, and picks columns:

```yaml
id: contractors-with-admin-access
name: Contractors with privileged access
params:
  sourceName: { type: string, description: Only this source (leave empty for all) }
from:
  dataset: identities
  query: 'attributes.employeeType:contractor'   # narrows what ISC sends (optional)
expand:                                          # one row per privileged access item
  path: identity.access
  as: access
  where:
    all:
      - { field: access.privileged, op: isTrue }
      - { field: access.source.name, op: eq, value: "${sourceName}" }   # skipped when not given
joins:
  - dataset: sources
    as: source
    on: { field: access.source.id, equals: id }
columns:
  - { field: identity.displayName, label: Contractor }
  - { field: identity.manager.displayName, label: Manager }
  - { field: access.displayName, label: Access }
  - { field: source.owner.name, label: Source owner, default: None }
sort: [identity.displayName]
```

- **Datasets**: `identities`, `accounts`, `entitlements`, `sources`, `roles`, `accessProfiles`, `events`,
  `accountActivities`, `campaigns`, `certificationItems`, `accessRequests`. Run `identityscope fields`
  for every field and its alias.
- **Filters**: `eq`, `ne`, `in`, `notIn`, `contains`, `notContains`, `startsWith`, `endsWith`, `matches`,
  `exists`, `missing`, `isTrue`, `isFalse`, `gt`, `gte`, `lt`, `lte`, `olderThanDays`, `newerThanDays`,
  combined with `all`, `any` and `not`. Text comparisons ignore case unless `ignoreCase: false`.
  When a field holds a list, a filter matches if any element matches (`ne` and `notIn` need none to match).
- **Where filters apply**: `where` on the base records, `expand.where` on list elements, `filter` on final rows.
- **Parameters**: `${name}` takes a parameter's value (a whole `"${list}"` stays a list), `${name|q}`
  quotes it for API filters, `${name|list}` writes a list as `("a","b")` for an API filter's `in`, and
  `${name|or}` as `("a" OR "b")` for a search query. `${daysAgo:7}` is the date seven days before the
  run; `${daysAgo:days}` takes the number from the `days` parameter. A filter whose value is an unset
  optional parameter (or an empty list) is skipped. `pick: sources` (or `roles`, `accessProfiles`)
  shows a drop-down of the tenant's objects on the screen, with their IDs as values; `options: [...]`
  limits a parameter to fixed values.
- **Summaries**: `group: { by: [account.sourceName], countLabel: Accounts }` returns one row per value
  with a count, largest first; `minCount: 2` keeps only values that occur at least twice (duplicates) (or `--group-by <field>` on the command line for any report).
- **Columns**: `format` is `text`, `date`, `datetime`, `number`, `boolean`, `list`, `count` or `json`;
  `default` fills empty cells.

`identityscope validate my-report.yaml` checks a definition and lists every problem at once.

## Scheduling

```yaml
# schedules.yaml - secrets come from the environment ("env:NAME"), so the file can be committed
email:
  host: smtp.office365.com
  port: 587
  user: env:SMTP_USER
  password: env:SMTP_PASSWORD
  from: "IAM Reports <iam-reports@example.com>"
timezone: America/New_York
jobs:
  - name: leavers-weekly
    report: terminated-users-with-active-accounts
    schedule: "0 8 * * 1"          # Mondays 08:00
    formats: [xlsx]
    email: { to: [it-audit@example.com] }
    webhook: { url: env:TEAMS_WEBHOOK_URL, kind: teams }
  - name: salesforce-owner
    report: application-entitlements
    params: { sourceName: Salesforce }
    scope: { field: access.source.name, op: eq, value: Salesforce }   # the owner only ever gets Salesforce data
    schedule: "0 9 1 1,4,7,10 *"
    email: { to: [salesforce-owner@example.com] }
```

```bash
identityscope check schedules.yaml          # validate, list jobs
identityscope schedule schedules.yaml       # keep running (Docker, a VM, a service)
identityscope schedule schedules.yaml --once [--job leavers-weekly]   # for cron, Task Scheduler, CI
```

- Files are saved per job under `output.dir`; `output.keepDays` deletes the tool's own old files.
- Emails carry the data as attachments; the body only has counts unless you set `previewRows`.
  Teams, Slack and JSON webhooks only ever receive counts, never rows.
- `sendWhen` decides when to send: `always` (default), `rows` (only when there are rows), or `new`
  (only when there are rows that were not in the previous run). Emails and chat messages then say how
  many are new. `skipWhenEmpty: true` is the older spelling of `sendWhen: rows`.
- `report: "@instant-check"` runs the **instant check** instead of one report and sends a summary:
  one line per check that needs attention, with its top causes (no names). With `sendWhen: rows` it
  sends only when a check is amber or red; with `sendWhen: new` only when a check got worse or found
  something new since the previous run. This makes a quiet daily alert for Teams or email.
- A failing job does not stop the others; `--once` exits with code 1 if any job failed.
- Ready-made setups: [Docker Compose](docker-compose.yml), [GitHub Actions](examples/github-actions.yml),
  [full example](examples/schedules.yaml).

## Permissions

IdentityScope only reads, so it only needs **read** scopes. This section says exactly which ones.
They are taken from SailPoint's published API specification, one per call the tool can make.

### The short version

1. Create the token as a **personal access token** of an identity with the **Org admin** user level
   (ISC: your name > Preferences > Personal Access Tokens > New Token). A dedicated read-only
   reporting identity is best for scheduled runs.
2. Select the scopes in the box below. All of them end in `:read`.
3. Enter the tenant, client ID and client secret on the sign-in screen.

Use a personal access token, not an API client with the *Client Credentials* grant: many ISC read
endpoints accept user tokens only, so a client-credentials client can sign in but most screens
would be refused.

**All read scopes in one list** (29). Select these when you create the token:

```
sp:search:read
idn:sources:read
idn:accounts:read
idn:entitlement:read
idn:campaign:read
idn:access-request-status:read
idn:identity-profile:read
idn:identity-profile-lifecycle-state:read
idn:role-unchecked:read
idn:access-profile:read
idn:remote-client:read
sp:workflow:read
sp:workflow-execution:read
idn:transform:read
idn:source-schema:read
idn:provisioning-policy:read
idn:workgroup:read
idn:attr-sync-source-config:read
idn:mis-account:read
idn:rule-management-connector:read
idn:identity-profile-attribute:read
idn:sod-policy:read
idn:password-policy:read
sp:trigger-service-subscriptions:read
sp:forms:read
idn:segment:read
sp:all-personal-access-tokens:read
sp:oauth-client:read
sp:config:read
```

### What each group is for

You do not need all 29 to start. A missing scope never breaks the tool: the screen that needs it
says which permission is missing, and everything else keeps working.

| Scopes | Needed for |
| --- | --- |
| `sp:search:read`, `idn:sources:read` | **Signing in at all.** The connection test reads the source list, and most reports, checks and warnings search identities, events and account activity. |
| `idn:accounts:read`, `idn:entitlement:read`, `idn:campaign:read`, `idn:access-request-status:read`, `idn:identity-profile:read`, `idn:role-unchecked:read`, `idn:access-profile:read` | **Reports and the Instant check**: accounts, entitlements, certification campaigns and review items, access requests, identity profiles, roles and access profiles. |
| `idn:remote-client:read`, `sp:workflow:read`, `sp:workflow-execution:read`, `idn:transform:read` | **Tenant page, Logs, Developer toolkit**: Virtual Appliances, workflows and their runs, transforms. |
| `idn:source-schema:read` | **Developer > Connector review**: the account and group schema of the source you review. Without it the review still runs and says the schema could not be read. |
| `sp:all-personal-access-tokens:read`, `sp:oauth-client:read` | **API credentials** (Investigate > Non-human identities) and the **API credentials** check of the Instant check: every personal access token and API client, who owns it and when it expires. With `sp:my-personal-access-tokens:read` instead of the first, only the token owner's own tokens are shown. |
| `sp:config:read` | Comparing **cloud rules** between tenants. The comparison itself stays off until you switch it on, because it is the one feature that makes ISC create something (an export job). |
| `idn:identity-profile-lifecycle-state:read`, `idn:workgroup:read`, `idn:attr-sync-source-config:read`, `idn:mis-account:read` | **Warnings**: lifecycle settings and Coming up, governance groups and group approvals, attribute sync drift, service accounts. |
| `idn:provisioning-policy:read`, `idn:rule-management-connector:read`, `idn:identity-profile-attribute:read`, `idn:sod-policy:read`, `idn:password-policy:read`, `sp:trigger-service-subscriptions:read`, `sp:forms:read`, `idn:segment:read` | **Compare tenants, Change history, Drift check, Sensitive changes**, and the account create preview: the configuration kinds they compare. |

### Scopes outside the list

These four are left out of the list on purpose. Add one only in the case named.

| Scope | When |
| --- | --- |
| `sp:trigger-service-invocation-status:read` | Only for **Tenant > Event triggers** and the check "Event trigger deliveries": the delivery results of event trigger subscriptions. Without it the subscriptions are listed without counts. The scope name is taken from ISC's documentation and has not been tried on a real tenant yet. |
| `nerm:api:read-only` | Only if you use SailPoint Non-Employee Risk Management and want the **Non-employees** page. NERM accepts the same token, so no second secret is needed. |
| `idn:notification-templates:read` | ISC does not offer this scope when you create a personal access token, so it is not in the list. Only one thing depends on it: notification templates in **Compare tenants**. Without it that one comparison says "No permission" and every other comparison works. |
| `idn:source-connector:manage` | **Connector diagnostics** (test connection, peek). Off by default, and the only scope here that is not a read scope: ISC offers no read scope for these calls. Nothing is changed in ISC or the application. |

### Sign in with SailPoint

For the browser sign-in an ISC admin creates one API client for everyone (see
[One-time setup](#one-time-setup-for-sign-in-with-sailpoint-isc-admin)) with the grant types
**Authorization Code** and **Refresh Token** and the same scopes as above. Each user then gets the
overlap of those scopes and their own ISC user level, never more than they can see in ISC itself.

### User levels

Scopes say what the token may ask for; the identity's user level says what ISC will answer. **Org
admin** covers everything. Lower levels work for parts: Report admin and Cert admin can search and
read campaigns; Source admin can read sources and accounts; Role admin can read roles and access
profiles. Workflows, Virtual Appliances, transforms, access-request status and the configuration
comparison need Org admin.

For roles, `idn:role-unchecked:read` is the one to pick; `idn:role-checked:read` is for Role
sub-admins and is often not offered when you create a token.

### Per screen

| Dataset | Scope | ISC user levels that can read it |
| --- | --- | --- |
| identities, roles, accessProfiles, events, accountActivities | `sp:search:read` | Org admin, Cert admin, Report admin |
| accounts | `idn:accounts:read` | Org admin, Source admin |
| entitlements | `idn:entitlement:read` | Any |
| sources | `idn:sources:read` | Org admin, Source admin |
| campaigns, certificationItems | `idn:campaign:read` | Org admin, Cert admin, Report admin |
| accessRequests | `idn:access-request-status:read` | Org admin |
| identityProfiles | `idn:identity-profile:read` | Org admin |
| Logs > What ISC recorded | `sp:search:read`, `idn:sources:read`, `idn:remote-client:read` | Org admin |
| Logs > Connector log | none (reads a file on this computer) | none |
| Tenant page (clusters, workflows, transforms) | `idn:remote-client:read`, `sp:workflow:read`, `sp:workflow-execution:read`, `idn:transform:read` | Org admin |
| Build & test, Tenant > Transforms, Workflows and Credential map | Transform lab and impact: `idn:transform:read`, `idn:identity-profile:read`, `idn:sources:read`, `sp:search:read`; on identities and account preview also `idn:accounts:read`; workflow lab, replay and health: `sp:workflow:read`, `sp:workflow-execution:read`; drift check: the scopes of Change history; role preview: those of Role tools | Org admin |
| Certifications page | `idn:campaign:read` (a certification admin sees every reviewer) | Org admin, Certification admin |
| API credentials (Investigate > Non-human identities) | `sp:all-personal-access-tokens:read` or `sp:my-personal-access-tokens:read`, `sp:oauth-client:read` | Any (all tokens: Org admin) |
| Connector diagnostics (opt-in) | `idn:source-connector:manage` (only needed if you turn diagnostics on) | Org admin |
| License reclaim | `sp:search:read`, `idn:sources:read`, `idn:accounts:read` | Org admin, Source admin |
| Separation of duties, Find candidate roles | `sp:search:read` | Org admin, Report admin |
| Access requests insights | `idn:access-request-status:read` (an admin sees everyone's requests) | Org admin |
| Change history | the scopes of the Tenant page plus `sp:search:read` | Org admin |
| Evidence pack | the scopes of the parts you include | Org admin, Cert admin |
| Role tools (role details and criteria) | `idn:role-unchecked:read` or `idn:role-checked:read`, plus `sp:search:read` | Org admin, Role admin |

A custom user level with these read permissions is the cleanest choice. `certificationItems` only
returns certifications the token's identity may review, so run it with a certification admin's token.

## Security

- **Read-only**: every request is checked against a fixed allow-list of forty-four read endpoints (plus three opt-in connector diagnostics, see below) before it
  is sent; anything else is refused, including in the UI Development Kit adapter. Requests to NERM
  go through their own allow-list: `GET` only, on seven read endpoints.
- **No other servers involved**: data travels only between ISC and where you run the tool.
- **Secrets**: read from environment variables; the config loader warns when one is written in a file.
  Tokens and secrets are never logged or included in error messages.
- **Untrusted data**: values from source systems are escaped in HTML, kept as text in Excel, and prefixed
  in CSV when they would otherwise run as a spreadsheet formula.
- **Scope**: a job's `scope` is applied after the report's own filters and cannot be overridden by
  parameters, so an application owner only receives their application's data.

See [SECURITY.md](SECURITY.md).

## Limits

- ISC search returns at most 10,000 results per window; identityscope pages past that with `searchAfter`,
  so there is no row limit, but very large tenants take a few minutes per report.
- Rate limits (HTTP 429) are handled by waiting as long as ISC's `Retry-After` says, up to ten minutes.
  A longer wait ends the read with a message that says how long ISC asked for. After the first limit,
  requests are spaced out to stay under ISC's default of 100 per sign-in client in 10 seconds.
- SailPoint sets limits per tenant and can switch a feature off for a tenant. When ISC refuses a read,
  the message says which of these it was, as far as ISC tells, and the health check lists the calls ISC
  limited or marked as deprecated since the program started.
- List APIs are read 250 records per call. Where ISC reports a total (accounts, access requests),
  progress shows "N of total". Paging stops at the total, and stops with an error if ISC ever sends
  the same page twice, so a run can never loop forever. Press Ctrl+C to stop a run.
- When ISC rejects a list page at the usual size, the page is asked for again 50 at a time and the rest
  of that list is read at that size, with a warning. This covers SailPoint lowering a page size.
- Filters can be given as a list; parts that use an optional parameter without a value are left out.
- Data is as current as ISC's search index, which can trail changes by a few minutes.

### What can change under a working setup

A report can change without any change to IdentityScope. These are the usual causes and where each
one shows.

- **The sign-in.** Use a token made for IdentityScope alone, not one shared with scripts or other
  tools. ISC counts requests per sign-in client, so a shared token is limited sooner. A token also
  stops working when its owner leaves or loses the user level. The health check shows the days left
  on the token and the owner's user level.
- **The user level.** Below Org admin, ISC returns part of some lists and gives no error. The health
  check compares how many roles and access profiles the list returns with what search counts, and
  warns when they are apart. Segments can have the same effect.
- **The search index.** Search can trail a change by a few minutes, and by longer after a large
  aggregation. Run a report again later before acting on a difference.
- **Limits and features.** SailPoint sets limits per tenant and can switch a feature off for one
  tenant. The health check names every refused read and the reason ISC gave.
- **The network.** A company proxy, a firewall rule or an expired certificate stops every read, and
  the error then names the network and not ISC.

### Behind a proxy

IdentityScope uses the proxy support that comes with Node.js. Set these before starting it:

```
set NODE_USE_ENV_PROXY=1
set HTTPS_PROXY=http://proxy.example.com:8080
```

This needs Node.js 22.21 or later; the Windows downloads carry a newer one. When the proxy inspects
traffic and replaces certificates, also set `NODE_EXTRA_CA_CERTS` to the file with your company's
root certificate. Do not switch certificate checking off. A proxy that asks for a Windows sign-in
(NTLM or Kerberos) is not supported. When `HTTPS_PROXY` is set but `NODE_USE_ENV_PROXY` is not, the
health check says that the proxy is not being used.

### Large tenants

- **Reading** is always in pages and only the fields a report needs are asked for, so the size of
  the tenant sets how long a run takes, not whether it works. How large one record is differs a
  lot between tenants (an identity with hundreds of access items, an account activity with
  hundreds of attribute changes), so every search starts with a small page of 100 and the size of
  what arrives decides the next pages: they grow to 1,000 while records are small and shrink when
  a page arrives larger than 8 MB.
- **Counting** uses ISC's own totals where ISC documents them (for example uncorrelated accounts
  per source), instead of reading every record.
- **Results are held in memory** until you download them. That is the real limit: a report with a
  few hundred thousand rows is fine on a normal laptop; several million rows may not be. When
  memory is nearly full, the run is stopped with a message and the program stays open.
- **Keep runs small:** pick sources or add a search query where a screen offers it, and choose a
  shorter period. Screens that need one call per item (entitlement owners, approver chain) stop at
  a stated number and say so.
- **The screen shows the first rows** (500 for reports, 5,000 for the other screens); the downloads
  always contain everything.
- **All tenants** checks one tenant at a time and saves each result when that tenant is done.
- For very large exports, schedule the report at night; it runs without the browser.
- **Reports ask for what they need.** A report's own conditions are sent to ISC where its search
  can express them, so "Active identities without a manager" asks for active identities without a
  manager instead of reading every identity. Every row is still checked on this computer, what is
  sent is never stricter than the report's condition, and if ISC does not accept the shorter
  request the report falls back to reading everything and says so. Reports that count or compare
  across everyone (identities by lifecycle state, the joiner and leaver comparisons) still read
  everyone.
- **Answers ISC refuses as too large (HTTP 413).** Reports ask only for the fields they use, and
  any search page ISC still refuses is asked for again at half the size, down to one record.
- **Lists longer than 10,000.** ISC refuses to page a list past 10,000 items. Accounts,
  entitlements, access requests, roles and access profiles are therefore read in creation-date
  slices, each item once. Any other list that reaches the limit, or any item that could not be
  read, is said in a note on the result. Nothing is cut off silently.
- **Work in passes.** The heaviest comparisons (joiner and leaver gaps in the health check, missed
  leavers, mover leftovers) read ISC identity by identity, twice where needed, and keep nobody in
  memory. They take longer and need little memory, whatever the tenant size.

#### How much memory it needs

Memory here means the computer's RAM (Task Manager > Performance > Memory), not free disk space.

A computer with **8 GB** is the minimum we suggest, and **16 GB** for tenants with more than about
100,000 identities. These are suggestions, not measured limits: the figures below come from a
made-up tenant, and the records of a real tenant can be much larger.

In that test most screens needed a few hundred megabytes even at a million identities (see below).
Node.js by default gives a program only 2 to 4 GB however much the computer has; from 0.28.6
IdentityScope raises that ceiling at start to 70% of the computer's memory, leaving at least
1.5 GB free for everything else. To set it yourself, start it with the environment variable
`IDENTITYSCOPE_MEMORY_MB` (for example `set IDENTITYSCOPE_MEMORY_MB=6000` on Windows before
`IdentityScope.exe`).

If a run still needs more than there is, it is stopped with a message that says how much memory
was in use and what was running at that moment; the program stays open and nothing is changed in
ISC. Please report that message: it names the place to fix.

#### Stress test

`npm run stress -- --people 1000000 --memory 2048` runs the heavy features against a made-up
tenant generated on the fly (no ISC involved), each in its own process with the given memory limit,
and prints time and peak memory. It behaves like ISC where it matters: pages of 250, search windows,
totals, creation-date filters, and a refusal to page past 10,000. `--access 600` gives every
identity 600 access items instead of 40.

Result for 0.27.0 with **1,000,000 identities, 4,000,000 accounts and 40,000,000 access assignments**,
2 GB memory limit (about what the program gets on a laptop with 8 GB of memory; more on bigger
machines): all 32 features finished. Peak memory, a selection:

| Feature | Peak memory |
| --- | --- |
| ccg.log reader, 5,000,000 lines | 31 MB |
| Privileged access gained | 54 MB |
| Instant check, all 17 checks | 141 MB |
| Mover leftovers | 167 MB |
| Joiners and leavers coming up | 166 MB |
| Missed leavers (550,000 findings) | 416 MB |
| Attribute sync drift | 655 MB |
| Report: managers and direct reports (950,000 rows) | 754 MB |
| Missed joiners with evidence | 1,761 MB |

What this does and does not show: it shows the program's own memory and logic at that size. It does
**not** show speed against a real tenant, where every page is a network call and ISC's rate limits
apply (a million identities is 4,000 calls per pass), and a made-up tenant cannot contain every odd
record a real one does. *Missed joiners* is the one screen that still keeps everyone in memory (the evidence check needs
them): in the program itself the memory guard steps in at about four fifths of the limit, so at a
million identities on a 2 GB limit that screen would be stopped with the message. At 500,000 it
needed 1.4 GB in the test, which is within the limit.
If a run does need more memory than there is, it stops with a message and the program stays open.

## Using the engine in your own code

```ts
import { HttpTransport, findBuiltin, runReport, toXlsx } from 'identityscope';

const transport = new HttpTransport({ baseUrl: 'acme', clientId, clientSecret });
const result = await runReport(findBuiltin('uncorrelated-accounts')!, { transport });
const workbook: Uint8Array = toXlsx(result);
```

The core has no Node dependencies, so it runs in browsers too; implement the `Transport` interface to
use another HTTP client.

## Development

```bash
npm ci
npm test      # 107 tests against a simulated tenant, including real XLSX parsing
```

Not affiliated with or supported by SailPoint Technologies. MIT licensed.
