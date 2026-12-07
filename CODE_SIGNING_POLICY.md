# Code signing policy

## Where things stand

`IdentityScope.exe` is **not signed today**. Windows shows "Windows protected your PC" for it, and
computers that do not allow unsigned programs refuse it.

Until that changes there is a signed way to run the same program: the **signed edition**
(`IdentityScope-<version>-windows-signed.zip`). It holds `node.exe` exactly as the Node.js project
publishes it, with the OpenJS Foundation's signature, and IdentityScope as a script beside it. This
project does not sign anything in that zip, and does not change `node.exe` by a single byte.

The project is applying to the SignPath Foundation's programme for open-source projects. If it is
accepted, this page will say so, releases of `IdentityScope.exe` will be signed with a certificate
issued to SignPath Foundation, and the line below will apply:

> Free code signing provided by [SignPath.io](https://signpath.io), certificate by
> [SignPath Foundation](https://signpath.org).

Nothing is signed under that programme yet.

## What will be signed, and from what

- Only `IdentityScope.exe`, built from this repository.
- The build is automated: `.github/workflows/release.yml` builds every release file from a version
  tag on GitHub's own machines. The build scripts are in `scripts/` and are part of the source.
- `IdentityScope.exe` is Node.js with this project's code added (a Node.js single executable
  application). The Node.js program comes from nodejs.org and is checked against the checksums the
  Node.js project publishes before it is used.
- Every signing request is approved by hand, one release at a time.

## Who does what

| Role | Who | What they do |
|---|---|---|
| Author | Surendra Vitla ([@surendravitla](https://github.com/surendravitla)) | Commits to the repository |
| Reviewer | Surendra Vitla | Reviews changes offered by others before they are merged |
| Approver | Surendra Vitla | Approves each signing request |

The repository account uses multi-factor sign-in. Changes from other people come in as pull
requests and are reviewed before merging.

## Privacy

This program will not transfer any information to other networked systems unless specifically
requested by the user or the person installing or operating it.

In practice: it connects to the ISC tenant the user names, and to a mail server or chat webhook
only if the user sets one up. It has no telemetry and no update check. `SECURITY.md` and
`docs/FOR-SECURITY-TEAMS.md` describe what it reads and stores.

## Checking a download

Every release has a `SHA256SUMS.txt`. In PowerShell, in the folder with the download:

```
Get-FileHash IdentityScope-<version>-windows.zip -Algorithm SHA256
```

The result must match the line for that file. For the signed edition, right-click `node.exe` →
Properties → Digital Signatures.

## Removing it

Delete the folder you unzipped. Saved settings are in `.identityscope` in your user folder;
`identityscope forget --yes` removes saved secrets and tenants, and deleting that folder removes
everything. Nothing else is installed.
