---
name: floatem-release-sync
description: Release Floatem application changes with verified bundle versions, bilingual App Store copy, and synchronized website release metadata and sandbox assets. Apply when changing a shipped app version or preparing, pushing, or publishing an application release.
---

# Floatem release synchronization

Floatem source lives in `Han-chh/Floatem`; `website/` is a separate checkout of `Han-chh/Floatem-App` and is ignored by the app repository. Resolve paths from the app repository root rather than assuming a particular machine directory. Website commits must never be included as an embedded repository in an app commit.

## Version and artifact identity

Use root `package.json` (`version`, `buildNumber`) as the source of truth. Keep `apps/frontend/package.json` and all four main-app/helper Debug/Release version settings in `apps/mac-host/Floatem.xcodeproj/project.pbxproj` aligned. The XCTest bundle has its own build number; leave it alone. Advance the build number beyond previously distributed/uploaded builds. Inspect current values rather than hardcoding 1.1.2 or 70.

`apps/frontend/vite.config.ts` embeds root version/build into the About UI. Rebuild both frontend entry points and the native application; changing manifests alone does not update existing artifacts. Inspect `CFBundleShortVersionString` and `CFBundleVersion` in the built Debug app and verify that the embedded frontend uses the same version. Keep `.app`, `.xcarchive`, export packages, signing files and logs out of Git. The user creates the signed distribution archive and handles upload, metadata entry, and review in App Store Connect. Deliver the copy, version/build, and next steps. The GitHub and website release can proceed after local verification, independently of App Store submission.

## Release record and website synchronization

Create `docs/releases/v<version>.json` with `version`, numeric `buildNumber`, `date` in `YYYY.MM.DD`, and a nonempty `notes` array of `{ "zh": "…", "en": "…" }` objects. Describe shipped app behavior; website-only layout changes do not belong in App Store What's New. Keep a release Markdown record and Chinese/English promotional text, What's New, and Review Notes in `App Store Distribution/Texts/`. Review Notes must describe reproducible app workflows and match the Release app's shortcuts and permission behavior.

Run the local helper after building:

```bash
node scripts/sync-website-release.mjs --app <path-to-built-Floatem.app>
node scripts/sync-website-release.mjs --app <path-to-built-Floatem.app> --check
```

For a separate website location, pass `--website <checkout>`. The helper rejects mismatched package, Xcode and built-bundle versions and synchronizes `website/src/content/release.json`, website `package.json`/`package-lock.json` and its README. `website/src/content/site.ts` consumes that JSON for the home and download pages. Preserve App Store URLs and minimum system requirements unless the release changes them.

When app frontend code or embedded version changes, also refresh the sandbox from the newly built `apps/frontend/dist`:

- Copy generated assets to `website/public/floatem-webview/assets`, removing only obsolete generated files.
- Copy both HTML entry points while preserving the `./bridge.js` injection before the app module. Keep the website's bridge implementation and its clipboard behavior.
- Update the hardcoded main JS/CSS references inside `website/src/components/FloatplaneDemo.tsx` and advance `WEBVIEW_REVISION` to the version/build so cached sandboxes reload.
- Verify asset references exist, the sandbox About UI shows the new version/build, rich-text Cut and Undo still work, and mobile app/dock alignment and compact height remain correct.
- Keep existing promotional screenshots and videos unless the user asks to update them.

## Publishing completion

Complete release-appropriate existing tests, app builds and website `npm run build`; run the website sample/clipboard tests if the sandbox changed. Review diffs and preserve unrelated user changes. Work on a modification branch and merge into `main` only within the user's authorization.

A user-authorized Floatem release push/publication includes synchronizing the official website in the same task: after publishing the app commit/tag/GitHub Release, push the matching website commit and verify its GitHub Pages deployment. Do not stop after pushing only `Han-chh/Floatem`, and do not ask the user to repeat website synchronization already authorized as part of the release. If a task is explicitly local-only or forbids publishing, prepare the sync locally and report it as unpushed.

Confirm the app remote `main`, version tag and release point to the intended commit, website remote `main` contains matching metadata, and deployment completed for that website commit. If an external action fails, retain the prepared work and state exactly which step remains incomplete. Distinguish GitHub publication, local signed export, App Store Connect upload and Apple approval; a GitHub release never proves App Store availability. Use the requested website release label. The website release label and App Store availability are independent.
