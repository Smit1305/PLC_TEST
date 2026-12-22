import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import ModbusRTU from "modbus-serial";
import {
  PLC_BASE_ADDRESS,
  PLC_REGISTER_COUNT,
  REGISTER_DEFINITIONS,
  decodeCommandBits,
  decodeRegisterValue,
  encodeRegisterValue,
  toProtocolAddress,
} from "./registerMap.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");
const THREE_DIR = path.join(__dirname, "node_modules", "three");
const DEMO_STATE_FILE = path.join(__dirname, "demo-state.json");
const POSITIONS_STATE_FILE = path.join(__dirname, "positions-state.json");
const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 4000);

const state = {
  client: new ModbusRTU(),
  connected: false,
  host: "192.168.1.10",
  port: 502,
  unitId: 1,
  offsetMode: "literal", // "literal" (4001->4001) | "one-based" (4001->0) | "zero-based" (4001->1)
  floatScale: 1, // all fields use integer 1:1
  writeMode: "fc16", // "fc16" | "fc06"
  timeoutMs: 2000,
  lastError: null,
  lastLatencyMs: null,
  sawBit2ZeroSinceBit6Set: true,
};

let queueTail = Promise.resolve();

function enqueueModbus(task) {
  const run = queueTail.then(task, task);
  queueTail = run.catch(() => {});
  return run;
}

function isClientConnected() {
  return Boolean(state.connected && state.client.isOpen);
}

function getStatusPayload() {
  return {
    connected: isClientConnected(),
    host: state.host,
    port: state.port,
    unitId: state.unitId,
    offsetMode: state.offsetMode,
    floatScale: state.floatScale,
    writeMode: state.writeMode,
    timeoutMs: state.timeoutMs,
    lastError: state.lastError,
    lastLatencyMs: state.lastLatencyMs,
  };
}

function safeCloseClient() {
  return new Promise((resolve) => {
    try {
      if (state.client.isOpen) {
        state.client.close(() => resolve());
      } else {
        resolve();
      }
    } catch {
      resolve();
    }
  });
}

function normalizeOffsetMode(mode) {
  if (mode === "zero-based" || mode === "literal" || mode === "one-based") {
    return mode;
  }
  return "literal";
}

async function connectPlc(config = {}) {
  const host = String(config.host ?? state.host).trim();
  const port = Number(config.port ?? state.port);
  const unitId = Number(config.unitId ?? state.unitId);
  const offsetMode = normalizeOffsetMode(config.offsetMode);
  const floatScale = [1, 10, 100].includes(Number(config.floatScale)) ? Number(config.floatScale) : state.floatScale;
  const writeMode = config.writeMode === "fc06" ? "fc06" : "fc16";
  const timeoutMs = Math.max(300, Math.min(10000, Number(config.timeoutMs ?? state.timeoutMs) || 2000));

  if (!host) {
    throw new Error("PLC IP address is required.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Valid TCP port (1-65535) is required.");
  }
  if (!Number.isInteger(unitId) || unitId < 0 || unitId > 255) {
    throw new Error("Valid Unit ID (0-255) is required.");
  }

  await safeCloseClient();
  state.connected = false;
  state.client = new ModbusRTU();
  state.host = host;
  state.port = port;
  state.unitId = unitId;
  state.offsetMode = offsetMode;
  state.floatScale = floatScale;
  state.writeMode = writeMode;
  state.timeoutMs = timeoutMs;
  state.lastError = null;

  const t0 = performance.now();
  try {
    state.client.setTimeout(timeoutMs);
    await state.client.connectTCP(host, { port });
    state.client.setID(unitId);
    state.client.setTimeout(timeoutMs);
    state.connected = true;
    state.sawBit2ZeroSinceBit6Set = true;
    state.lastLatencyMs = Number((performance.now() - t0).toFixed(2));
    return getStatusPayload();
  } catch (err) {
    state.connected = false;
    state.lastError = err?.message || "Failed to connect to PLC.";
    await safeCloseClient();
    throw new Error(state.lastError);
  }
}

async function disconnectPlc() {
  await safeCloseClient();
  state.connected = false;
  state.lastError = null;
  return getStatusPayload();
}

function ensureConnected() {
  if (!isClientConnected()) {
    state.connected = false;
    throw new Error("Not connected to PLC. Click Connect first.");
  }
}

