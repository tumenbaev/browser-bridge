# Working on Browser Bridge

`CLAUDE.md` links here. These instructions cover changes to this repository.

## Implementation

- Keep tool logic in `server/index.js`, with one `tool(...)` per tool. Use `extension/background.js` for Chrome commands, per-tab state, and events that need an immediate response.
- Reuse existing helpers and simplify the result after each change. Group test hooks under “the extension itself” and explain what each checks.
- Keep tool names and inputs compatible with Claude for Chrome. Implement them independently. Never copy, cite, or commit material from `reference/`.
- When changing the extension, bump `extension/manifest.json` and keep `server/package.json` and its lockfile in sync.

## Browser safety

- Preserve the user's active tab and window unless they explicitly request foreground work.
- Apply the native UI guards to every input path. Synthetic input must never open Chrome menus, native select popups, or file pickers.
- Handle agent-triggered dialogs promptly. Check for unsaved changes before navigating and respect the user's choice to discard them.

## Verification

- Use the [test-browser-bridge skill](.agents/skills/test-browser-bridge/SKILL.md) for testing, extension reloads, and diagnostics.
- Reproduce each bug before fixing it and verify the same steps afterward. Use real Chrome with the extension loaded for browser behavior.
- Turn manual findings into regression checks that assert observable effects. Run `npm test` from `server/` before committing.

## Writing

- Describe current behavior and actionable steps. Prefer positive phrasing, address the reader as “you,” and explain unfamiliar acronyms.
- Explain non-obvious constraints next to the relevant code. Keep history in Git and update the testing skill when procedures change.
- Commit and push separately. Omit attribution lines from commits.
