# Editra security policy

## Report a vulnerability privately

Email [editra.dev@gmail.com](mailto:editra.dev@gmail.com) with the subject
`SECURITY: Editra vulnerability report`. If GitHub displays **Report a
vulnerability** on the [repository security page](https://github.com/editra-js/Editra/security),
you can use that private channel instead.

Do not post suspected vulnerabilities, exploit details or affected documents in
public issues, discussions or pull requests. Please coordinate disclosure with
the maintainers so users have time to apply a fix.

### What to include

- The affected Editra version, installation source, browser and operating system.
- Relevant settings, such as the security profile, enabled plugins, host element and iframe isolation.
- The impact, required permissions and any other preconditions.
- Minimal reproduction steps and, if helpful, a small example using fictional data.
- A safe way to contact you and your preference for credit or anonymity.

Remove credentials, tokens, personal information, payment data and confidential
or regulated content from reports, screenshots, logs and example files.

## Supported versions and scope

Security fixes are provided for the **latest released version** of Editra.
Earlier versions, pre-release branches and modified distributions are outside
the support policy. Include the original version if you discovered a problem
in a fork or a development build.

This policy covers Editra source code and official package artifacts. Examples
include failures in paste or import sanitization, URL validation, plugin
isolation, iframe messaging and runtime integrity checks.

Integrators are responsible for their own authorization, server-side handling
of documents and exports, deployment policies, custom plugins, untrusted input
files and infrastructure. If a file exposes a defect in Editra's own safeguards,
please report it to us.

## What happens after a report

Access to the report is restricted to maintainers involved in triage.

| Milestone | Response target |
| --- | --- |
| Acknowledgement | Within 3 business days |
| Initial triage | Within 7 business days |
| Progress updates | At least every 14 days |

These are response targets, not contractual service levels. During triage,
maintainers record affected versions, exploitability, CVSS severity, ownership
and disclosure status. Confirmed findings receive a remediation plan, regression
test, review for related defects and a security verification run.

| Severity | Remediation target after confirmation |
| --- | --- |
| Critical | 7 days |
| High | 30 days |
| Moderate | 90 days |
| Low | Next planned release |

Changes to these targets require a documented risk decision that considers
active exploitation and compensating controls.

## Remediation and disclosure

For qualifying vulnerabilities in released versions, maintainers request a
GitHub Security Advisory and CVE, coordinate disclosure, and publish upgrade or
mitigation guidance. Fixes ship in new versions. Published package versions and
release tags are never overwritten or moved. Reporters are offered credit
unless they request anonymity.

During an incident, maintainers contain affected publication, preserve evidence,
identify affected versions and integrations, independently review the private
fix and run the full security checks. Critical incidents may require suspending
releases or rotating credentials or artifacts. Maintainers coordinate notification,
monitor recovery and record corrective actions.

Integrators remain responsible for containment in their environments, service
continuity, evidence retention and any required customer, regulator or acquirer
notifications.

## Guidance for integrators

Pin the package version and its matching runtime integrity manifest. Monitor
[security advisories](https://github.com/editra-js/Editra/security/advisories)
and [release notes](RELEASE_NOTES.md), and upgrade promptly. See the
[deployment security guide](docs/SECURITY.md) for configuration details.
