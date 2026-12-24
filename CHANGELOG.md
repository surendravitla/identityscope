# Changelog

IdentityScope is read-only: no version can create, change or delete anything in ISC.

## 0.31.1

A release of corrections. Two matter most: opening another tenant from All tenants could leave the
tenant before on screen, and Non-human identities listed some accounts twice and counted them
differently on the card and in the list. Nothing new is read from ISC and there is no new kind of
call.

Run on two real tenants, one with machine account discovery and one without: everything under
"Non-human identities" and "Opening another tenant" below. Run on the demo tenant only: the two
small changes at the end.

### Opening another tenant

- **Every page starts empty on the tenant just opened.** The newer pages (Investigate, Access
  Model, Developer and others) kept the results and the chosen sources of the tenant before, so a
  page could show the last tenant's data under the new tenant's name. This also holds after
  Disconnect and a new connection.
- **The report that was open is closed**, so Reports opens on the list.
- **A read still running for the tenant before is dropped** instead of landing on the new one.
- Filters and chosen tabs go back to their defaults on a switch. Words and limits saved for a page
  are kept per tenant and load again.
- A test now fails when a page keeps data that this clearing does not know about.

### Non-human identities

- **An account found two ways is one row.** An account that ISC suggests and that also has one of
  the words in its name was listed twice. It is now one row with both labels, on the page and in
  the download. It still shows on both the "Suggested by ISC" and "Named like one" tabs.
- **Suggested accounts get a last sign-in.** Only accounts found by name were given the date, so a
  suggested account always showed a dash and was never marked unused. Every found account is now
  dated from the same attribute.
- **The "need attention" number matches the list.** The card counted classified accounts, API
  clients and tokens only, while the list also showed found accounts. Both now use one rule: a
  found account needs attention when it is enabled and unused or never signed in.
- **Nothing is flagged without a sign-in date.** On a source that sends no sign-in date, last used
  reads "not known" and the account is not marked. Before, every enabled suggested account was
  marked.
- **ISC's reasons for a suggestion are read.** ISC names each reason in a field called "feature",
  which the page did not read, so every suggestion said "ISC gives no reason". A reason ISC's own
  list does not explain is shown by its name.
- **"Holds entitlements" is its own column.** It was the words "has access" at the end of "What
  stands out", which read as part of the reason. The download has the same column.
- **The list opens on "Everything".** "Needs attention" is one click away, as before.
- **An empty "Needs attention" list no longer says no account was found.** When accounts were
  found but none is marked, the page says how many, says why when a source sends no sign-in date,
  and offers to show them all.
- The first card gives the number of found accounts once, with how many were suggested, named or
  both under it.

### Smaller changes

- **Workflows** (Tenant): the count of workflows with an HTTP Request step also says how many
  of them are enabled.
- **Demo tenant:** "What is in every role" lists the same two roles as the other role pages. It
  showed one role with nothing in it.

## 0.31.0

One new page and a set of changes that keep the tool clear when SailPoint changes ISC under it.
SailPoint now changes limits and switches features off per tenant, sometimes before it says so, and
IdentityScope now says what happened instead of failing with a bare status code. All of it is
read-only and there is no new kind of call: the health check makes a few more one-item reads, and
the new page reads through the search.

Run on a real tenant: the new page, the wider health check and the HTTP steps on Workflows. Covered
by tests only: the waits and messages after a refusal, the smaller-page retry and proxy use, because
they need ISC to refuse a request.

- New: Access Model > What is in every role > Who has an entitlement. Pick a source, type three
  letters and choose an entitlement. The page shows the roles that contain it, directly or through
  an access profile, and every identity that holds it with the role it comes through, with filters
  for two or more roles, assigned directly, and no role found. ISC does not record which role
  delivered an entitlement, so the page names a role only when the identity holds it and it contains
  the entitlement. It also lists the access profiles that contain it, with the roles each one is
  in, even when no role contains them. Holders who are not active show their lifecycle state.
  Uses the search only.
- Fixed: "What depends on this" for an access profile did not find the roles that contain it,
  because ISC rejects the search it used. It now uses a search ISC accepts.
- When ISC refuses a read, the message says why as far as ISC tells: limited, switched off for the
  tenant, no permission, moved or removed, request no longer accepted, or a problem at ISC. ISC's
  own message is kept.
- A rate limit is waited out for the whole time ISC asks for, two minutes at a time so that progress
  shows and Stop works. When ISC asks for more than ten minutes the read ends at once and says how
  long. Before, a long wait was cut to two minutes and the read was tried again too early.
- Once ISC has limited a request, later requests are spaced out to stay under its published default
  of 100 per sign-in client in 10 seconds. A tenant that never limits anything is read at full speed.
  Nothing about limits is saved; it starts again with the program.
- The health check also reads roles, access profiles, identity profiles, workflows, transforms and
  connector rules, names the reason for each refused read, and lists the calls ISC limited or marked
  as deprecated since the program started, with the end date when ISC gives one.
- A list call that answers with something that is not a list now gives a warning. Before, the
  result was silently empty.
- The health check shows the user level of the token's owner and compares how many roles and access
  profiles the list returns with what search counts. Below org admin, or when the two are apart, it
  warns that reports can be incomplete. ISC gives no error in that case. This uses calls the program
  already makes (search, the two lists with a count, and the token list); no personal data is shown.
- When ISC rejects a list page at the usual size, the page is read again 50 at a time, with a
  warning. A request ISC rejects for another reason still fails with ISC's message.
- A company proxy can be used through Node's own settings (`NODE_USE_ENV_PROXY=1` and `HTTPS_PROXY`).
  The health check warns when a proxy is set but not used. See "Behind a proxy" in the README.
- Tenant > Workflows shows which workflows have an HTTP Request step and where those steps call,
  with a box to show only those. SailPoint paused creating and editing these steps in December 2026.

## 0.30.0

Five new pages, a 50th report, a signed way to run on Windows, a tour of the demo tenant, and
twelve improvements from the first weeks of use on real tenants. Still read-only. The new pages add
three read calls to the allow-list, and the Event triggers tab needs one more read scope (see the
README). The five new pages and the new report have run on the demo tenant and in the tests, not
yet against a real tenant.

- **Last sign-in for service accounts found by name.** On a tenant without Machine Identity
  Security the date is read from an attribute of the account (per source; the one most accounts
  have a date in is proposed and can be changed). Enabled accounts with no sign-in for 90 days,
  or none at all, are marked.
- **Click a number in "Number of accounts per source"** to open the accounts behind it on their
  own page, with a filter, downloads and a bar back to the report.
- **Accounts per source over time.** Each full run of that report, by hand or scheduled, keeps
  its counts on this computer (numbers only, 400 days). "Over time" draws one source's line and
  lists the change since the run before and over the period.
- **Every table can be downloaded.** Cards that showed a table without a download (identity and
  source lookup, owners, Virtual Appliances, lab results and others) now have Excel, CSV and HTML
  buttons for what is on screen. The download of a check on the Instant check holds every row,
  not the first 200.
- **The daily Provisioning errors report knows about retries.** It lists one row per item and
  leaves out what went through on a later try, unless you choose "everything". A new report,
  Failed workflow runs (daily), does the same for workflows (49 reports now). The Workflow health
  page says how many of the last 7 days' failed runs succeeded on a later run.
