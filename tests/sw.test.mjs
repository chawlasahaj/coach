import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SRC = fs.readFileSync(new URL("../web/sw.js", import.meta.url), "utf8");
const BASE = "https://coach.example/";

// sw.js in a sandbox: a server whose files can change, one cache store, one open page.
function load(server) {
  const store = new Map(); // cache name → Map(url → body)
  const handlers = {};
  const posted = [];
  const abs = (u) => new URL(typeof u === "string" ? u : u.url, BASE).href.split("?")[0];
  const res = (body) => new Response(body, { status: 200 });
  const caches = {
    open: async (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name);
      return {
        match: async (req) => (m.has(abs(req)) ? res(m.get(abs(req))) : undefined),
        put: async (req, r) => m.set(abs(req), await r.text()),
        addAll: async (urls) => urls.forEach((u) => m.set(abs(u), server[abs(u)] ?? "")),
      };
    },
    keys: async () => [...store.keys()],
    delete: async (k) => store.delete(k),
  };
  const self = {
    location: new URL(BASE),
    registration: { scope: BASE },
    addEventListener: (t, f) => (handlers[t] = f),
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve(), matchAll: async () => [{ postMessage: (m) => posted.push(m.type) }] },
  };
  const fetch = async (req) => res(server[abs(req)] ?? "");
  vm.runInNewContext(SRC, { self, caches, fetch, Request, Response, URL, Promise, console });
  const run = async (type, data) => {
    const waits = [];
    let answer;
    handlers[type]({ data, request: data, waitUntil: (p) => waits.push(p), respondWith: (p) => (answer = p) });
    await Promise.all(waits);
    if (answer) await (await answer).text();
    await new Promise((r) => setTimeout(r, 20)); // the background refresh
  };
  return { run, posted, server };
}

const shell = () => Object.fromEntries(["", "app.js", "logic.js", "styles.css"].map((f) => [BASE + f, `v1 ${f}`]));

test("a changed app file is served from cache once, then the page is told", async () => {
  const sw = load(shell());
  await sw.run("install");
  await sw.run("activate");
  await sw.run("fetch", new Request(BASE + "app.js"));
  assert.equal(sw.posted.length, 0, "nothing new, nothing said");
  sw.server[BASE + "app.js"] = "v2 app.js";
  await sw.run("fetch", new Request(BASE + "app.js"));
  assert.deepEqual(sw.posted, ["wt-updated"]);
});

test("a page that asks gets told when any app file changed", async () => {
  const sw = load(shell());
  await sw.run("install");
  await sw.run("activate");
  await sw.run("message", { type: "wt-check" });
  assert.equal(sw.posted.length, 0);
  sw.server[BASE + "logic.js"] = "v2 logic.js";
  await sw.run("message", { type: "wt-check" });
  assert.deepEqual(sw.posted, ["wt-updated"]);
  await sw.run("message", { type: "wt-check" });
  assert.equal(sw.posted.length, 1, "once the cache has it, there's nothing new");
});
