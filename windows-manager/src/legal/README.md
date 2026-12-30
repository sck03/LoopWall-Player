The full license in `webview2-fixed.txt` is the text content of Microsoft's
`fixedHtml` response, retrieved on 2026-12-30 from:

https://developer.microsoft.com/microsoft-edge/api/eula/webview2?locale=en-us&fixed=true

HTML markup and indentation were removed, HTML entities were decoded, and link
destinations were retained in parentheses. No sections were omitted or translated.
The complete original response is retained in `build-cache/webview2-eula.json`
and the original HTML in `licenses/runtime/` when preparing the release.

`runtimeConsent.ts` identifies the displayed text by its UTF-8 SHA-256 digest.
If the terms change, regenerate the digest so a previous confirmation cannot
silently accept the changed terms.