- **Error notes in plain words.** A note no longer shows the method, path and status of a failed
  call; it says what is missing ("this tenant does not have it", "no permission").
- **Yellow only for what needs attention.** Plain information is a quiet grey line; yellow is
  left for results that are incomplete or could not be read.
- **One source picker**: the search-and-tick box of the report parameters replaces the
  "Ctrl+click" list on every page.
- **One date format on screen**: a moment in time shows as 2026-12-04 14:52 on your computer's
  clock, with the exact UTC value on hover. Files keep UTC.
- **Non-human identities remembers** your words, the match setting, the unused limit and the
  sign-in attributes, per tenant, on this computer.

- **"Number of accounts per source" can be run for chosen sources.** Left empty it counts every
  source, as before. A run for chosen sources adds a point to the trend of those sources; the total of all
  sources uses runs of all sources only.
- **Adding a tenant no longer needs a customer name.** Left empty, the tenant's own name from its
  address is used.

- **Uncorrelated account diagnosis** (Warnings > Accounts), asked for by a user. For one source:
  each uncorrelated account, the value ISC tried to match on, and the reason it found nobody
  (nothing to match on, no identity has the value, close but not equal, more than one identity,
  matches now). It reads the source's correlation settings, which were already on the allow-list,
  so there is no new call. It cannot run a correlation rule written in code. Not yet run against a
  real tenant.
- **More options on 17 reports,** so a large tenant does not have to be read whole. Roles on the
  member count per role; access profiles and sources on the count per access profile; sources on
  access profiles without an owner, on the access profiles of "nobody holds", on failed
  aggregations, aggregation runs and provisioning errors; "requested for" and "access requested" on
  the three access request reports; campaign and reviewer on open certification items; lifecycle
  states on four identity reports; a manager on the two direct-report reports. Every option is
  empty by default, which means all, so the reports behave as before until something is picked.
  Where ISC's search can take the choice (roles, access profiles, sources of access, lifecycle
  state, manager) less is read; the others are filtered after reading. A pick list can now keep
  names in place of IDs (`pickValue: name`), for data that only carries the name.
- **Twelve pages can be narrowed,** so they need not read a large tenant whole. Roles on "What is in
  every role"; sources on Access outside roles, Entitlement owners, Several accounts, Access
  catalog, Approver chain, Provisioning speed, Leaver removal times, Provisioning loops and
  Password failures; part of a group name on the two governance group pages. Empty means all, as
  before. Sources narrow what is read from ISC on Access outside roles, Several accounts,
  Entitlement owners and Approver chain; on the four provisioning pages and the catalog the choice
  is applied after reading, because that data only carries the source's name. With sources chosen,
  the catalog and the approver chain leave roles out: a role belongs to no source.
- **Member counts are links.** In the two member count reports a click on a count opens the
  identities behind it, with a download.
- **Clearer downloads behind numbers.** The accounts-per-source report now says that every number
  opens a list with its own download, and those lists label their download with the number of rows.
- **Reports page: Hide list / Show list.** The list of reports can be hidden so an open report uses
  the full width. The choice is kept in the browser.
- **Role change preview.** The current criteria now show their values on tenants where ISC returns
  the value under a name other than `stringValue`; a condition without a value says "(no value)",
  and "As ISC returned it" shows the criteria unchanged. The builder joins conditions with AND and
  OR, shown between the conditions, in place of "all" and "any".
- **Report 50: Roles and access profiles nobody holds.** Roles and access profiles that no identity
  holds, with owner, state, how they are assigned and what is in them; pick sources to add the
  entitlements nobody holds. One search per item, no new call or scope. A report option can now
  say what an empty pick list means (`placeholder`).
- **A tour of the demo tenant.** "Take the 2-minute tour" in the yellow demo bar walks through
  seven pages and says what to press on each.
- **Report a problem or suggest an idea** from the Help panel. It opens a new issue on GitHub in the
  browser with only the version filled in; nothing about the tenant is sent.
- **The README starts with what the tool is, three pictures and how to get it.**
- **Access Model > What is in every access profile.** One row per access profile and entitlement,
  a second view of the entitlements that sit in more than one access profile, and flags for empty
  access profiles and ones nobody holds. No new call to ISC.
- **Warnings > Manual tasks.** Open manual tasks with who each is for, who holds it and for how
  long; tasks for a leaver or held by someone who left come out in red. ISC lists tasks one holder
  at a time, so the page asks for source owners, governance group members and the identities you
  add, and says at the top what it cannot see. Needs an org admin. One new read:
  `GET /work-items/v1`. Not yet run against a real tenant.
- **Tenant > Governance groups.** Every group with its owner, members and everything that depends
  on it: what ISC lists as connected to the group (access profiles, roles, sources, SoD policies)
  and the workflows whose steps name it. Groups that are still used but have nobody active in them
  come first. Not searched: certification campaigns and forms. One new read:
  `GET /workgroups/v1/{id}/connections`.
- **Tenant > Event triggers.** Every event trigger subscription with the deliveries that worked and
  that went wrong in the one to two days ISC keeps them, the errors ISC recorded, and the number
  per day kept on this computer so that older failures and a subscription that has gone quiet
  still show. Counts and error texts only, never the content of an event. A new opt-in check,
  "Event trigger deliveries", keeps the counts with the daily check. One new read:
  `GET /trigger-invocations/v1/status`. Neither tab has run against a real tenant yet.
- **A signed way to run it on Windows.** A new download, the signed edition, holds `node.exe`
  exactly as published on nodejs.org (signed by the OpenJS Foundation) and IdentityScope as a
  script beside it, for computers that refuse the unsigned `IdentityScope.exe` and give no "Run
  anyway" button. Nothing is installed. The README lists the three ways to run the tool without
  that button, `docs/FOR-SECURITY-TEAMS.md` is one page for the team that decides on an exception,
  and `CODE_SIGNING_POLICY.md` says where signing of the exe itself stands.
- **The signed edition is now the first Windows download in the README.** It was tried on a company
  computer that refuses the unsigned exe and gives no "Run anyway" button, and it started there.
- **Releases are built by an automated workflow** from a version tag, into a draft release.

Non-human identities on tenants without Machine Identity Security:

- **Only the chosen sources are read.** On a tenant without ISC's machine account list, the page
  read the accounts of every source to find the ones ISC flags as machine accounts, even when one
  source was chosen. It now reads the chosen sources only, and nothing when none is chosen. The
  accounts ISC flags on those sources join the list as classified.
- **How a word has to sit in a name is a choice**: a separate part of the name (svc_backup, and
  now also svcBackup), also at the start or end (svcbackup, backupsvc; the default), or anywhere.
  The looser two apply to words of three letters or more.
- **The table per source shows how many accounts were read**, and an empty "Named like one" list
  says how many were read and what to change.
- **Notes are plain lines, not yellow boxes**, and say what the tenant has in plain words; the
  raw error text is gone and a tenant without machine account discovery gets no note about it.

## 0.29.0

A new layout, a set of new pages and a Developer toolkit. Still read-only. One read scope is new
(`idn:source-schema:read`, 29 in all); without it everything else works as before.

