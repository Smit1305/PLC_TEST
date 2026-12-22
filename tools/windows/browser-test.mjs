// Run from the repository root after building the Windows archive.
import { chromium } from "playwright-core";
import { once } from "node:events";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { simulator } from "../../test/simulator.js";
import { SITE } from "../../bridge.js";

const plc = await simulator();
const launcher = spawn("tools/windows/build/PLC-Bridge.exe", [], {
  windowsHide: true, stdio: ["pipe", "pipe", "inherit"],
});
const code = new Promise((resolve, reject) => {
  launcher.stdout.on("data", chunk => {
    const digits = String(chunk).match(/Pairing code: (\d{8})/);
    if (digits) resolve(digits[1]);
  });
  launcher.on("exit", () => reject(new Error("PLC Bridge exited before pairing.")));
});
const local = "http://127.0.0.1:43862";
const child = spawn(process.execPath, ["server.js"], {
  env: { ...process.env, PORT: "43862", HOST: "127.0.0.1", RENDER: "" },
  windowsHide: true, stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  await once(child.stdout, "data");
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 830 } });
  await context.grantPermissions(["local-network-access"], { origin: SITE });
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  const errors = [];
  page.on("pageerror", err => { console.error(err.message); errors.push(err.message); });
  page.on("console", msg => { if (msg.type() === "error") console.log(msg.text().slice(0, 240)); });
  const cloudCalls = [];
  // Exercise HTTPS and cross-origin loopback using the local copy of the pages.
  await context.route(SITE + "/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/api/")) cloudCalls.push(path);
    const response = await context.request.get(local + path);
    await route.fulfill({ response });
  });
  const waitText = (id, value) => page.waitForFunction(([id, value]) =>
    document.getElementById(id)?.textContent.includes(value), [id, value]);
  await page.goto(SITE);
  await page.locator("#pairCode").fill(await code);
  await page.screenshot({ path: "tools/windows/build/start.png", mask: [page.locator("#pairCode")] });
  await page.click("#pairBridge");
  await waitText("bridgeStatus", "Paired");
  await page.fill("#plcHost", plc.target.host);
  await page.fill("#plcPort", String(plc.target.port));
  await page.fill("#unitId", String(plc.target.unitId));
  await page.click("#btnConnect");
  await waitText("lastSyncText", "Last read");
  assert.deepEqual(plc.writes, []);
  await page.screenshot({ path: "tools/windows/build/paired.png" });
  console.log("Browser paired and read initial register status.");
  await page.fill("#raw4015Input", "5");
  assert.ok(await page.isDisabled("#btnWrite4015Raw"));
  assert.deepEqual(plc.writes, []);
  launcher.stdin.write("ENABLE\n");
  await waitText("bridgeStatus", "Writes enabled");
  await page.click("#btnWrite4015Raw");
  await waitText("okBox", "Write OK");
  assert.equal(plc.words[4015], 5);
  launcher.stdin.write("LOCK\n");
  await waitText("bridgeStatus", "Read only");
  await page.click("a[href='/positions']");
  await waitText("connText", "Connected");
  await waitText("plcBitsStrip", "4015=5");
  assert.equal(await page.inputValue("#unitId"), "7");
  await page.click("a[href='/demo']");
  await waitText("connText", "Connected");
  await waitText("plcBitsStrip", "4015=5");
  console.log("Read and write lock verified across all three pages.");
  await page.click("#btnDisconnect");
  await waitText("connText", "Disconnected");
  await page.click("#forgetBridge");
  await page.locator("#pairCode").waitFor({ state: "visible" });
  assert.deepEqual(cloudCalls, []);
  assert.deepEqual(errors, []);
  await page.goto(local);
  assert.equal(await page.locator("#pairCode").count(), 0);
  await page.fill("#plcHost", plc.target.host);
  await page.fill("#plcPort", String(plc.target.port));
  await page.fill("#unitId", "7");
  await page.click("#btnConnect");
  await waitText("lastSyncText", "Last read");
  await page.click("#btnDisconnect");
  await waitText("connText", "Disconnected");
  console.log("Local console also works. No PLC requests went to the cloud.");
} finally {
  await browser?.close();
  launcher.kill();
  child.kill();
  await plc.close();
}
