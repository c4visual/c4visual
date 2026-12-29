# Security policy

C4visual holds a company's architecture map: its systems, interfaces, Stammdaten and shop-floor
connections. That map is useful to attackers too, so we take reports about weaknesses seriously.

## Supported versions

Security fixes go into the **latest release** only; an older release gets none, so please upgrade
([Upgrade](docs/operate/install.md#upgrade)). A fix comes as a new patch
release with signed images, `ghcr.io/c4visual/c4visual:<version>` and, for the optional knowledge container,
`ghcr.io/c4visual/c4visual-knowledge:<version>`
([releases](https://github.com/c4visual/c4visual/releases)).

| Version | Supported |
|---|---|
| 0.6.x, the latest release (0.6.2) | Yes |
| 0.5.x | No |
| 0.4.x | No |
| 0.3.x | No |
| 0.2.x | No |
| 0.1.x | No |
| 0.1.0-rc.1 and other release candidates | No |
| Older releases | No |

## Reporting a vulnerability

Please **do not open a public issue, discussion or pull request** for a vulnerability, and do not
send it by email: C4visual has no security mailbox.

Report it only through GitHub's private vulnerability reporting: on the repository's
**Security** tab, choose **Report a vulnerability**
([report one](https://github.com/c4visual/c4visual/security/advisories/new),
[GitHub's guide](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).
The report opens a private advisory that only you and the maintainer can see.

Please include:

- what an attacker can do, and which role they need (none, viewer, keyuser, expert, admin, an API
  token, an interview invitation);
- the affected version (account menu → **About C4visual** / **Über C4visual**, or the public
  `/api/v1/health` version and commit) and how C4visual is deployed (the Docker image with
  `compose.yaml`, the Kubernetes manifests of `deploy/kubernetes`, or from source);
- the steps to reproduce, ideally with a small workspace or request;
- whether you have shared the finding with anyone else.

## What to expect

C4visual is maintained by one person in spare time, so its answers are best effort, not a service
level:

- The maintainer aims to acknowledge a report in the advisory within about a week.
- The maintainer assesses it, keeps you informed in the advisory about the fix and credits you
  there unless you prefer otherwise; the [changelog](CHANGELOG.md) names the release that fixes
  it.
- Please give the maintainer time to publish a fix before you disclose the vulnerability.

## Scope

In scope: the code in this repository and the Docker images built from it (the server's and the optional knowledge container's), in particular
authentication (OIDC, local accounts, sessions, API tokens, MCP sign-in), the server-side role
and department checks, the write path for every channel (editor, forms, uploads, imports, git
push over HTTPS, MCP), the interview assistant, the AI review of value streams and the AI drafts of documents and test cases, comments on
proposals and processes, reports of readers, the knowledge sources with their search, the reading of files and sites in the knowledge container, email notifications, the public demo mode, the Kubernetes reference
manifests, the command line and the VS Code extension, and the parsing of uploaded `.c4v` and
`.bpmn` files, imported spreadsheets (`.xlsx`, `.xls`, `.ods`, `.csv`), Word, PowerPoint, PDF and zip files, pictures and lists of tables.

Out of scope: weaknesses of a particular installation's own setup (its identity provider, reverse
proxy, TLS, host or database), and findings that need an admin's own deliberate configuration,
such as enabling AI drafting or a push mirror (see their documented trade-offs).

## Hardening an installation

The [security and data-flow overview](docs/operate/security.md) says on one page how C4visual
is built, what it stores and where, which connections it opens and how each is switched off, the
main threats and what answers them, the known limits, and it has a
[hardening checklist](docs/operate/security.md#hardening-checklist) for production.

The other admin pages, listed under [Run C4visual](docs/README.md#run-c4visual) in the docs index,
cover the installation behind a reverse proxy, login with OIDC, git access, upgrades and backups.
The [security notes](docs/architecture/overview.md#10-security-notes) of the architecture overview
list what C4visual itself guarantees.