- **Eight sections across the top** instead of twelve tabs: Health, Investigate, Reports, Audit,
  Access Model, Go-Live Readiness, Developer, Tenant. The pages of a section are listed in a colour
  panel on the left. Each page lives in one section. Audit is four pages instead of one with
  fourteen tabs (Certifications, Who has what, Speed and history, Evidence pack). Access Model holds
  everything about roles; Go-Live Readiness holds the checklist, compare and sign off, campaign
  preview and deprecated APIs. A new Home page with counts from the last instant check.
- **Developer toolkit**, a new section for people who build connectors, transforms, workflows and
  rules. The transform lab, account create preview and workflow lab moved here as **Test lab**. New:
  **Builders** (transform recipes and all transform types, account create policy, workflow
  skeletons from your tenant's own triggers and actions, starter code for 19 rule types and a rule
  check), **Web Services helper** (root path and response mapping from a sample JSON or XML
  response, paging steps, curl command to settings, why an aggregation reads 0 accounts),
  **Connector review** (what is set up and what is missing on one source), **Explain this**
  (transform or workflow JSON in plain words) and **Testers** (regular expression, date pattern,
  search query). Builders produce text to copy; nothing is created in ISC. Two read endpoints are
  new on the allow-list: source schemas and the workflow library.
- **A new look you can change.** The accent colour fills the top bar, the panel on the left and a
  dotted band on Home; cards are lightly tinted, and the counts on Home are solid red, amber, green
  and accent tiles. The Appearance button in the top bar switches between light and dark (or
  follows the computer), offers six single colours (electric blue is the default), six colourful
  gradient themes (Sunset, Ocean, Aurora, Berry, Forest, Midnight) and two text sizes. Text is larger than before throughout. The choice is remembered in the browser on that
  computer. Red, amber and green always mean problem, look and fine.
- **Access map** (Investigate): draws what one identity can reach and through what path, who can
  reach one entitlement, or what gives access on one source. Privileged access is red, large sets
  fold into one box, and the picture can be downloaded.
- **Non-human identities** (Investigate): service and machine accounts, API clients and personal
  access tokens in one list. Service accounts (from Warnings) and API credentials (from Tenant)
  moved here as its detail tabs. For sources you choose it also lists accounts named like a
  service account (editable word list) and accounts ISC's machine account discovery suggests,
  each as its own group, and compares ISC's machine account list with the machine flag on
  accounts per source. Two reads are new on the allow-list for the suggestions.
- **Failures that went through later are counted apart.** The Provisioning errors check now
  works per item: a later change for the same identity, source, operation and item (one
  attribute change, or the account) that succeeded marks the failure "Succeeded later". Items of
  a request that did not go through while others did are "Part succeeded". The check counts and
  alerts only on what has not succeeded; the rest is one click away. Failed workflow runs get
  the same: a later completed run of the same workflow for the same identity (or the same input)
  takes the failure out of the count. ISC does not mark retries, so the match is IdentityScope's
  own. Row keys of the provisioning check changed, so exceptions accepted on it need accepting
  again.
- **Accounts per source** now also gives correlated, active, disabled, uncorrelated and active,
  and uncorrelated and disabled, with a stacked bar per source. Active and disabled use ISC's
  totals where ISC gives them (checked: disabled and not disabled must add up to the total);
  otherwise the accounts of that source are read, up to 500,000. A column says how each source
  was counted.
- **Workflow lab: a real run, step by step.** Every step of one real run with its input, output,
  time and error, beside the lab's walk through the same trigger input. A note says plainly
  that the lab starts nothing in ISC.
- **Transform lab: fill in from a real identity** and see the value ISC holds now beside the
  result.
- **`identityscope forget`** lists what the computer has saved about tenants; `--yes` removes
  it.
- **Every check's rows can be downloaded** (Excel, CSV, HTML) from its card on the Instant check.
  For Provisioning errors and Failed workflow runs the file also holds the failures that
  succeeded later, with a Result column. "New since the previous check" is now one short line
  with the list behind "Show which".
- **Service accounts in detail** shows how each account was found, and lists the accounts ISC has
  not classified under the classified ones. **Simulated workflow steps** are drawn as the same
  cards as a real run.
- **The sign-in screen remembers nothing unless you tick a box.** "Sign in with SailPoint" kept
  the tenant address and OAuth client ID for next time without asking. It now keeps them only when
  "Remember this tenant and client ID on this computer" is ticked, and "Forget them" (or Forget
  all saved secrets) removes them. Signing in once without the tick clears what an earlier
  version kept.
- The stress test takes a number of entitlements. With one and two million made-up entitlements
  the pages that read every entitlement finished within the 2 GB limit.
- **A way back.** When a link takes you to another page (an item on Home, a line of the go-live
  checklist, a sampled identity, a role, a search result), a bar at the top leads back to where
  you were, with your results still there.
- **Nothing is saved unless you choose it.** A tenant added under All tenants is kept for the
  session only; nothing about it is written to this computer. A tick box saves it (encrypted) for
  next time and for scheduled runs. **Forget all saved secrets** removes everything saved.
  Tenants saved by an earlier version stay saved until you remove them.
- Each failed item of the go-live checklist, and each item under "Needs attention" on Home, opens
  the exact tab, check or report that lists what failed.
- **Moved, so each thing has one place**: Admin activity, Sensitive changes and Change history are
  now *Health > What changed*. Stuck requests, Request trail and Approver chain are now
  *Investigate > Request*. Compare tenants is now *Changes > Compare and sign off*.
- **Health score** from the last instant check on the Instant check page, with what lowers it.
  IdentityScope's own calculation.
- **Investigate**: incident pack and leaver proof for one identity; for a role or access profile,
  why an identity is in it or not and what depends on it.
- **Audit**: sample workbench with a repeatable random sample; campaign preview.
- **Changes**: sign-off sheet for a tenant comparison; go-live checklist; deprecated API check of
  workflows and of a folder of scripts on this computer.
- **Reports**: owner statements (one page per owner, to download).
- **Tenant**: architecture document for joiners, movers and leavers, as PDF and Word, short for
  leadership or full for the team, written without any added library. It has a gaps and risks
  chapter, a chapter for every identity profile with its own flow charts and the identities in
  each lifecycle state, a page for every source (connector, how accounts are matched, counts), a
  flow chart for every workflow with its branches, every transform explained in words, the number
  of identities in each role given by rule, and a notes box per chapter for the business reason
  (kept on this computer, printed at the end of the chapter). One active identity per identity
  profile is read as the worked example, so its name and attribute values are in the full document.
  This adds one read to the allow-list: how a source matches accounts to identities.
- **Last logon reports**: three more columns (account locked, password last changed, account
  expires), and the lifecycle state box now takes a typed value as well as a pick from the list.
- IdentityScope notes when ISC answers one of its own calls with `X-Deprecated: true`, and a test
  fails when SailPoint's specification deprecates an API it reads. One is marked today (the list
  of form definitions, used by the tenant comparison); it still works.
- Fixed: reading all roles or access profiles could fail with "Invalid sort properties: id" on a
  real tenant (seen in the architecture document; the request trail and model insights used the
  same call). They are now sorted by creation date, and the test tenant refuses the sort ISC refuses.
