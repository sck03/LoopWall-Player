# Third-party notices

LoopWall Launcher derives from Garlic Launcher by Nikolaos Sagiadinos and is
licensed under GNU AGPL version 3. See `LICENSE` and `LOOPWALL.md` for the upstream
baseline, modifications and matching source location.

The Android application's release runtime includes the following components.

| Component | Version | License | Source |
| --- | --- | --- | --- |
| Kotlin standard library | 2.1.20 | Apache-2.0 | <https://github.com/JetBrains/kotlin/tree/v2.1.20> |
| JetBrains annotations | 13.0 | Apache-2.0 | <https://github.com/JetBrains/java-annotations> |

The Apache License text is in `licenses/APACHE-2.0.txt`. Build releases include a
CycloneDX dependency manifest generated from the actual release runtime
configuration. The Android system libraries are provided by the device and are
not bundled as an Android operating system image.

The Gradle wrapper is from the upstream project and distributed under Apache-2.0.
Gradle/Android build plugins, Android Support annotations, JUnit, Mockito, Robolectric and coverage tools
are build/test dependencies; their binaries are not deliberately bundled in the
launcher APK. Preserve their applicable notices when redistributing those tools.
