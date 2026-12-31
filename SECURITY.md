# Security policy

## Reporting a vulnerability

Report security problems privately, through GitHub's private vulnerability
reporting: open this repository's **Security** tab and select **Report a
vulnerability**. GitHub opens a private report. The maintainer may
invite people to help investigate.

Do not open a public issue, discussion or pull request for a security
problem.

## What to include

- which product and version you saw it in, even if it isn't the latest
  (the Workbench's is under **Tools** › **Release notes**, and the
  Scanner's is in `chrome://extensions` or `edge://extensions`);
- the steps to reproduce, using an invented test page or audit;
- what an attacker could do, and what they would need first.

**Never include client data.** Do not attach real audit exports,
screenshots of audited sites, generated reports, web addresses of
audited sites, contact details, API keys or anything else taken from a
real audit. Reproduce the problem with invented content – a local test
page, a public demonstration site or an audit you made up for the
purpose. If a problem only shows up with real data, describe the fields
involved using made-up values.

## Scope

In scope:

- **Auditpad Scanner**, the browser extension under `extension/` – for
  example its use of the access to websites it is granted, the hand-off
  to the Workbench (`extension/shared/bridge-origins.js`), the storage of
  audit sessions and AI keys, and content it injects into pages;
- **Auditpad Workbench**, the web app at the repository root – for example
  the import of Scanner exports and audit files, the handling of AI keys
  and requests, the optional passphrase pages (`team/` and `ai/`,
  where a site publishes them), and the in-browser report generation;
- **the report kit** under `report-kit/` – the Word report and statement
  generators and the templates they read.

The developer tools under `tools/` – including the local development
server – are in scope where they handle keys or serve files, since they
run on contributors' machines.

Out of scope: vulnerabilities in third-party services you connect Auditpad
to (such as an AI service), in browsers themselves, and in the vendored
third-party code unless Auditpad's use of it is what makes it exploitable.
Report those upstream; `THIRD_PARTY_NOTICES.md` lists where each one
comes from.

## What is not a vulnerability

These are how Auditpad works, and are described in
`docs/IT_ALLOW_LISTING.md`:

- the Scanner asks for access to all websites, because the site under
  test can't be known in advance;
- audits are stored unencrypted in the browser, where anyone who can use
  that browser profile can read them;
- an AI key saved on a device can be read by someone with access to that
  browser profile.

There is no bug bounty. Include an example the maintainer can reproduce, or
enough detail to investigate. Output pasted from a scanner or an AI tool
with nothing checked will be closed.

## Supported versions

Security fixes target the latest release. Older versions do not receive
them.
