---
name: harness-self-update
description: Build and test this checkout of the local Apple Silicon DeepSeek Harness app, then update the installed copy when requested. Use for self-updates from either Harness Dev or the installed app.
---

# Update Harness on this Mac

Work from the repository root. Finish the requested edits and test the affected feature first. For UI work, use Harness Dev and native computer use if available. Keep screenshots and credentials local unless the user approved sharing them. Save work and finish other edits before starting the build.

Run `export PATH="$PWD/../runtime/bin:/opt/homebrew/bin:$PATH"` in the same shell as each command if using the adjacent Mac runtime. The checkout needs its installed pnpm dependencies and Xcode.

- For a test build, run `pnpm run update:local --background`.
- When the user asks to install or update this Mac, run `pnpm run update:local --background --install`. This requests a normal quit of the installed app after tests. When running inside that app, let the user know it will reopen and finish your turn before the restart. Respect any cancellation.
- Read `pnpm run update:local --status` and match the worker PID to the job. Report installation only after the phase is `Installed`. The receipt identifies the previous bundle. A background process starting does not mean it passed.

Do not run concurrent builds, force quit the app, replace a failed candidate manually, or publish to GitHub or Homebrew as part of this local update. Review the local build log if a gate fails. Fix the cause and rerun the same command.
