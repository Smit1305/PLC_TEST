import http from "node:http";
import { randomBytes, randomInt } from "node:crypto";
import { readRequestBody, sendJson } from "./http.js";
import { cancelAck, handlePlcRequest, isClientConnected, resetPlc } from "./plc.js";

export const SITE = "https://plc-test-three.vercel.app";
export const BRIDGE_PORT = 47631;
const IDLE_LIMIT = 30 * 60_000;
const CODE_LIMIT = 5 * 60_000;

export function createBridge(log = console.log) {
  let code;
  let issued;
  let attempts;
  let token;
  let lastUse;
  let unlocked = false;
  let generation = 0;

  function lock() {
    generation++;
    if (unlocked) log("Writes locked.");
    unlocked = false;
    cancelAck();
  }

  function renew() {
    lock();
    token = null;
    resetPlc();
    code = String(randomInt(100000000)).padStart(8, "0");
    issued = Date.now();
    attempts = 0;
    log("\nPairing code: " + code + "   (one use, valid for 5 minutes)");
  }

  function command(line) {
    switch (line.trim().toUpperCase()) {
      case "PAIR":
        renew();
        break;
      case "ENABLE":
        if (token && isClientConnected() && Date.now() - lastUse < IDLE_LIMIT) {
          unlocked = true;
          log("Writes enabled for the current PLC. Type LOCK to return to read-only.");
        } else {
          log("Pair the browser and connect to the PLC first.");
        }
        break;
      case "LOCK":
        lock();
        log("Read-only. Commands already sent to the PLC cannot be cancelled here.");
        break;
      default:
        log("PAIR disconnects and issues a new code. ENABLE allows writes. LOCK blocks writes.");
    }
  }

  const server = http.createServer(async (req, res) => {
    if (req.headers.host !== "127.0.0.1:" + server.address().port || req.headers.origin !== SITE) {
      return sendJson(res, 403, { error: "Open " + SITE + " on this PC." });
    }
    res.setHeader("Access-Control-Allow-Origin", SITE);
    res.setHeader("Access-Control-Expose-Headers", "X-PLC-Writes");
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Private-Network": "true",
        "Access-Control-Max-Age": "600",
      });
      return res.end();
    }
    try {
      if (req.method === "POST" && req.url === "/pair") {
        const input = await readRequestBody(req);
        if (!code || Date.now() - issued >= CODE_LIMIT || attempts >= 5) {
          return sendJson(res, 409, { error: "Type PAIR and press Enter in the bridge window for a new code." });
        }
        if (input?.code !== code) {
          attempts++;
          return sendJson(res, 400, { error: "Incorrect pairing code. Check the bridge window." });
        }
        code = null;
        lastUse = Date.now();
        token = randomBytes(32).toString("base64url");
        log("Paired. Choose the PLC IP, port and unit ID in the website, then click Connect.");
        return sendJson(res, 200, { token });
      }
      const current = token;
      const requestGeneration = generation;
      const valid = () => current && current === token && Date.now() - lastUse < IDLE_LIMIT;
      if (!valid() || req.headers.authorization !== "Bearer " + current) {
        return sendJson(res, 401, { error: "Session ended. Type PAIR in the bridge window and enter the new code here." });
      }
      lastUse = Date.now();
      if (req.method === "POST" && req.url === "/unpair") {
        renew();
        return sendJson(res, 200, { ok: true });
      }
      await handlePlcRequest(req, res, req.url, {
        valid,
        lock,
        canWrite: () => valid() && requestGeneration === generation && unlocked && isClientConnected(),
        onConnect: ({ host, port, unitId, offsetMode }) => {
          log(`Connected to ${host}:${port}  |  Unit ${unitId}  |  ${offsetMode}  |  READ ONLY`);
          log("Only if the machine is safe and you are authorized, type ENABLE and press Enter to allow writes.");
        },
      });
    } catch (err) {
      if (!res.headersSent) sendJson(res, 400, { error: err.message });
    }
  });
  server.on("listening", renew);
  const timer = setInterval(() => {
    if (token && Date.now() - lastUse >= IDLE_LIMIT) {
      log("Session timed out.");
      renew();
    }
  }, 10000);
  timer.unref();
  server.on("close", () => {
    clearInterval(timer);
    token = null;
    lock();
    resetPlc();
  });
  return { server, command };
}
