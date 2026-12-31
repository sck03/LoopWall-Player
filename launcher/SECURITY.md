# Garlic Launcher security policy (upstream reference)

The following policy applies to the original Garlic Launcher project. LoopWall
maintains its own Kotlin implementation. For deployment and permissions, see
[LoopWall Launcher](../docs/LAUNCHER.md) and [application maintenance](../docs/APP-MAINTENANCE.md).
Keep keys, pairing codes and local device data out of public reports.

Reporting process and GPG key: see the
[organization security policy](https://github.com/garlic-signage/.github/blob/main/SECURITY.md).

## Before Reporting

Please read the [Threat Model](docs/threat-model.md). It documents which
properties garlic-launcher is designed to protect and which behaviours are
deliberate design decisions or known limitations. Reports describing documented
behaviour as a vulnerability will be closed with a reference to that document.

Reports must include a proof of concept demonstrating the claimed impact.

## Supported Versions

Only the latest release receives security fixes. Please update to it.

## Security Advisories

Fixed vulnerabilities are published as
[GitHub Security Advisories](https://github.com/garlic-signage/garlic-launcher/security/advisories),
with a CVE identifier where one is assigned. Ordinary bugs are tracked in the
issues and the release notes.
