// Connection-layer tests. No Chrome needed: fake extensions (plain WebSocket
// clients sending the extension's Origin) talk to real server processes on a
// separate port, so this never touches a live setup on the default port.
import { spawn } from "child_process";
import { createRequire } from "module";

const require = createRequire(new URL("../server/package.json", import.meta.url));
const WebSocket = require("ws");
const PORT = 18555;
const URL_ = `ws://127.0.0.1:${PORT}`;
const EXT_ORIGIN = "chrome-extension://epjnmpnkphfbonblfmfeokijfhmjcfne";
const SERVER = new URL("../server/index.js", import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0, last = "(startup)";
const check = (label, ok, info = "") => { last = label; ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${label}${info ? "  -- " + info : ""}`); };
// This suite takes about 30 seconds. A hang must fail loudly, not wait forever.
const LIMIT_MS = 2 * 60 * 1000;
setTimeout(() => { console.log(`FAIL  suite exceeded ${LIMIT_MS / 1000}s; stuck after: "${last}"\n\nrelay: ${pass} passed, ${fail + 1} failed`); process.exit(1); }, LIMIT_MS).unref();

class McpClient {
  constructor() {
    this.log = "";
    this.p = spawn(process.execPath, [SERVER], { env: { ...process.env, BRIDGE_PORT: String(PORT) } });
    this.p.stderr.on("data", (d) => (this.log += d));
    this.buf = ""; this.waiters = new Map(); this.nextId = 0;
    this.p.stdout.on("data", (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const l = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
        try { const m = JSON.parse(l); this.waiters.get(m.id)?.(m); } catch {}
      }
    });
  }
  rpc(method, params) {
    return new Promise((res, rej) => {
      const id = ++this.nextId;
      this.waiters.set(id, res);
      this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      setTimeout(() => this.waiters.has(id) && rej(new Error(`${method} ${params?.name ?? ""} got no answer in 40s. Server log: ${this.log.trim().slice(-300)}`)), 40000).unref();
    });
  }
  async init() {
    this.initializeResult = (await this.rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "relay-test", version: "0" } })).result;
    this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    await sleep(500);
    return this;
  }
  tabContext() { return this.tool("tab_context"); }
  async tool(name, args = {}) {
    const t0 = Date.now();
    const r = await this.rpc("tools/call", { name, arguments: args });
    const txt = r.result?.content?.[0]?.text ?? "";
    const all = (r.result?.content ?? []).map((c) => c.text ?? "").join("\n");
    return { txt, all, err: !!r.result?.isError, ms: Date.now() - t0 };
  }
  kill() { this.p.kill(); }
}

class FakeExt {
  constructor(name, { reconnect = false, tabId = 1 } = {}) {
    this.name = name; this.tabId = tabId; this.reconnect = reconnect;
    this.answer = true; this.closeOnRequest = false; this.connected = false; this.got = [];
    this.current = { tabId, focused: false, focusedAt: 0 };
    this.info = { tabId, windowId: tabId, title: name, url: "https://fake:8080/projects/42", active: true, controllable: true };
  }
  connect() {
    this.ws = new WebSocket(URL_, { origin: EXT_ORIGIN });
    this.ws.on("open", () => (this.connected = true));
    this.ws.on("error", () => {});
    this.ws.on("close", () => { this.connected = false; if (this.reconnect) setTimeout(() => this.connect(), 300); });
    this.ws.on("message", (data) => {
      const m = JSON.parse(data);
      this.got.push(m.type);
      if (this.closeOnRequest) return this.ws.close();
      if (!this.answer) return;
      if (this.silentOn === m.type) return;
      if (m.type === "cdp" && this.cdpReply) return this.ws.send(JSON.stringify({ id: m.id, result: this.cdpReply(m) }));
      if (m.type === "tabs.current" && this.current === undefined) return this.ws.send(JSON.stringify({ id: m.id, error: "unknown message type tabs.current" }));
      const result = {
        "version": { version: "0.12.0", profileKey: this.name },
        "tabs.current": this.current,
        "tabs.info": this.info,
        "tabs.has": m.tabId === this.tabId,
        "tabs.create": { tabId: this.tabId * 10 },
      }[m.type] ?? { ok: true };
      this.ws.send(JSON.stringify({ id: m.id, result }));
    });
    return this;
  }
  async ready() { for (let i = 0; i < 50 && !this.connected; i++) await sleep(100); return this; }
  close() { this.reconnect = false; this.ws.close(); }
}

const rejected = (opts) => new Promise((res) => {
  const ws = new WebSocket(URL_, opts);
  ws.on("open", () => (ws.close(), res(false)));
  ws.on("error", () => res(true));
  ws.on("unexpected-response", () => res(true));
});
const selected = async (client) => { const r = await client.tabContext(); try { return JSON.parse(r.txt); } catch { return { title: "ERR: " + r.txt.slice(0, 80) }; } };
const activeName = async (client) => (await selected(client)).title;

const a = await new McpClient().init();
let b, one, two, three;
try {
  check("first server becomes primary", a.log.includes("primary"));
  const instructions = a.initializeResult?.instructions ?? "";
  check("initialize recommends a tool or API before browser automation", instructions.includes("Prefer a dedicated tool or an API over this MCP"));
  const missingGuidance = ["discrete", "out of scope", "use Browser Bridge directly"].filter((fragment) => !instructions.includes(fragment));
  check("initialize exposes coordination and direct companion guidance", missingGuidance.length === 0, missingGuidance.length ? `missing: ${missingGuidance.join(", ")}` : "");

  const none = await a.tabContext();
  check("no extension: clear error after the 12s grace period", none.err && none.txt.includes("not connected") && none.ms < 15000, `${none.ms}ms`);

  const lone = await new McpClient().init();
  const exited = new Promise((r) => lone.p.on("exit", () => r(true)));
  lone.p.stdin.end(); // what a crashed client looks like from the server's side
  check("server exits when its client goes away (no orphans)", await Promise.race([exited, sleep(3000).then(() => false)]));

  check("web page origin rejected", await rejected({ origin: "https://evil.example" }));
  check("other extension origin rejected", await rejected({ origin: "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }));
  check("no origin, no peer header rejected", await rejected({}));

  one = await new FakeExt("one").connect().ready();
  check("extension connects, primary reaches it", (await activeName(a)) === "one");
  check("discovery needs neither a list nor a debugger attachment", !one.got.includes("tabs.list") && !one.got.includes("cdp"));

  const browse = (client) => client.rpc("prompts/get", { name: "browse", arguments: { request: "describe the page" } });
  const prompts = (await a.rpc("prompts/list")).result?.prompts;
  check("browse is discoverable with one required request argument", prompts?.some((p) => p.name === "browse" && p.arguments?.length === 1 && p.arguments[0].name === "request" && p.arguments[0].required));
  const current = one.current;
  one.current = undefined;
  check("tab_context explains when the extension is too old", (await a.tabContext()).txt.includes("npm run reload"));
  check("browse explains when the extension is too old", (await browse(a)).error?.message.includes("npm run reload"));
  one.current = current;
  const info = one.info;
  one.info = { ...info, url: undefined, host: "fake:8080" };
  check("browse suggests reloading a host-only extension", (await browse(a)).error?.message.includes("npm run reload"));
  one.info = info;

  one.cdpReply = () => ({ result: { type: "number", value: 2 }, __bridgeNotices: [{ kind: "dialog", dialogType: "confirm", message: "Delete everything?", accepted: false }] });
  const noted = await a.tool("javascript_tool", { action: "javascript_exec", tabId: 1, text: "1 + 1" });
  check("extension notices reach the tool result", noted.txt === "2" && noted.all.includes('confirm dialog ("Delete everything?")') && noted.all.includes("window.confirm"), noted.all.slice(0, 120));
  one.cdpReply = () => ({ result: { type: "number", value: 2 } });
  check("a notice is delivered once", !(await a.tool("javascript_tool", { action: "javascript_exec", tabId: 1, text: "1 + 1" })).all.includes("Note:"));

  one.silentOn = "tabs.close";
  const stuck = await a.tool("tabs_close", { tabId: 1 });
  check("stuck tab close explains itself after 10s", stuck.err && stuck.txt.includes("only a person can dismiss") && stuck.ms < 13000, `${stuck.ms}ms`);
  one.silentOn = null;

  b = await new McpClient().init();
  check("second server joins as peer", b.log.includes("peer of an existing"));
  check("peer is relayed to the extension", (await activeName(b)) === "one");
  const openedTab = { tabId: 1234, url: "https://example.org/docs" };
  one.cdpReply = () => ({ result: { type: "number", value: 2 }, __bridgeNotices: [{ kind: "filechooser" }, { openedTab }] });
  const relayed = await b.tool("javascript_tool", { action: "javascript_exec", tabId: 1, text: "1 + 1" });
  check("file picker and opened tab notices survive the relay to a peer", relayed.all.includes("file picker") && relayed.all.includes(JSON.stringify({ openedTab })));
  one.cdpReply = null;

  two = await new FakeExt("two", { tabId: 2 }).connect().ready();
  await sleep(200);
  one.got = []; two.got = [];
  await b.tool("javascript_tool", { action: "javascript_exec", tabId: 2, text: "1" });
  check("a command reaches the profile that owns its tab (via a peer)", two.got.includes("cdp") && !one.got.includes("cdp"), `one=${one.got} two=${two.got}`);

  one.got = []; two.got = [];
  check("ambiguous tab_context reads neither profile's metadata", (await a.tabContext()).err && !one.got.includes("tabs.info") && !two.got.includes("tabs.info"));
  check("ambiguous browse fails without taking a screenshot", (await browse(b)).error?.message.includes("Focus the intended Chrome window") && !one.got.includes("cdp") && !two.got.includes("cdp"));
  two.current.focusedAt = 20;
  const expected = { tabId: 2, profile: "profile-2", title: "two", url: "https://fake:8080/projects/42", controllable: true };
  const ctx = await b.tabContext();
  check("peer sees only selected metadata and fetches no other titles or URLs", ctx.all === JSON.stringify(expected, null, 1) && !one.got.includes("tabs.info") && ![...one.got, ...two.got].includes("tabs.list"));
  const messages = (await browse(b)).result?.messages;
  check("browse through a peer returns just the request and last-focused tab", messages?.length === 1 &&
    messages[0].role === "user" && messages[0].content.type === "text" &&
    messages[0].content.text === "User request: describe the page\n\nCurrent tab: " + JSON.stringify(expected));
  one.current.focused = true;
  check("browse prefers the focused window to an older focus record", (await browse(a)).result?.messages[0]?.content.text ===
    "User request: describe the page\n\nCurrent tab: " + JSON.stringify({ ...expected, tabId: 1, profile: "profile-1", title: "one" }));
  check("browse never sends debugger commands to either profile", !one.got.includes("cdp") && !two.got.includes("cdp"));
  one.info.controllable = false;
  one.got = []; two.got = [];
  check("tab_context reports a restricted tab", (await selected(a)).controllable === false);
  check("browse refuses a restricted tab without substituting another", (await browse(a)).error?.message.includes("cannot control this tab") && !one.got.includes("cdp") && !two.got.includes("cdp"));
  one.info.active = false;
  check("a changed selection fails before returning metadata", (await a.tabContext()).err && (await browse(a)).error?.message.includes("changed") && !one.got.includes("cdp"));
  one.info.active = one.info.controllable = true;

  one.got = []; two.got = [];
  const made = await a.tool("tabs_create", { profile: "profile-1" });
  check("tabs_create targets the named profile", one.got.includes("tabs.create") && !two.got.includes("tabs.create") && made.txt.includes("10"), `one=${one.got} two=${two.got} ${made.txt}`);
  const bad = await a.tool("tabs_create", { profile: "profile-9" });
  check("tabs_create with an unknown profile label says so", bad.err && bad.txt.includes("profile-9"));
  const gone = await a.tool("javascript_tool", { action: "javascript_exec", tabId: 77, text: "1" });
  check("a command for a tab no profile has says so", gone.err && gone.txt.includes("No open tab has ID 77"), gone.txt.slice(0, 80));
  one.close();
  await sleep(300);
  check("a profile closes: the other keeps its label", (await selected(a)).profile === "profile-2");
  one = await new FakeExt("one", { tabId: 1 }).connect().ready();
  await sleep(300);
  one.current.focused = true;
  check("a profile that reconnects keeps its label", (await selected(a)).profile === "profile-1");
  one.close();
  await sleep(300);

  two.closeOnRequest = true;
  const dropped = await a.tabContext();
  check("extension drops mid-call: fails fast, no 30s hang", dropped.err && dropped.txt.includes("disconnected") && dropped.ms < 8000, `${dropped.ms}ms`);

  three = await new FakeExt("three", { reconnect: true, tabId: 3 }).connect().ready();
  check("extension reconnects after a drop", (await activeName(b)) === "three");

  three.answer = false;
  const inFlight = b.tabContext();
  await sleep(400);
  a.kill();
  const lost = await inFlight;
  check("primary dies mid-call: peer's call fails fast", lost.err && lost.txt.includes("primary") && lost.ms < 8000, `${lost.ms}ms: ${lost.txt.slice(0, 60)}`);

  three.answer = true;
  let took = null;
  for (let i = 0; i < 40 && took !== "three"; i++) { await sleep(500); took = await activeName(b); }
  check("peer takes over the port, extension follows", took === "three" && b.log.includes("primary"), String(took));
} catch (e) {
  console.error("SUITE ERROR:", e);
  fail++;
} finally {
  for (const x of [one, two, three]) try { x?.close(); } catch {}
  a.kill(); b?.kill();
}
console.log(`\nrelay: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