async function setBitOn4015(bit, value, { preserveOtherBits = true, clearBit2 = false } = {}) {
  const addr4015 = toProtocolAddress(4015, state.offsetMode);
  let baseVal = 0;
  if (preserveOtherBits) {
    const current = await state.client.readHoldingRegisters(addr4015, 1);
    baseVal = Number(current.data[0] ?? 0) & 0xffff;
  }
  let nextVal = (value ? baseVal | (1 << bit) : baseVal & ~(1 << bit)) & 0xffff;
  if (bit === 6 && value) {
    if (clearBit2) {
      nextVal &= ~(1 << 2);
      state.sawBit2ZeroSinceBit6Set = true;
    } else {
      state.sawBit2ZeroSinceBit6Set = !Boolean((baseVal >> 2) & 1);
    }
  }
  await state.client.writeRegister(addr4015, nextVal);
  return nextVal;
}

async function syncBit6WithBit2(raw4015) {
  const bit2On = Boolean((raw4015 >> 2) & 1);
  const bit6On = Boolean((raw4015 >> 6) & 1);
  if (!bit2On) {
    state.sawBit2ZeroSinceBit6Set = true;
  }
  if (bit2On && bit6On && state.sawBit2ZeroSinceBit6Set) {
    const next4015 = raw4015 & ~(1 << 6);
    const addr4015 = toProtocolAddress(4015, state.offsetMode);
    await state.client.writeRegister(addr4015, next4015);
    state.sawBit2ZeroSinceBit6Set = false;
    return { raw4015: next4015, bit6ClearedByBit2: true };
  }
  return { raw4015, bit6ClearedByBit2: false };
}

async function readAllRegisters() {
  ensureConnected();
  const startProtoAddr = toProtocolAddress(PLC_BASE_ADDRESS, state.offsetMode);
  const t0 = performance.now();
  try {
    const res = await state.client.readHoldingRegisters(startProtoAddr, PLC_REGISTER_COUNT);
    const durationMs = Number((performance.now() - t0).toFixed(2));
    state.lastLatencyMs = durationMs;
    state.lastError = null;

    const rawValues = Array.from(res.data).map((v) => Number(v) & 0xffff);
    const synced = await syncBit6WithBit2(rawValues[14] ?? 0);
    rawValues[14] = synced.raw4015;

    const registers = REGISTER_DEFINITIONS.map((def, idx) => {
      const rawValue = rawValues[idx] ?? 0;
      return {
        plcAddress: def.plcAddress,
        protocolAddress: toProtocolAddress(def.plcAddress, state.offsetMode),
        key: def.key,
        section: def.section,
        variable: def.variable,
        direction: def.direction,
        dataType: def.dataType,
        rawValue,
        decodedValue: decodeRegisterValue(def, rawValue, state.floatScale),
      };
    });

    const raw4015 = rawValues[14] ?? 0;
    return {
      durationMs,
      timestamp: new Date().toISOString(),
      offsetMode: state.offsetMode,
      floatScale: state.floatScale,
      bit6ClearedByBit2: synced.bit6ClearedByBit2,
      rawValues,
      registers,
      commandFeedback: decodeCommandBits(raw4015),
    };
  } catch (err) {
    state.lastError = err?.message || "Read failed.";
    if (!state.client.isOpen) state.connected = false;
    throw new Error(state.lastError);
  }
}

async function writeContiguousRegisters(startPlcAddress, rawValues, modeOverride) {
  ensureConnected();
  const mode = modeOverride || state.writeMode;
  const startProtoAddr = toProtocolAddress(startPlcAddress, state.offsetMode);
  const t0 = performance.now();
  try {
    if (mode === "fc06" || rawValues.length === 1) {
      for (let i = 0; i < rawValues.length; i += 1) {
        await state.client.writeRegister(startProtoAddr + i, rawValues[i] & 0xffff);
      }
    } else {
      await state.client.writeRegisters(
        startProtoAddr,
        rawValues.map((v) => v & 0xffff)
      );
    }
    const durationMs = Number((performance.now() - t0).toFixed(2));
    state.lastLatencyMs = durationMs;
    state.lastError = null;
    return {
      durationMs,
      functionCode: mode === "fc06" || rawValues.length === 1 ? "FC06" : "FC16",
      startPlcAddress,
      startProtocolAddress: startProtoAddr,
      writtenRawValues: rawValues.map((v) => v & 0xffff),
    };
  } catch (err) {
    state.lastError = err?.message || "Write failed.";
    if (!state.client.isOpen) state.connected = false;
    throw new Error(state.lastError);
  }
}

