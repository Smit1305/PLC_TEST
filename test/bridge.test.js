import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createBridge, SITE } from "../bridge.js";
import { isLanTarget } from "../plc.js";
import { simulator } from "./simulator.js";

test("only local IPv4 targets", () => {
  for (const host of ["10.0.0.1", "172.31.1.1", "192.168.250.2", "127.0.0.1"]) assert.ok(isLanTarget(host));
  for (const host of ["example.org", "8.8.8.8", "172.32.1.1", "0.0.0.0", "192.168.0.999"]) assert.ok(!isLanTarget(host));
});

test("bridge authentication, Modbus and operator controls", async (t) => {
  const plc = await simulator();
  let code;
  const { server, command } = createBridge(line => {
    const match = line.match(/Pairing code: (\d{8})/);
    if (match) code = match[1];
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.close();
    await plc.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  let token;
  async function call(path, body, expected = 200, origin = SITE) {
    const headers = { origin, "Content-Type": "application/json" };
    if (token) headers.authorization = "Bearer " + token;
    const res = await fetch(base + path, {
      headers, method: body ? "POST" : "GET", body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, expected, path + " " + (data.error || ""));
    return data;
  }

  const preflight = await fetch(base + "/pair", { method: "OPTIONS", headers: { origin: SITE } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), SITE);
  await call("/pair", { code }, 403, "https://other.example");
  await call("/api/status", undefined, 401);
  await call("/pair", { code: "invalid" }, 400);
  token = (await call("/pair", { code })).token;
  assert.ok(token);
  await call("/pair", { code }, 409);
  await call("/api/connect", { host: "example.com" }, 400);
  await call("/api/connect", { ...plc.target, unitId: 8 });
  assert.match((await call("/api/read-all", undefined, 400)).error, /Modbus unit 8/);
  assert.equal((await call("/api/connect", plc.target)).connected, true);
  const read = await call("/api/read-all");
  assert.equal(read.rawValues[0], 123);
  assert.equal(read.rawValues[14], 68);
  const custom = await call("/api/read-custom", { addresses: [4001, 4015] });
  assert.equal(custom.valuesByAddress["4001"].raw, 123);
  for (const action of ["write-bit", "write-register", "write-fields", "write-health", "write-custom", "loopback-test"]) {
    await call("/api/" + action, {}, 403);
  }
  assert.equal(plc.writes.length, 0);
  command("ENABLE");
  await call("/api/read-all");
  assert.equal(plc.writes.length, 0);
  await call("/api/write-register", { plcAddress: 4001, value: 234, triggerBit6: false });
  assert.equal(plc.words[4001], 234);
  plc.words[4015] = 0;
  await call("/api/write-bit", { bit: 6, value: true });
  plc.words[4015] |= 4;
  assert.equal((await call("/api/read-all")).bit6ClearedByBit2, true);
  assert.equal(plc.words[4015], 4);
  command("LOCK");
  await call("/api/write-bit", { bit: 5 }, 403);
  command("ENABLE");
  await call("/api/disconnect", {});
  await call("/api/connect", plc.target);
  await call("/api/write-bit", { bit: 5 }, 403);
  await call("/unpair", {});
  await call("/api/status", undefined, 401);
  for (let i = 0; i < 5; i++) await call("/pair", { code: "wrong" }, 400);
  await call("/pair", { code }, 409);
  command("PAIR");
  token = (await call("/pair", { code })).token;
  assert.equal((await call("/api/status")).connected, false);
});

test("Render serves pages and rejects cloud PLC and state requests", async t => {
  const child = spawn(process.execPath, ["server.js"], {
    env: { ...process.env, PORT: "43861", HOST: "127.0.0.1", RENDER: "true" },
    windowsHide: true, stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => child.kill());
  await once(child.stdout, "data");
  for (const path of ["/", "/demo", "/positions", "/plcClient.js", "/bridge.css"]) {
    const res = await fetch("http://127.0.0.1:43861" + path);
    assert.equal(res.status, 200);
    if (!path.includes(".")) assert.match(await res.text(), /plcClient.js/);
  }
  for (const path of ["status", "connect", "write-register", "demo-state", "positions-state"]) {
    const res = await fetch("http://127.0.0.1:43861/api/" + path, {
      method: path === "connect" || path.startsWith("write") ? "POST" : "GET",
      headers: { "X-PLC-Console": "1" },
    });
    assert.equal(res.status, 403);
  }
});
