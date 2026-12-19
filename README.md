# Browser Bridge

Browser Bridge lets an AI agent use the Chrome profiles you're already signed into. Your MCP client starts a local Node.js server, and the Chrome extension connects to it over WebSocket at `127.0.0.1:17333`. The bridge requires no account or external relay.

## Setup

1. Install Node.js and Google Chrome. From the repository root, run `cd server && npm install`.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select the `extension/` folder. Repeat for each profile you want to connect.
3. Configure your MCP client to run `node` with the absolute path to `server/index.js`. For example, in Claude Code:

   ```sh
   claude mcp add -s user browser-bridge -- node /absolute/path/to/browser-bridge/server/index.js
   ```

Use a client you trust. The agent can read pages, run JavaScript, and act with your signed-in permissions. To keep your main logins separate, load the extension only in a dedicated profile. See [Access and limits](#access-and-limits).

## Start with the current page

Select a page in Chrome. In OpenCode, with the server registered as `browser-bridge`, try:

```text
/browser-bridge:browse describe the page
```

The `browse` prompt sends your request and the selected tab's metadata as text. It uses the last-focused Chrome window and leaves the tab selected. Screenshots require a separate `computer` call.

In other clients, ask the agent to call `tab_context` without arguments. It returns the same metadata: `tabId`, `profile`, `title`, `url`, and `controllable`. If Chrome can't identify the last-focused profile after a reload, focus the intended window and retry.

The `url` field includes the protocol, host, non-default port, and path, but omits credentials, query, and fragment. For example, `https://example.org:8443/projects/42?view=list#notes` becomes `https://example.org:8443/projects/42`.

## Tools

- **Tabs:** `tab_context`, `tabs_create`, `navigate`, `tabs_close`. Keep using the same `tabId` even if focus changes. Pass `profile` to `tabs_create` to choose a connected profile.
- **Reading:** `get_page_text` extracts text. `read_page` and `find` return elements from the accessibility tree. `find` matches text. Element references such as `ref_12` reset on navigation.
- **Interaction:** `form_input` sets form values. `computer` clicks, types, scrolls, and takes screenshots. Use element references or click coordinates from a screenshot at its original size.
- **Inspection:** `javascript_tool` runs JavaScript in the page. `read_console_messages` and `read_network_requests` show activity captured since the bridge attached to the tab.

## Working in Chrome

New tabs open in the background by default. Ask the agent to use `active: true` if you want to watch. The 🌉 group marks tabs the agent creates. It turns orange during activity and blue after 30 seconds of quiet or when the server disconnects.

If an interaction opens another tab, look for `Note: {"openedTab":{"tabId":456,"url":"https://example.org/docs"}}` in the result or the next page command on the source tab. Delayed popups can go unreported.

Chrome displays a debugging banner while the extension is attached. The bridge answers agent-triggered JavaScript dialogs and reports them in tool results. If the page warns about unsaved changes, `navigate` leaves you on the page. **Retrying with `force: true` or closing the tab can discard those changes.**

## Access and limits

- `tab_context` reports only the selected tab, but an agent can access any known tab ID in a connected profile, subject to Chrome's restrictions. The 🌉 group is a visual marker, not a permission boundary. The bridge has no per-site allowlist or confirmation prompts.
- The local WebSocket server checks the extension's origin to block web pages and other extensions. Local processes can impersonate the extension.
- Each client starts a server process. The first owns the connection; others relay through it and can take over when it exits. Sessions can act on the same tab concurrently.
- `read_page` and `find` cover the top-level page. Coordinate clicks can reach embedded frames. Clicking a link on a page with unsaved changes can bring the tab forward.

## Updating and testing

Run these commands from `server/`:

- `npm run reload` reloads the extension from disk in all connected profiles after an update. Start a new client session to pick up server changes.
- `npm run dev` reloads the extension as you edit it.
- `npm test` runs the relay and end-to-end suites. The latter reloads the extension and uses Chrome. Leave that window untouched during the run.

See the [testing guide](.agents/skills/test-browser-bridge/SKILL.md) for individual suites, isolated Chrome checks, and troubleshooting.