async function writeStructuredFields(payload) {
  ensureConnected();
  const includeSpare = Boolean(payload.includeSpare);
  const maxAddress = includeSpare ? 4014 : 4011;
  const defs = REGISTER_DEFINITIONS.filter((d) => d.plcAddress >= 4001 && d.plcAddress <= maxAddress);
  const rawValues = defs.map((def) => {
    const val = payload.values?.[def.key] ?? payload.values?.[String(def.plcAddress)] ?? 0;
    return encodeRegisterValue(def, val, state.floatScale);
  });

  const writeResult = await writeContiguousRegisters(4001, rawValues, payload.writeMode);
  if (payload.triggerBit6 !== false) {
    await setBitOn4015(6, true);
  }
  const readResult = payload.verifyAfterWrite ? await readAllRegisters() : null;
  return { writeResult, readResult };
}

async function writeSingleField(payload) {
  ensureConnected();
  const plcAddress = Number(payload.plcAddress);
  const def = REGISTER_DEFINITIONS.find((d) => d.plcAddress === plcAddress);
  if (!def) {
    throw new Error(`Unknown PLC address: ${plcAddress}`);
  }
  const rawValue = payload.isRaw
    ? Math.max(0, Math.min(65535, Math.round(Number(payload.value))))
    : encodeRegisterValue(def, payload.value, state.floatScale);

  const writeResult = await writeContiguousRegisters(plcAddress, [rawValue], "fc06");
  if (plcAddress !== 4015 && payload.triggerBit6 !== false) {
    await setBitOn4015(6, true);
  }
  return { plcAddress, rawValue, writeResult };
}

async function writeCommandBit(payload) {
  ensureConnected();
  const bit = Number(payload.bit);
  if (!Number.isInteger(bit) || bit < 0 || bit > 15) {
    throw new Error("Bit index must be an integer between 0 and 15.");
  }
  const value = Boolean(payload.value);
  const preserveOtherBits = payload.preserveOtherBits !== false;

  const t0 = performance.now();
  try {
    const nextVal = await setBitOn4015(bit, value, { preserveOtherBits });
    const durationMs = Number((performance.now() - t0).toFixed(2));
    state.lastLatencyMs = durationMs;
    state.lastError = null;
    const readBack = await readAllRegisters();
    return {
      bit,
      value,
      durationMs,
      writtenValue: nextVal,
      commandFeedback: readBack.commandFeedback,
      readResult: readBack,
    };
  } catch (err) {
    state.lastError = err?.message || `Failed updating Bit ${bit} on 4015.`;
    if (!state.client.isOpen) state.connected = false;
    throw new Error(state.lastError);
  }
}

async function writeSoftwareHealthy(payload) {
  return writeCommandBit({
    bit: 5,
    value: Boolean(payload.healthy),
    preserveOtherBits: payload.preserveOtherBits !== false,
  });
}

function resolveCustomAddr(addr, respectOffsetMode = true) {
  const n = Math.round(Number(addr));
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    throw new Error(`Invalid PLC register address: ${addr}`);
  }
  if (respectOffsetMode && n >= 4001) {
    return toProtocolAddress(n, state.offsetMode);
  }
  return n;
}

function toSigned16(raw) {
  const u = Number(raw) & 0xffff;
  return u >= 0x8000 ? u - 0x10000 : u;
}