- Not tested on a real tenant yet: every new page was run on the made-up demo tenant only. The
  Word file was opened in LibreOffice, not in Microsoft Word.

## 0.28.12

- **Lifecycle states to choose from in the three last-logon reports.** A drop-down lists the
  lifecycle states of the tenant's identity profiles (for example disabled, inactive, terminated),
  several can be picked.
  - *Accounts that signed in although the identity is inactive*: pick states to look at exactly
    those; without a choice it keeps to every identity ISC itself holds as inactive.
  - *Last logon of accounts on a source* and *Last logon of a manager's team*: pick states, and
    optionally "signed in within the last N days".
- Report definitions: `pick: lifecycleStates` for an option, and `unless: <option>` on a condition
  that should apply only while that option is empty.

## 0.28.11

- **All tenants is at the top right of every page** as soon as a tenant is connected. Before, the
  button only appeared after a first tenant had been added to the overview, so on a new computer
  the page could only be reached from Home or the sign-in screen.

## 0.28.10

Three reports on when accounts last signed in, for the question "this identity is on leave or has
left, so who used the account?". 48 ready-made reports now.

- **Last logon of accounts on a source** (Hygiene): every account on the sources you pick, the date
  it last signed in, days since, and the identity's lifecycle state.
- **Accounts that signed in although the identity is inactive** (Lifecycle): accounts that signed in
  within the last N days while ISC holds the identity as inactive.
- **Last logon of a manager's team** (Identities): the same for everyone who reports to one manager.
  For a team of up to 60, ISC is asked for those identities' accounts only.
- The date is the account attribute `lastLogonTimestamp`. Active Directory sends it as a count of
  100-nanosecond steps since 1601 (for example `131528007221057511`); date columns and date
  conditions now read that form, and zero or the largest value as "never".
- New column format **Days since that date** in the report builder.
- What to know: an Active Directory source sends the attribute only when it is in the source's
  account schema, and Active Directory updates it about every two weeks. The conversion was checked
  against one real value; the reports themselves have run on made-up data only.

## 0.28.9

After the first complete instant check on a tenant with about 130,000 identities (it ran to the
end; the memory stop of 0.28.5 did not come back).

- **Home page.** After connecting, IdentityScope opens on a Home page: a map of what it does by
  the question you arrive with (every day, find an answer, before you change something, audits,
  your setup). Every card opens a page that already existed. The IS logo at the top left brings
  you back to it.
- **Instant check: tiles fill in as each check finishes.** Before, every tile stayed empty until
  the last check was done, which on a large tenant can be long after the others.
- **The progress line names the checks that are still running**, and the check that reads every
  identity says how far it is ("pass 1 of 2: 52,000"). Before, it named the check that had just
  finished, which read as if that one were still running.
- **Fewer calls to ISC.**
  - *Waiting on identities who left* reads only running access requests (ISC's documented
    `request-state=EXECUTING`), not every request ever made.
  - Identities with accounts or access were read 250 at a time. Since 0.28.6 the size of the answer
    limits a page, so those pages now also grow to 1,000 while the records are small.

## 0.28.8

- **The scope list is now the list to select from: 28 read scopes, each one offered by ISC when
  you create a personal access token.**
  - Added `sp:config:read` (comparing cloud rules), next to the two API credential scopes of
    0.28.7.
  - Removed `idn:notification-templates:read`: ISC does not offer it for a personal access token.
    Only the notification templates in Compare tenants depend on it; that one comparison says the
    permission is missing and everything else works.
  - Outside the list, each with its reason: `nerm:api:read-only` (only with Non-Employee Risk
    Management), `idn:notification-templates:read`, and `idn:source-connector:manage` (opt-in
    connector diagnostics, not a read scope).

## 0.28.7

- **28 read scopes instead of 26.** `sp:all-personal-access-tokens:read` and `sp:oauth-client:read`
  were listed as optional, so a token made from the list of 26 could not read API credentials:
  the **API credentials** tab of the Tenant page and the check of the same name in the Instant
  check answered "no permission". Both are read scopes and are now in the list in the README and
  on the sign-in screen.

## 0.28.6

Fixes from the first runs on other computers and tenants.

- **Saving failed on a computer that had never run IdentityScope** ("ENOENT ... settings.json"
  when saving the instant check limits). The settings folder is now created at start, and every
  kind of setting is saved through it. A test starts from a folder that does not exist.
- **"Stopped: this needs more memory"** on the instant check of a large tenant.
  - Node.js gives a program about 2 GB on a computer with 8 GB, whatever is free. IdentityScope
    now starts itself with a ceiling of 70% of the computer's memory (always leaving 1.5 GB free).
    `IDENTITYSCOPE_MEMORY_MB` sets it by hand. The start-up text says how much it may use.
  - Search pages adapt to the size of the records. Every search starts with 100 records; pages
    grow to 1,000 while records are small and shrink when a page arrives larger than 8 MB.
    Before, a first page of 1,000 very large records (identities with hundreds of access items,
    account activities with hundreds of attribute changes) could fill the memory in one go.
  - If a run is still stopped, the message now says how much memory was in use and what was
    running, so the place can be found.
  - Not confirmed on the tenant where it happened: the cause could not be reproduced with made-up
    data, so these are safeguards until that tenant has been run again.
- **"Identities" instead of "people"** on every screen, in report names, columns and descriptions,
  as ISC itself says. The category *People* is now *Identities*. Report IDs did not change, so
  schedules and saved reports keep working; column headings in exports that said "Person" now say
  "Identity".
- **Clearer report names**, for example *Members of a role*, *Number of members per role*,
  *All access of an identity*, *Uncorrelated accounts (not linked to an identity)*, *Terminated
  identities with active accounts*, *Failed audit events in the last days* (was "Failed changes",
  easily confused with *Provisioning errors*).
- README: how much memory the program needs (RAM, not disk space) and how to give it more.
- The stress test takes `--access <n>` for how many access items each identity holds.

## 0.28.5

- The README's introduction describes how IdentityScope works alongside ISC. The program itself is
  unchanged from 0.28.4.

## 0.28.4

- **The tests give the same result on any day.** The made-up tenant they run against is dated
  around a fixed day, and a few tests compared it with today's date, so they would have started
  failing as time passed (one did, when the made-up token "expired"). The test clock now starts at
  a fixed moment.

The program itself is unchanged from 0.28.2.

## 0.28.3

Building from source:

- **Four source files were missing from the repository** (`src/core/output/`: the CSV, HTML, Excel
  and zip writers). A rule meant to ignore the `output/` folder of generated reports also ignored
  that source folder, so a fresh clone did not compile. The downloads were not affected: they are
  built from the complete source.
- **The build works on Windows checkouts.** Files with Windows line ends stopped the screen from
  being assembled (`ui/shell.html must contain the markers`). The build now reads either kind, a
  `.gitattributes` file keeps line ends the same everywhere, and `npm test` no longer needs `rm`.

The program itself is unchanged from 0.28.2.

## 0.28.2

