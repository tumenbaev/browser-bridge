---
name: test-browser-bridge
description: Verify Browser Bridge changes, reproduce Chrome issues, diagnose extension errors, and test the browse prompt in isolation.
---

# Test Browser Bridge

Run commands from `server/` after `npm install`. Choose the smallest suite that reproduces the issue. Run `npm test` for both suites before committing.

## Choose a suite

- `npm run test:relay` exercises real server processes with simulated extensions on port 18555. Use it for routing, reconnection, profiles, and MCP messages. It needs no browser.
- `npm run test:e2e` drives Chrome against [the local fixture](../../../test/test-page.html). Open a Chrome window with the unpacked extension loaded. The suite reloads every connected profile. Leave the window untouched while it checks focus, input, navigation, and extension health.
- For changes to selected-tab discovery or the `browse` prompt, also run the [isolated `browse` check](#use-a-disposable-chrome-profile). It captures the selected tab, so use a disposable profile.

Keep port 18444 free for the fixture and 18445 closed for connection-failure checks. Run the Chrome checks one at a time.

## Reproduce and verify

1. Turn the reproduction into a failing check in [relay.mjs](../../../test/relay.mjs) or [e2e.mjs](../../../test/e2e.mjs). For browser behavior, reproduce it in Chrome with the extension loaded.
2. Assert the effect: read back page state, inspect recorded events, decode screenshot pixels, or count native windows. Keep the user's tab selected and track every test tab for cleanup.
3. Repeat the same check after the fix. Report any skipped scenarios and what remains unverified.

Relay usually takes about 30 seconds. End-to-end checks take about 25 seconds as a peer or 45 seconds as the primary server. If progress stalls, investigate the last reported check. The suites stop after 2 and 3 minutes respectively.

## Diagnose extension failures

- Run `npm run reload` and compare the reported versions with `extension/manifest.json`. Use `npm run dev` for automatic reloads. If the worker fails to start, fix the startup error and reload once at `chrome://extensions`.
- For errors reported at `chrome://extensions`, use the `raw` helper in `e2e.mjs`. Enable `console.watch`, clear `diagnostics`, reproduce the issue, then read `diagnostics` again. Check `errors` for worker failures and `console` for errors Chrome logged. Disable the mirror in `finally`.
- If the suite stalls after “extension reachable,” check that Developer mode is on in the test profile. Chrome can load the extension over the debugging pipe but fail to reload it from disk.

## Use a disposable Chrome profile

Create a temporary directory with a fresh profile and a copy of `extension/`. In the copy's `background.js`, point `SERVER` at `127.0.0.1:18338`. Use the same free port for `BRIDGE_PORT`.

Launch the installed Google Chrome with `--headless=new --user-data-dir=<temporary-profile> --remote-debugging-pipe --enable-unsafe-extension-debugging`. Load the copy by sending `Extensions.loadUnpacked` over the Chrome DevTools Protocol pipe with its absolute `path`. The startup order depends on the check:

- **Selected tab:** Start `BRIDGE_PORT=18338 npm run test:e2e -- --browse-only` first. During startup, launch Chrome at `http://127.0.0.1:18444/projects/42?browse-fixture#private` and load the copy. Keep the fixture selected. Verify that `browse` returns one text message, a separate screenshot returns the fixture's pixels, and the selected tab and foreground app stay unchanged.
- **Full suite:** Launch Chrome first. Enable **Developer mode** at `chrome://extensions` in the disposable profile before loading the copy. Leave a blank tab selected and run `BRIDGE_PORT=18338 npm run test:e2e`. Owning the port lets the suite test disconnects, which it skips when another session owns the connection.

In `finally`, close the disposable Chrome process and remove the temporary directory, including after failures.

## Coverage limits

The regular suite preserves the user's window, so it skips foreground tab creation and startup with all windows closed. Native window counts and foreground app checks require macOS. The local fixture doesn't cover real sites, worker suspension, or popups outside the activity window.
