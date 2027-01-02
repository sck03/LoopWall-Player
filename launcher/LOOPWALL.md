# LoopWall Launcher modifications

Last modified on 2027-01-02 (Asia/Shanghai).

This is an independently maintained derivative of [Garlic Launcher](https://github.com/garlic-signage/garlic-launcher)
by Nikolaos Sagiadinos, imported as a Git subtree at upstream commit
`5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c` (upstream `1.0.0-dev`).
The covered derivative remains licensed under AGPL version 3; see `LICENSE`.
Source and build scripts: <https://github.com/sck03/LoopWall-Player>.

LoopWall changes add a Chinese interface and branding, readable and scrollable
portrait/landscape screens, explicit provisioning guidance, controlled paired
Android signing, authenticated provider commands/lifecycle notifications,
signature-protected legacy receiver entry points and independent builds.
All production sources are maintained in Kotlin. Only the separate Player C++
core has an upstream update workflow. Launcher retries use incremental delays
and preserve the pause state across activity recreation. LoopWall removed the unused
APK downloader, the silent download permission and alternate branding. An absent
player prompts the administrator to install a matching APK. Startup does not
attempt to become Device Owner through root.

The original application/package and Android component identifiers remain for
protocol compatibility; keeping them does not grant access to official signing
keys. LoopWall APKs cannot replace official APKs signed with another certificate.
Matching player/launcher APKs need the same signing certificate. Temporary CI
development certificates are not a persistent production upgrade identity.

Build 1003 supports an ordinary Android HOME without Device Owner. It starts
the player from a visible activity, pauses retries after three quick returns,
respects deliberate exits, and supports TV entry points. Android 8 and later
do not start the legacy background watchdog. The debug variant declares
testOnly and avoids persistent HOME and lock task. Revoke test management
and verify the result before replacing the test build with the ordinary APK.

The January 2027 changes move removable-media copies, configuration files and
installation work to a serial Android job service. USB programs are validated
before and after copying. The previous directory is kept for recovery. The
installer waits for the system result, and the provider reports unsupported
controls and invalid configuration. Legacy cache deletion and unused setup
helpers have been removed.

The Windows manager remains separate from the launcher and the SMIL core.
An Android 7.1.2 device was tested with the ordinary HOME after removing
test management. See [validation](../docs/VALIDATION.md) for the scope of
the device test and the Robolectric checks on other Android versions.
