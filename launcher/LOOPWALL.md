# LoopWall Launcher modifications

Modification date: 2026-12-30.

This is an independently maintained derivative of [Garlic Launcher](https://github.com/garlic-signage/garlic-launcher)
by Nikolaos Sagiadinos, imported as a Git subtree at upstream commit
`5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c` (upstream `1.0.0-dev`).
The covered derivative remains licensed under AGPL version 3; see `LICENSE`.
Source and build scripts: <https://github.com/sck03/LoopWall-Player>.

LoopWall changes add a Chinese interface and branding, readable and scrollable
portrait/landscape screens, explicit provisioning guidance, controlled paired
Android signing, authenticated provider commands/lifecycle notifications,
signature-protected legacy receiver entry points, independent build/release
and upstream synchronization. The launcher does not automatically download a
Garlic-signed player or attempt to become Device Owner through root at startup.

The original application/package and Android component identifiers remain for
protocol compatibility; keeping them does not grant access to official signing
keys. LoopWall APKs cannot replace official APKs signed with another certificate.
Matching player/launcher APKs need the same signing certificate. Temporary CI
development certificates are not a persistent production upgrade identity.

The Windows manager is a separate application; the launcher does not contain
the SMIL editor or player core. Device Owner setup and vendor-specific screen,
standby and reboot behavior require separate target-device validation. This
source import does not install or provision an existing signage device.
