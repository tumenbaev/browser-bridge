// Reload the unpacked extension from disk, without visiting chrome://extensions.
//   node scripts/reload-extension.mjs           reload once
//   node scripts/reload-extension.mjs --watch   reload whenever extension/ changes
// Talks to the extension through a running Browser Bridge server, or starts one
// for the duration if no agent session has one up.
import { spawn } from "child_process";
import { watch } from "fs";
import { createRequire } from "module";

const require = createRequire(new URL("../server/package.json", import.meta.url));
const WebSocket = require("ws");
const PORT = Number(process.env.BRIDGE_PORT ?? 17333);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function send(msg) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { headers: { "x-bridge-peer": "1" } });
    ws.on("open", () => ws.send(JSON.stringify({ id: 1, ...msg })));
    ws.on("message", (d) => { const m = JSON.parse(d); ws.close(); m.error ? rej(new Error(m.error)) : res(m.result); });
    ws.on("error", rej);
  });
}
const versions = () => send({ type: "version", broadcast: true }).then((rs) => rs.map((r) => r.version), () => []);

let own = null;
if (!(await send({ type: "ping" }).then(() => true, (e) => e.code !== "ECONNREFUSED"))) {
  own = spawn(process.execPath, [new URL("../server/index.js", import.meta.url).pathname], { stdio: ["pipe", "ignore", "ignore"] });
  process.on("exit", () => own.kill());
}

async function reload() {
  let v = [];
  for (let i = 0; i < 40 && !v.length; i++) { v = await versions(); if (!v.length) await sleep(1000); }
  if (!v.length) throw new Error("extension not reachable: is Chrome running with Browser Bridge loaded (version 0.6.0 or newer)?");
  const count = v.length;
  await send({ type: "reload", broadcast: true });
  await sleep(1500);
  v = [];
  for (let i = 0; i < 40 && v.length < count; i++) { v = await versions(); if (v.length < count) await sleep(500); }
  if (v.length < count) throw new Error("Not all profiles reconnected after reload.");
  console.log(`reloaded: extension ${v.join(", ")}`);
}

await reload();
if (!process.argv.includes("--watch")) process.exit(0);

console.log("watching extension/ for changes (ctrl+c to stop)");
let timer = null;
watch(new URL("../extension/", import.meta.url).pathname, { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(() => reload().catch((e) => console.error(e.message)), 300);
});