async function readCustomAddresses(payload) {
  ensureConnected();
  const addresses = Array.isArray(payload.addresses) ? payload.addresses.map((a) => Math.round(Number(a))) : [];
  const respectOffsetMode = payload.respectOffsetMode !== false;
  const unique = [...new Set(addresses)].filter((n) => Number.isInteger(n) && n >= 0 && n <= 65535).sort((a, b) => a - b);
  if (unique.length === 0) {
    return { durationMs: 0, valuesByAddress: {} };
  }

  const mapped = unique.map((addr) => ({
    plcAddress: addr,
    protoAddress: resolveCustomAddr(addr, respectOffsetMode),
  }));

  // Group into contiguous protocol-address runs (max 100 registers per FC03 call)
  const runs = [];
  for (const item of mapped) {
    const lastRun = runs[runs.length - 1];
    if (lastRun && item.protoAddress === lastRun.endProto + 1 && lastRun.items.length < 100) {
      lastRun.endProto = item.protoAddress;
      lastRun.items.push(item);
    } else {
      runs.push({ startProto: item.protoAddress, endProto: item.protoAddress, items: [item] });
    }
  }

  const t0 = performance.now();
  const valuesByAddress = {};
  try {
    for (const run of runs) {
      const count = run.endProto - run.startProto + 1;
      const res = await state.client.readHoldingRegisters(run.startProto, count);
      run.items.forEach((item, idx) => {
        const raw = Number(res.data[idx] ?? 0) & 0xffff;
        valuesByAddress[String(item.plcAddress)] = {
          plcAddress: item.plcAddress,
          protocolAddress: item.protoAddress,
          raw,
          signed: toSigned16(raw),
        };
      });
    }
    const durationMs = Number((performance.now() - t0).toFixed(2));
    state.lastLatencyMs = durationMs;
    state.lastError = null;
    return { durationMs, timestamp: new Date().toISOString(), valuesByAddress };
  } catch (err) {
    state.lastError = err?.message || "Custom read failed.";
    if (!state.client.isOpen) state.connected = false;
    throw new Error(state.lastError);
  }
}

async function writeCustomAddresses(payload) {
  ensureConnected();
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    throw new Error("No register values provided to write.");
  }
  const respectOffsetMode = payload.respectOffsetMode !== false;
  const mode = payload.writeMode || state.writeMode;

  const prepared = items.map((item) => {
    const plcAddress = Math.round(Number(item.address));
    const protoAddress = resolveCustomAddr(plcAddress, respectOffsetMode);
    const num = Math.round(Number(item.value));
    if (!Number.isFinite(num) || num < -32768 || num > 65535) {
      throw new Error(`Value ${item.value} for address ${plcAddress} must be between -32768 and 65535.`);
    }
    const raw = num & 0xffff;
    return { plcAddress, protoAddress, raw };
  });

  prepared.sort((a, b) => a.protoAddress - b.protoAddress);
  const runs = [];
  for (const item of prepared) {
    const lastRun = runs[runs.length - 1];
    if (lastRun && item.protoAddress === lastRun.endProto + 1 && lastRun.items.length < 100) {
      lastRun.endProto = item.protoAddress;
      lastRun.items.push(item);
    } else {
      runs.push({ startProto: item.protoAddress, endProto: item.protoAddress, items: [item] });
    }
  }

  const t0 = performance.now();
  try {
    for (const run of runs) {
      const vals = run.items.map((x) => x.raw);
      if (mode === "fc06" || vals.length === 1) {
        for (let i = 0; i < vals.length; i += 1) {
          await state.client.writeRegister(run.startProto + i, vals[i]);
        }
      } else {
        await state.client.writeRegisters(run.startProto, vals);
      }
    }
    if (!prepared.some((x) => x.plcAddress === 4015) && payload.triggerBit6 !== false) {
      await setBitOn4015(6, true, { clearBit2: Boolean(payload.clearBit2OnSend) });
    }
    const durationMs = Number((performance.now() - t0).toFixed(2));
    state.lastLatencyMs = durationMs;
    state.lastError = null;
    const readResult = payload.verifyAfterWrite
      ? await readCustomAddresses({ addresses: prepared.map((x) => x.plcAddress), respectOffsetMode })
      : null;
    const status4015 = await readAllRegisters();
    return {
      durationMs,
      written: prepared,
      readResult,
      commandFeedback: status4015.commandFeedback,
      bit6ClearedByBit2: status4015.bit6ClearedByBit2,
    };
  } catch (err) {
    state.lastError = err?.message || "Custom write failed.";
    if (!state.client.isOpen) state.connected = false;
    throw new Error(state.lastError);
  }
}

