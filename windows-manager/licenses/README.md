# License materials

`DEPENDENCIES.json` and `DEPENDENCIES.md` inventory every third-party package in the Cargo and npm lockfiles, including build/development packages and optional packages for other operating systems. This is a conservative inventory, not a claim that every package is linked into the Windows executable.

The `cargo` and `npm` directories retain package license, notice and attribution files. When a published crate omits its license text, `upstream` records license files retrieved from the exact source commit in `.cargo_vcs_info.json`, including source URLs. Npm platform packages without their own text use the original license of their same-version package family, recorded in `familyLicense`.

A few packages declare a license but omit standalone license text. `canonicalFallback` explicitly identifies these cases. The corresponding `NOTICE-package-metadata.txt` preserves the package's actual license declaration and available attribution, alongside the canonical SPDX license text. Copyright statements have not been invented. For unmodified MPL packages, the exact source package is available through `https://crates.io/api/v1/crates/NAME/VERSION/download`, using the name and version in the inventory.

The `runtime` directory contains Microsoft's separate Fixed WebView2 Runtime terms, exact WebView2Loader SDK license/notice, and provenance records. The original full runtime keeps its bundled third-party notices and licenses. Android Platform Tools notices are retained in `../tools/NOTICE.txt`.

Regenerate the package inventory with `node scripts/collect-licenses.mjs`; first-time source supplementation uses `--fetch-missing`. Runtime terms can be refreshed from Microsoft's official endpoint with `node scripts/update-runtime-license.mjs`. Redistribution remains subject to the component licenses, including the separate Microsoft terms.