- **Permissions spelled out.** The README's Permissions section now lists every read scope the
  tool can use (26), checked one by one against SailPoint's API specification, with what each
  group is for, which two are needed to sign in at all, which are optional, and why a personal
  access token is needed rather than a client-credentials API client. The earlier list was missing
  ten scopes used by Compare tenants, Change history, lifecycle settings and the account create
  preview; those screens said so when a scope was missing, but the list did not.
- The sign-in screen shows the same scope list under "Where do I get one, and which scopes?" and
  "Set up once".

## 0.28.1

- **All tenants is for single companies too.** The wording said it was for partners. Almost every
  company has a sandbox or QA tenant next to production, and the overview shows them side by side
  just as it shows a partner's customers. The sign-in screen, the page itself, the help text and
  the README now say so; the column "Customer" is now "Tenant". Nothing else changed.

## 0.28.0

- **Demo tenant.** Click **Try the demo tenant** on the sign-in screen (or run
  `identityscope ui --demo`) to use every screen on a made-up tenant: about 2,600 people with
  sources, accounts, roles, access requests, certifications, Virtual Appliances and non-employees,
  dated around today. No sign-in and no internet needed. A bar across the top says the data is made
  up; Disconnect leaves the demo. The made-up tenant runs inside the program on this computer only,
  and nothing about it is remembered as your own tenant.
- The release's `SHA256SUMS.txt` now lists only the files of the release.

## 0.27.3

Reports no longer read every identity when their own conditions say they need few:

- **Reports ask ISC only for records that can match.** A report's conditions used to be checked
  only on this computer, after reading everything: "Active people without a manager" read every
  identity to find the few without one. The conditions are now also sent to ISC where ISC's search
  can express them (active or not, has or lacks a manager or an attribute, lifecycle state, dates,
  privileged or disabled items, the source of an account or entitlement, uncorrelated accounts).
  22 of the 45 built-in reports ask for less this way; custom reports get it too.
- **It cannot change a result.** What is sent is never stricter than the report's own condition,
  every row is still checked here, and a condition that cannot be said with certainty is not sent.
  All 45 built-in reports give identical rows with and without it (a test checks each one). If
  ISC does not accept the shorter request, the report is read the old way and says so. A custom
  report can switch it off with `options: { narrow: false }` under `from`.
- **Leavers with enabled accounts, SOD check, role mining and the role-criteria preview** ask only
  for the fields they read instead of whole identity records.

Reports that must still read everyone, because they count or compare across all people: people by
lifecycle state, membership counts across all roles or access profiles, duplicate emails (every
identity with an email), and the joiner, mover and leaver comparisons.

## 0.27.2

Reports failing on large tenants with *HTTP 413: The result of this search request exceeds the size
limit*:

- **Reports ask ISC only for the fields they use.** Until now every search-based report fetched
  whole records, so "Direct reports per manager" downloaded every identity with all its accounts
  and access just to read the manager. It now asks for the manager only. Answers are much smaller
  and the reports are faster. All 45 built-in reports give the same result as before (checked one
  by one); custom reports and "summarize by" are handled the same way.
- **Pages shrink when ISC refuses them.** If an answer is still too large, the same page is asked
  for again at half the size, down to a single record, and the smaller size is kept. This applies
  to every screen that searches, not only reports.

## 0.27.1

- **All tenants** now runs nine quick checks by default instead of all seventeen: the ones that say
  whether a tenant is running. They do not read every identity or account, so a large tenant no
  longer holds up the page. The other checks are unchanged on each tenant's own Instant check, and
  **Checks** on the All tenants page adds any of them back (for the scheduled summary too).

## 0.27.0

New page, **Logs**:

- **Connector log (ccg.log)**: reads a copy of a Virtual Appliance's connector log from a file or
  folder on this computer, or a file you choose (rotated and `.gz` files too). Errors and warnings
  are grouped and counted, per source and per hour, with the full error detail and filters.
  Nothing is stored; passwords, tokens and keys in log lines are hidden. ISC has no API for this
  file, which is why it is read from a copy.
- **What ISC recorded**: aggregations, source changes, provisioning errors and the state of the
  Virtual Appliances as one timeline per source.

New under Warnings > **Threat signals**:

- **Privileged access gained**: privileged entitlements held now and not at the previous look,
  with whether ISC provisioned them or they appeared on the application.
- **Accounts created outside ISC**: new accounts ISC found and did not create (ISC's own
  aggregated/provisioned mark on each account).
- **Sensitive changes**: configuration changes that touch a control and new API credentials, with
  who made them where the audit log says.
- **Risk by person**: all threat signals added up per person.

Also new under Warnings:

- **Coming up** (Joiners, movers, leavers): who starts or ends in the next days and what their
  lifecycle states are set to do.
- **Stuck requests** (Requests and reviews): the phase each long-running request waits in, next
  to the sources ISC keeps re-sending the same change to.

Other:

- Log messages, event details and errors shown on the new screens pass a filter that hides values
  named like passwords, tokens and keys.
- The header fits again on every width with the extra menu item.
- The stress test covers the new screens (see *Large tenants*).

No new ISC endpoints: the allow-list is unchanged at thirty-nine reads. Not included, on purpose:
SaaS connector logs (the endpoint is not in the published API) and a prediction of the lifecycle
state ISC will choose for a person.

## 0.26.0

Large tenants:

- **Stress test** (`npm run stress`): runs the heavy features against a made-up tenant of any size
  with a memory limit, and prints time and peak memory. With 1,000,000 people, 4,000,000 accounts
  and 40,000,000 access assignments under a 2 GB limit, all 26 features finish. See *Large tenants*
  in the README for the numbers and for what the test cannot show.
- The **Joiner and leaver gaps** check and **Missed leavers** now read ISC person by person and keep
  nobody in memory. The Instant check on the million-person test tenant peaks at about 105 MB (it
  was about 1 GB at 300,000 people).
- **Mover leftovers** reads ISC in two passes instead of holding everyone's entitlements.
- People kept in memory share repeated texts (source names, role names, states), and only the
  identity attributes a screen uses are read.
- **Lists longer than 10,000**: access requests, roles and access profiles are now read in
  creation-date slices like accounts and entitlements already were, so request trail, approver
  speed, self-approvals and role contents are complete on large tenants.
- **Nothing is cut off silently**: when ISC's 10,000 limit stops any other list, or items could not
  be read, the result carries a note saying so.

New, under Warnings > **Threat signals**:

- **Sign-in signals**: many failed sign-ins for one person, success right after a run of failures,
  sign-ins by people who left, one network address trying many people.
- **Self-approvals**: requests approved by the person who gets the access or who asked for it.
- **Admin activity**: who changed tenant settings, sources, users and access items; leavers and
  non-person actors marked.
- **Access spikes**: people given many access items in one day.

No new ISC endpoints: the allow-list is unchanged at thirty-nine reads.

## 0.25.5

Memory on large tenants (the program closing during *Check all tenants* and *Instant check*):

- The **Joiner and leaver gaps** check read every person with all their accounts **and all their
  access** into memory. It never used the access. It now reads accounts only and one identity
  attribute, which is a small fraction of the data.
- **Missed joiners** and **Missed leavers** keep only roles and access profiles in memory, not every
  entitlement. *Mover leftovers* still needs entitlements.
- **Provisioning speed** asks ISC only for the fields it uses.

## 0.25.4

