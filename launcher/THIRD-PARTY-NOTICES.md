# Third-party notices

LoopWall Launcher derives from Garlic Launcher by Nikolaos Sagiadinos and is
licensed under GNU AGPL version 3. See `LICENSE` and `LOOPWALL.md` for the upstream
baseline, modifications and matching source location.

The Android application declares these additional dependencies:

| Component | Version | License | Source |
| --- | --- | --- | --- |
| JetBrains Java annotations | 24.1.0 | Apache-2.0 | <https://github.com/JetBrains/java-annotations> |
| Android Support annotations | 28.0.0 | Apache-2.0 | <https://android.googlesource.com/platform/frameworks/support/> |

The Apache License text is in `licenses/APACHE-2.0.txt`. Build releases include a
CycloneDX dependency manifest generated from the actual release runtime
configuration. The Android system libraries are provided by the device and are
not bundled as an Android operating system image.

The Gradle wrapper is from the upstream project and distributed under Apache-2.0.
Gradle/Android build plugins and JUnit, Mockito, Robolectric and coverage tools
are build/test dependencies; their binaries are not deliberately bundled in the
launcher APK. Preserve their applicable notices when redistributing those tools.