async function runLoopbackTest(payload) {
  ensureConnected();
  const cycles = Math.max(1, Math.min(200, Number(payload.cycles ?? 1) || 1));
  const baseValues = [
    Number(payload.r4012 ?? 1234),
    Number(payload.r4013 ?? 5678),
    Number(payload.r4014 ?? 9012),
  ];

  for (const val of baseValues) {
    if (!Number.isInteger(val) || val < 0 || val >= 10000) {
      throw new Error("Loopback test values for 4012, 4013, 4014 must be integers between 0 and 9999.");
    }
  }

  const writeAddr = toProtocolAddress(4012, state.offsetMode);
  const readAddr = toProtocolAddress(4001, state.offsetMode);
  const latencies = [];
  let matches = 0;
  let mismatches = 0;
  let lastSent = baseValues;
  let lastRead = [0, 0, 0];

  for (let i = 0; i < cycles; i += 1) {
    const sent =
      cycles === 1
        ? baseValues
        : baseValues.map((v) => (v + i) % 10000);

    const t0 = performance.now();
    if (state.writeMode === "fc06") {
      for (let j = 0; j < 3; j += 1) {
        await state.client.writeRegister(writeAddr + j, sent[j]);
      }
    } else {
      await state.client.writeRegisters(writeAddr, sent);
    }
    const res = await state.client.readHoldingRegisters(readAddr, 3);
    const dt = Number((performance.now() - t0).toFixed(2));
    latencies.push(dt);

    const got = Array.from(res.data).slice(0, 3).map((v) => Number(v) & 0xffff);
    lastSent = sent;
    lastRead = got;

    if (got[0] === sent[0] && got[1] === sent[1] && got[2] === sent[2]) {
      matches += 1;
    } else {
      mismatches += 1;
    }
  }

  const totalMs = latencies.reduce((sum, x) => sum + x, 0);
  const avgMs = Number((totalMs / latencies.length).toFixed(2));
  const minMs = Math.min(...latencies);
  const maxMs = Math.max(...latencies);
  const opsPerSec = totalMs > 0 ? Number(((cycles / totalMs) * 1000).toFixed(1)) : 0;

  state.lastLatencyMs = avgMs;
  state.lastError = null;

  return {
    cycles,
    passed: mismatches === 0,
    matches,
    mismatches,
    lastSent,
    lastRead,
    comparison: [
      { writePlc: 4012, readPlc: 4001, sent: lastSent[0], read: lastRead[0], match: lastSent[0] === lastRead[0] },
      { writePlc: 4013, readPlc: 4002, sent: lastSent[1], read: lastRead[1], match: lastSent[1] === lastRead[1] },
      { writePlc: 4014, readPlc: 4003, sent: lastSent[2], read: lastRead[2], match: lastSent[2] === lastRead[2] },
    ],
    timing: {
      totalMs: Number(totalMs.toFixed(2)),
      minMs,
      avgMs,
      maxMs,
      cyclesPerSec: opsPerSec,
    },
  };
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Private-Network": "true",
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    ...CORS_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error("Request body too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

function serveStaticFile(res, filePath, contentType) {
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  try {
    if (req.method === "GET" && pathname === "/") {
      return serveStaticFile(res, path.join(PUBLIC_DIR, "index.html"), "text/html; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/demo") {
      return serveStaticFile(res, path.join(PUBLIC_DIR, "demo.html"), "text/html; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/positions") {
      return serveStaticFile(res, path.join(PUBLIC_DIR, "positions.html"), "text/html; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/registerMap.js") {
      return serveStaticFile(res, path.join(__dirname, "registerMap.js"), "application/javascript; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/plannerEngine.js") {
      return serveStaticFile(res, path.join(PUBLIC_DIR, "plannerEngine.js"), "application/javascript; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/rack3d.js") {
      return serveStaticFile(res, path.join(PUBLIC_DIR, "rack3d.js"), "application/javascript; charset=utf-8");
    }
    if (req.method === "GET" && pathname.startsWith("/vendor/three/")) {
      const rel = pathname.slice("/vendor/three/".length);
      const resolved = path.resolve(THREE_DIR, rel);
      if (!resolved.startsWith(THREE_DIR + path.sep)) {
        return sendJson(res, 403, { error: "Forbidden." });
      }
      const ext = path.extname(resolved);
      const mime =
        ext === ".js" || ext === ".mjs"
          ? "application/javascript; charset=utf-8"
          : ext === ".json"
            ? "application/json; charset=utf-8"
            : "application/octet-stream";
      return serveStaticFile(res, resolved, mime);
    }

    if (req.method === "GET" && pathname === "/api/demo-state") {
      if (!fs.existsSync(DEMO_STATE_FILE)) {
        return sendJson(res, 200, { state: null });
      }
      const raw = fs.readFileSync(DEMO_STATE_FILE, "utf8");
      return sendJson(res, 200, { state: JSON.parse(raw) });
    }

    if (req.method === "PUT" && pathname === "/api/demo-state") {
      const body = await readRequestBody(req);
      fs.writeFileSync(DEMO_STATE_FILE, JSON.stringify(body.state ?? body, null, 2), "utf8");
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && pathname === "/api/positions-state") {
      if (!fs.existsSync(POSITIONS_STATE_FILE)) {
        return sendJson(res, 200, { state: null });
      }
      const raw = fs.readFileSync(POSITIONS_STATE_FILE, "utf8");
      return sendJson(res, 200, { state: JSON.parse(raw) });
    }

    if (req.method === "PUT" && pathname === "/api/positions-state") {
      const body = await readRequestBody(req);
      fs.writeFileSync(POSITIONS_STATE_FILE, JSON.stringify(body.state ?? body, null, 2), "utf8");
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && pathname === "/api/read-custom") {
      const body = await readRequestBody(req);
      const data = await enqueueModbus(() => readCustomAddresses(body));
      return sendJson(res, 200, data);
    }

    if (req.method === "POST" && pathname === "/api/write-custom") {
      const body = await readRequestBody(req);
      const data = await enqueueModbus(() => writeCustomAddresses(body));
      return sendJson(res, 200, data);
    }

    if (req.method === "GET" && pathname === "/api/status") {
      return sendJson(res, 200, getStatusPayload());
    }

    if (req.method === "POST" && pathname === "/api/config") {
      const body = await readRequestBody(req);
      if (body.offsetMode === "zero-based" || body.offsetMode === "one-based" || body.offsetMode === "literal") {
        state.offsetMode = body.offsetMode;
      }
      if ([1, 10, 100].includes(Number(body.floatScale))) {
        state.floatScale = Number(body.floatScale);
      }
      if (body.writeMode === "fc06" || body.writeMode === "fc16") {
        state.writeMode = body.writeMode;
      }
      return sendJson(res, 200, getStatusPayload());
    }

    if (req.method === "POST" && pathname === "/api/connect") {
      const body = await readRequestBody(req);
      const status = await enqueueModbus(() => connectPlc(body));
      return sendJson(res, 200, status);
    }

    if (req.method === "POST" && pathname === "/api/disconnect") {
      const status = await enqueueModbus(() => disconnectPlc());
      return sendJson(res, 200, status);
    }

    if (req.method === "GET" && pathname === "/api/read-all") {
      const data = await enqueueModbus(() => readAllRegisters());
      return sendJson(res, 200, data);
    }

    if (req.method === "POST" && pathname === "/api/write-fields") {
      const body = await readRequestBody(req);
      const data = await enqueueModbus(() => writeStructuredFields(body));
      return sendJson(res, 200, data);
    }

    if (req.method === "POST" && pathname === "/api/write-register") {
      const body = await readRequestBody(req);
      const data = await enqueueModbus(() => writeSingleField(body));
      return sendJson(res, 200, data);
    }

    if (req.method === "POST" && pathname === "/api/write-health") {
      const body = await readRequestBody(req);
      const data = await enqueueModbus(() => writeSoftwareHealthy(body));
      return sendJson(res, 200, data);
    }

    if (req.method === "POST" && pathname === "/api/write-bit") {
      const body = await readRequestBody(req);
      const data = await enqueueModbus(() => writeCommandBit(body));
      return sendJson(res, 200, data);
    }

    if (req.method === "POST" && pathname === "/api/loopback-test") {
      const body = await readRequestBody(req);
      const data = await enqueueModbus(() => runLoopbackTest(body));
      return sendJson(res, 200, data);
    }

    return sendJson(res, 404, { error: "API route not found." });
  } catch (err) {
    return sendJson(res, 400, {
      error: err?.message || "Request failed.",
      status: getStatusPayload(),
    });
  }
});

function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const info of entries || []) {
      if (info.family === "IPv4" && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

server.listen(PORT, HOST, () => {
  console.log(`PLC_TEST bridge running locally: http://localhost:${PORT}`);
  const lanUrls = getLanUrls(PORT);
  if (lanUrls.length > 0) {
    console.log(`Accessible from any browser on your router/LAN:`);
    for (const u of lanUrls) {
      console.log(`  -> ${u}`);
    }
  }
});