- New reports: **Managers and their direct reports** (one row per person, no access) and **Direct
  reports per manager** (team sizes). Both can be scheduled.
- README: a *Large tenants* section on how big tenants are handled and what the limits are.

## 0.25.3

For the program window closing by itself during *Check all tenants*:

- **Memory guard.** When memory is nearly full, running work is stopped with a clear message instead
  of the program dying. (`IDENTITYSCOPE_MEMORY_STOP_MB` sets the limit by hand.)
- **One tenant at a time** in *Check all tenants*, so three large tenants do not need three times
  the memory.
- **Crash trail.** While something runs, a small file records what it is doing (no personal data).
  If the program closes unexpectedly, the next start shows a red line: what it was doing, which
  tenant and check, and how much memory was in use.
- The progress line names the check that is running ("acme-qa: 7 of 16 checks, now Leavers with
  enabled accounts").

## 0.25.2

- Docs only: the README and user guide explain the Windows SmartScreen warning and how to check a
  download against `SHA256SUMS.txt` before running it.

## 0.25.1

Fixes for *All tenants* on large tenants:

- The **Uncorrelated accounts** check asks ISC for the counts (one call per source) instead of
  reading every account. On a tenant with hundreds of thousands of accounts this took many minutes
  and a lot of memory; it now takes seconds. The Instant check uses the same faster check.
- **Progress from the first second**: the line shows where every tenant is ("acme-sb: 5 of 16 checks ·
  Demo: done · acme-qa: waiting") instead of "Starting..." until the first tenant finishes.
- Each tenant's result is saved as soon as that tenant is done.
- A failed background read no longer closes the tool: the error is printed in its window (secrets
  redacted) and it keeps running.
- If the page cannot reach the tool it waits and retries for about a minute, then says plainly that
  IdentityScope is not answering, instead of "Failed to fetch".

## 0.25.0

Only what ISC documents, a last set of features, and a user guide.

- **Removed what could not be made reliable.** *Deleted items* is gone (ISC's deletion events are
  not documented well enough; use *Change history*, which compares snapshots). *Aggregation safety*
  no longer guesses how many accounts a run removed or whether the threshold was reached. *Service
  accounts* no longer uses an undocumented filter when Machine Identity Security is absent.
- **Warnings > Tenant health > Lifecycle settings**: what each lifecycle state does, and leaver
  states that leave accounts on.
- **Warnings > Tenant health > Governance groups**: empty groups, groups whose members or owner left,
  unused groups.
- **Audit > Requests > Request trail** also shows how fast each approver decides.
- **User guide** (`docs/USER-GUIDE.md`): every screen and report with location, steps, an example,
  how to read it and what to do next. Built from the in-app help with `npm run guide`.
- **Publishing notes** (`docs/PUBLISHING.md`): how to put the code on your own Git host and cut a
  release.

## 0.24.0

Seven more features the community asks for, and tidier pages. All read-only.

- **Audit > Outside roles**: entitlements held directly, not through a role or access profile.
- **Audit > What is in every role**: roles, their access profiles and entitlements as one table.
- **Audit > Reassigned reviews**: certifications passed on to another reviewer.
- **Warnings > Aggregation safety**: delete thresholds, failed and skipped aggregations, account drops.
- **Warnings > Service accounts**: no owner, owner left, unused; who owns which.
- **Warnings > Several accounts**: more than one account on the same source.
- **Warnings > Password failures**: failed password changes and syncs per source.
- **Tabs are grouped into sections.** Warnings (24 tabs) and Audit (18 tabs) now show five sections
  and only the tabs of the open section, in one row. Each section remembers its last tab. Tabs are
  slightly smaller.
- Allow-list: `GET /machine-accounts/v1` added.

## 0.23.2

Fixes from testing on a real tenant:

- **Accounts expiring** reads every form an expiry value comes in (never in words, epoch seconds and
  milliseconds, FILETIME, LDAP time, ISO, MM/dd/yyyy and dd/MM/yyyy with times, month names). It now
  counts "set to never expire" and "without a value" separately, shows which never-values it saw,
  and suggests the right attribute when the named one is not on the accounts.
- **Deleted items** no longer lists "Remove Role Passed" and "Remove Entitlement Passed" events:
  those record access taken from one person, not a deleted item.
- **Request trail** reads again without the date filter when the filter returns nothing, and says
  plainly when ISC returned no requests at all.

## 0.23.1

- **Warnings > Changed outside ISC** now compares with every disable and enable ISC still has on
  record by default ("All history"), so an account ISC disabled months ago is no longer reported.
  A new column shows the last disable or enable ISC sent to each account. Accounts disabled again
  after ISC enabled them are reported as such.

## 0.23.0

Drift, incidents, cleanup and non-employees, all read-only:

- **Warnings**: Mass changes (spikes in disables, deletes, new accounts or removed access), Provisioning
  loops, Changed outside ISC, Attribute sync drift, Group approvals (governance groups with no active
  member), Manager left.
- **Audit**: Leaver removal times (per person), Attribute changes (remembered between looks on this
  computer), Deleted items, Entitlement owners.
- **Tenant > Rule usage**: where every connector and cloud rule is used; unused and missing rules.
- **Non-employees** (new page): NERM end dates and sponsors, NERM vs ISC, waiting workflow sessions,
  high risk, portal users who left. Uses the same sign-in (NERM accepts the Identity Security token);
  NERM requests have their own allow-list: `GET` on seven read endpoints only.
- Allow-list: `GET /workgroups/v1/{id}/members` and `GET /sources/v1/{id}/attribute-sync-config` added.
- Fixes from checking 0.22.0 against SailPoint's API specification: roles are read 50 per page (the
  documented maximum for `/roles/v1`), and access request errors (a list of lists) are read correctly.
- The top bar fits from 1280 to 2200 pixels wide with the new page.

## 0.22.0

Five features the SailPoint developer community keeps asking for, all read-only:

- **Audit > Request trail**: every access request with each approval step (approver, decision,
  comment, time, original approver when forwarded) and how it ended. Filter by access item and
  person; one row per step in the download. New schedulable report: *Access request audit trail*.
- **Audit > Approver chain**: who approves requests and revokes, step by step, for every access
  profile, role and requestable entitlement, with problems flagged (no approval, no owner, empty or
  deleted governance group).
- **Warnings > Accounts expiring**: accounts whose expiry attribute (AD `accountExpires` or any date
  attribute) is close, and expired accounts still enabled.
- **Warnings > Revokes not done**: certification revokes the person still holds after sign-off.
- **Lookup > Person > Timeline**: lifecycle changes, audit events, account changes and access
  requests in one list, newest first.
- Three read-only endpoints added to the allow-list: `GET /access-profiles/v1`, `GET /roles/v1` and
  `GET /entitlements/v1/{id}/entitlement-request-config`.

## 0.21.0

One home for every tool, a quick finder, and one new check:

- **Duplicates removed.** Each tool now lives in one place:
  - Tenant > **Workflows** is Workflow health (weekly runs and failures, failure causes, trigger and
    owner); the older workflow list, which hit ISC's "too much data" limit, is gone.
  - Tenant > **Transforms** is Transform impact (profiles, transforms, provisioning policies, chains,
    people); the older list, which missed provisioning policies, is gone.
  - Tenant > **Credential map** (moved from Build & test), next to API credentials.
  - Audit > **Change history** includes the drift check from an approved baseline.
  - **Role change preview** only under Role tools.
  - Warnings > **Mover leftovers** (moved from Audit), next to missed joiners and leavers.
  - Build & test keeps the tools for trying a change: Transform lab, Account create preview, Workflow
    lab.
- **Quick finder**: Ctrl+K (or Help > Find) searches every page, tab and report.
- **Access catalog: Nobody has it**: roles and access profiles that no identity holds.
- The Instant check "Failed workflow runs" tile uses the same run reader as Workflow health, so it no
  longer fails on large tenants.
- Certifications and Review deadlines link to each other.
- Accessibility: every page and tab passes the automated check (labels on the remaining drop-downs,
  number fields and tag inputs; unique table names on Virtual Appliances).

## 0.20.0

Fixes from the first run on real tenants (a sandbox and a QA tenant):

- **Workflow health and replay**: ISC refused the run list with "execution history query requests too
  much data". Runs are now read 50 at a time, the page is halved when ISC still refuses, and as a last
  resort only failed runs are read (the documented `status eq "Failed"` filter); those workflows show
  their failures, with run counts and rates marked as unknown.
- **Compare tenants: password policies** failed with "X-SailPoint-Experimental header missing". The
  list is now read with that header (SailPoint marks the endpoint experimental).
- **Compare tenants: rule code** compares statement by statement, so the same code saved with
  different line breaks is the same; a real change shows the first different statement and how many
  lines are only in each tenant. The rule upload time (`sourceVersion`) is no longer a difference.
- **Compare tenants: Most common differences** per type, with **Ignore** for settings that are meant
  to differ between tenants (a cluster, an owner). Remembered on this computer; Undo at the top.
  Identity counts, refresh flags, file-upload history and dates kept as epoch numbers are no longer
  compared.
- **Credential map**: calls to the connected tenant by its own name were counted as "calls to another
  ISC tenant". They are now counted apart ("call this tenant by its name").

## 0.19.0

- **Compare tenants: cloud rule code**, opt-in. With "Also compare cloud rule code" on, IdentityScope
  starts one SP-Config export job of cloud rules in each tenant (the only way ISC offers to read them),
  waits for it and compares the code: first differing line and how many lines differ. Off by default;
  never used by change history or the drift check. The read-only guard allows exactly this export
  (rules only, no other types or options) and only with the switch on.

## 0.18.0

- **Compare tenants** now covers 18 kinds of configuration, up from 6: provisioning policies, connector
  rules (code included, with the first differing line), where rules are used (cloud and connector
  rules, by the sources, transforms, identity profiles, identity attributes and provisioning policies
  that use them), lifecycle states (access profiles and sources by name), identity attributes,
  governance groups, access request segments, SOD policies, password policies, event trigger
  subscriptions, forms and email templates. All / None buttons for the kinds.
- Change history and the drift check include the same kinds.
- Allow-list: nine new reads, one per new list. Cloud rule code is not read (ISC offers it only through
  an SP-Config export job).

## 0.17.0

- **Missed joiners now checks ISC's own records.** ISC has no single "joiner triggered" event, so each
  person is checked three ways: what their lifecycle state is set up to grant (access profiles and
  enabled accounts, read from the identity profile), whether the lifecycle mapping puts them in that
  state today (worked out with the Transform lab engine), and what ISC recorded (lifecycle changes,
  account activities, account creates passed or failed). Each person gets a verdict with the reason
  and the records behind it: criteria met but state not applied, joiner ran but provisioning failed
  (with the error), still in progress, no activity recorded, or complete. Recent joiners are checked
  too. Pre-hires are no longer flagged as missing birthright accounts.
- **All tenants**: the link under each number opens the report or page behind it (for example the
  Provisioning errors report, run straight away) instead of the Instant check.
- **Transform lab**: examples for every common case, a sample account, and an Other transforms box
  for testing references and chains with drafts.
- **Workflow lab**: examples and trigger input samples.
- Allow-list: one new read, an identity profile's lifecycle states.

## 0.16.0

- New top menu page **Build & test** with everything for trying changes before making them in ISC.
  The Transform lab, Workflow lab and Credential map moved there from the Tenant page.
- **Transform impact**: where each transform is used (identity profiles, other transforms, provisioning
  policies, also through chains of transforms) and how many people that covers; transforms nothing uses.
- **Account create preview**: a source's create (or other) policy worked out for one person, field by
  field; empty required fields flagged; passwords never worked out or shown.
- **Workflow health**: runs and failures per workflow per week, flags, and failure causes grouped from
  the history of failed runs.
- **Drift check**: approve a configuration snapshot as the baseline and list what changed since.
- **Role change preview** is also on Build & test (same tool as under Role tools).
- Allow-list: one new read, a source's provisioning policies.
- Fixes: the header fits at every width from 1280 to 2200 pixels with the extra menu item; the role
  criteria editor's drop-downs have names for screen readers; the Warnings page is hidden when the
  All tenants overview opens.

## 0.15.0

- **Tenant > Transform lab**: run a transform on this computer with a step-by-step trace (Velocity,
  dates, lookups, references, account selection and the other documented types), saved test cases per
  transform, and a run on up to 2,000 real people that shows where the result differs from what ISC
  holds. Matches 31 of the 34 runnable examples in SailPoint's transform documentation; what only ISC
  can know is marked, and assumptions are listed.
- **Tenant > Workflow lab**: simulate a workflow with your own trigger (branches, variables, the request
  each action would send, secrets hidden) without disabling it, and replay real runs from the last 90
  days, as they ran or with your edits.
- **Tenant > Credential map**: where each client ID, user and endpoint is used across workflows and
  sources, with typed-in secrets, steps that cannot use Parameter Storage and calls to other tenants
  marked. Secret values are never read.
- Allow-list: two new reads, the history of a workflow run. Still no way to create, change or delete.
- No new scopes beyond `sp:workflow-execution:read`, which the Tenant page already used.

## 0.14.0

- **Warnings > Missed joiners**: active people missing a birthright account (worked out per identity
  profile: a source at least 90% of the profile has), after a grace period; optionally people past their
  start date still in pre-hire.
- **Warnings > Missed leavers**: HR account disabled while the identity is active; leavers with enabled
  accounts; leavers still holding roles or access profiles.
- **Audit > Mover leftovers**: access almost no one in the person's group has.
- **Audit > Admin accounts**: admin, service and test accounts linked to people (words adjustable).
- **Accepted exceptions**: accept an instant check item with reason, who and until when; it is left out
  of the tile until then (also in scheduled and all-tenant checks). Register under Audit > Exceptions and
  in the evidence pack.
- New instant check tile **Joiner and leaver gaps**.
- No new scopes.

## 0.13.0

- **Audit > Review coverage**: sources and privileged entitlements reviewed by a certification in the
  last 6, 12 or 24 months, and those no campaign reviewed.
- **Audit > Access outliers**: people with far more access than the median of their group (department
  or any attribute you choose).
- **Audit > Provisioning speed**: time per source and kind of change (median, 90%, longest), and
  access removals slower than your limit or still not done.
- **Warnings > Identity data**: active people without a manager, email or a chosen attribute, and
  emails shared by several people.
- New instant check tile **Slow access removals** (last 7 days, over 24 hours or not done).
- The evidence pack can include **Certification coverage** and **Access removal times**.
- No new scopes.

## 0.12.1

- **Excel files are compressed.** A 352,029-row sheet went from about 165 MB to under 10 MB: faster
  to write, fingerprint, download and open. (Node.js editions older than 22.3 keep storing them
  uncompressed, which still works.)
- **No more silent pauses on large parts of the evidence pack**: it says when it is writing a large
  Excel file and when it packs the zip, and the screen keeps answering meanwhile.
- **A request that gets no answer no longer freezes a job.** Each request has 90 seconds (answer
  included); then it is tried again, up to 7 times, before a clear error.
- **Stop now ends a job at once**, also while a request is waiting for ISC or waiting before a retry.
- Waits for rate limits and retries show in the progress line; ISC can ask for at most 2 minutes.

## 0.12.0

- New **Warnings** page with seven tabs:
  - **Access ending**: access with an end date that ISC will remove soon, grouped by manager.
  - **Waiting on leavers**: certification reviews and access approvals assigned to people who left.
  - **Review deadlines**: open certifications near their deadline per reviewer, with emails to copy
    and an email draft (BCC).
  - **End dates**: people near or past their end date (attribute you choose).
  - **ISC admins**: who holds ISC user levels, who of them left, who is new since the last look.
  - **Access catalog**: requestable items without description or owner, or whose owner left, with a
    score per source.
  - **Identity count**: counts, new identities per month and when you reach your licensed number.
- Four new instant check tiles: Access ending soon, Waiting on people who left, ISC admins who left,
  and Active after end date (turns on when you save the end-date attribute).
- Scheduled instant checks keep one identity count per day for the forecast.
- Long tables can be scrolled with the keyboard; the header fits on 1366-pixel screens; clearer
  "off" tiles.
- No new scopes.

## 0.11.0

- **API credentials** (Tenant page): every personal access token and API client with its expiry date,
  last use, owner and scopes. Flags tokens that expire soon or have expired, tokens that never expire,
  credentials not used for 90 days (adjustable), credentials whose owner has left or is no longer in ISC,
  and credentials that can change things. Tokens managed by SailPoint (for workflows) are not flagged.
  Download as Excel, CSV or HTML. Secrets are never read.
- **Your own token**: a warning in the header when the token IdentityScope uses expires within 14 days;
  the Health check shows its expiry date.
- **Partner overview**: each customer's token expiry under the customer's name, and in the daily summary
  when it is within 14 days.
- New instant check **API credentials**: tokens expiring within 30 days plus active credentials whose
  owner has left.
- New optional scopes: `sp:all-personal-access-tokens:read` (or `sp:my-personal-access-tokens:read`)
  and `sp:oauth-client:read`. Without them the tab says what is missing and everything else works.

## 0.10.3

- Faster on large tenants: account and entitlement lists are read four pages at a time (in a stable
  order), after one request that tells how many there are.
- The evidence pack shows how far each part is ("5/9: Accounts not linked to any person:
  Accounts: 42,000 of 120,000 read").

## 0.10.2

- Fixed: entitlements and accounts stopped at 10,000 (ISC refuses list offsets beyond that; found
  on a real tenant). Longer lists are now read in creation-date ranges of fewer than 10,000 each,
  so every item is read once. Any part that cannot be read is shown as a warning, never skipped silently.
- Ownership: owners whose identity was removed show as "no longer in ISC".

## 0.10.1

- The tenant field accepts the address of the ISC screen copied from the browser, and demo and
  partner tenants (`yourtenant.identitynow-demo.com`).
- README: the exact list of read scopes for tokens, from SailPoint's API specification; connector
  diagnostics need `idn:source-connector:manage`.

## 0.10.0

- **Saved secrets are encrypted** (AES-256-GCM). On Windows the key is protected for the signed-in
  user on that computer, so copies and backups of the folder cannot be read. Earlier files are
  encrypted on first use. The Health check shows how secrets are protected.
- **Stop** button on every long job; a stopped check saves nothing partial.
- **Node.js edition** (`IdentityScope-<version>-node.zip`) for companies that block unknown .exe
  files, and guidance for signing the exe with a company certificate.
- **Support file** (Help): versions, settings, schedules, recent errors and log lines with secrets,
  names, emails and tenant addresses removed. Optional new-version check.
- **Accessibility**: WCAG AA text contrast, landmarks, headings, labels and visible keyboard focus;
  no axe-core violations on the main screens.
- The screen's code is split into one file per screen (same page for users).
- README and release texts describe who IdentityScope is for (ISC administrators, partners)
  and how it fits with ISC.

## 0.9.0

- **All tenants (partner overview)**: add customer tenants with their own read-only credentials,
  run the instant check across all of them, see one row per customer with problems first, open any
  tenant with every page, and schedule one daily summary (`@all-tenants-check`).
- Fixed: the "Share reports" button on the Reports page was white on white.
- The header no longer wraps at common laptop widths.

## 0.8.0

- **Insights**: license reclaim (enabled accounts of people who left and accounts without a sign-in
  for 90+ days, with the possible saving per application) and access request insights (approval
  speed per approver, requests waiting, most requested and rejected access).
- **Audit**: separation of duties rules and violations; daily configuration snapshots with a
  day-to-day comparison; an audit evidence pack (one zip with Excel files, README, manifest and
  SHA-256 fingerprints).
- **Role tools**: find candidate roles from access most people with the same attribute share.
- **Share reports**: export and import report packs (definitions only).
- The menu groups Certifications under Audit and the monthly report under Insights.

## 0.7.0

- Renamed to **IdentityScope**. The `isc-reports` command and the old settings folder still work.
  Windows scheduled tasks now live in the `IdentityScope\` folder: save existing schedules again.
- Help on every page, a getting-started checklist, "How to fix" steps on instant-check problems.
- "Today at a glance" on the home and tenant pages, an access summary per person, and what
  depends on each source (identity profiles, attribute mappings, access profiles).

## 0.6.0

- Certifications (progress, reviewers behind, possible rubber-stamping), sandbox vs production
  comparison, ownership (owners who left, objects without an owner), monthly management report.

## 0.5.0

- Tenant page: Virtual Appliance cluster health, workflow failures, transforms and where they are
  used, source configuration with secrets hidden, and opt-in connector diagnostics.
- Role change preview explains each condition (matches, people with a value, common values).

## 0.4.0

- Instant check of eleven common problems with limits, quiet alerts (only when something is new or
  worse), error causes grouped by pattern, person and source lookup, trends.

## 0.3.0

- Role comparison and role change preview, daily provisioning and aggregation failure reports,
  identity mapping and data-quality reports.

## 0.2.0

- Report gallery, point-and-click report designer, source drop-downs, 18 more reports.

## 0.1.7

- Sign in with SailPoint (OAuth with PKCE) and a single-file Windows program.

## 0.1.0 to 0.1.6

- First versions: custom reports from YAML, Excel/CSV/HTML output, schedules with email, Teams and
  Slack delivery to active ISC identities only, the report screen and `doctor`.
