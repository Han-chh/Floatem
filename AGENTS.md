# Floatem repository instructions

For application release/version work, read and apply [.agents/skills/floatem-release-sync/SKILL.md](.agents/skills/floatem-release-sync/SKILL.md) automatically. This includes shipped application code changes when the task also calls for actual builds, remote pushes and version publication.

Root `package.json` is the version/build source of truth. Keep the frontend package, macOS main app and helper settings and actual rebuilt artifacts aligned. A release is incomplete until its authorized website synchronization and deployment are verified.

The app repository is `Han-chh/Floatem`. The ignored `website/` directory is a separate repository, `Han-chh/Floatem-App`; commit and push each repository independently. Preserve existing website screenshots/videos unless requested. Do not commit local build artifacts or unrelated user files.

Publishing authorization in the current task takes precedence: local-only tasks stay local; authorized app releases include the corresponding website release metadata and sandbox synchronization. Do not infer App Store upload or review submission merely from a Git push request.
