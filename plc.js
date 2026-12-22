import { sendJson, readRequestBody } from "./http.js";
import { isIPv4 } from "node:net";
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
  sawBit2ZeroSinceBit6Set: false,
  pendingAck: false,
};

let queueTail = Promise.resolve();

function enqueueModbus(task) {
  const run = queueTail.then(task, task);
  queueTail = run.catch(() => {});
  return run;
}

export function isClientConnected() {
  return Boolean(state.connected && state.client.isOpen);
}

export function getStatusPayload() {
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

export function cancelAck() {
  state.pendingAck = false;
  state.sawBit2ZeroSinceBit6Set = false;
}

function closeClient() {
  cancelAck();
  state.connected = false;
  state.client.destroy(() => {});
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

  closeClient();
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
    await state.client.connectTCP(host, { port, timeout: timeoutMs });
    state.client.setID(unitId);
    state.client.setTimeout(timeoutMs);
    state.connected = true;
    state.lastLatencyMs = Number((performance.now() - t0).toFixed(2));
    return getStatusPayload();
  } catch (err) {
    state.connected = false;
    state.lastError = `TCP connection to ${host}:${port} failed. Check the Ethernet adapter, IP and port. ${err.message}`;
    closeClient();
    throw new Error(state.lastError);
  }
}

function disconnectPlc() {
  closeClient();
  state.lastError = null;
  return getStatusPayload();
}

function ensureConnected() {
  if (!isClientConnected()) {
    state.connected = false;
    throw new Error("Not connected to PLC. Click Connect first.");
  }
}

// Recheck the local operator lock before every frame of multi-step commands.
let activeSession = null;
function writeClient() {
  if (activeSession && !activeSession.canWrite()) {
    throw new Error("PLC writes locked. Verify the machine state before continuing.");
  }
  return state.client;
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
  await writeClient().writeRegister(addr4015, nextVal);
  if (bit === 6) state.pendingAck = value && (!activeSession || activeSession.canWrite());
  return nextVal;
}

async function syncBit6WithBit2(raw4015) {
  const bit2On = Boolean((raw4015 >> 2) & 1);
  const bit6On = Boolean((raw4015 >> 6) & 1);
  // Never acknowledge a command left by another controller or a previous connection.
  if (!bit6On) cancelAck();
  if (!state.pendingAck) return { raw4015, bit6ClearedByBit2: false };
  if (!bit2On) {
    state.sawBit2ZeroSinceBit6Set = true;
  }
  if (bit2On && bit6On && state.sawBit2ZeroSinceBit6Set) {
    const next4015 = raw4015 & ~(1 << 6);
    const addr4015 = toProtocolAddress(4015, state.offsetMode);
    cancelAck();
    await writeClient().writeRegister(addr4015, next4015);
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
        await writeClient().writeRegister(startProtoAddr + i, rawValues[i] & 0xffff);
      }
    } else {
      await writeClient().writeRegisters(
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

  if (plcAddress === 4015) cancelAck();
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

  if (prepared.some(item => item.plcAddress === 4015)) cancelAck();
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
          await writeClient().writeRegister(run.startProto + i, vals[i]);
        }
      } else {
        await writeClient().writeRegisters(run.startProto, vals);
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
        await writeClient().writeRegister(writeAddr + j, sent[j]);
      }
    } else {
      await writeClient().writeRegisters(writeAddr, sent);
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

// One connection per process. Validate and authorize again at execution time so
// queued requests cannot outlive a session, disconnect or write lock.
const reads = new Map([
  ["GET /api/status", getStatusPayload],
  ["GET /api/read-all", readAllRegisters],
  ["POST /api/read-custom", readCustomAddresses],
  ["POST /api/config", configure],
  ["POST /api/connect", connectPlc],
  ["POST /api/disconnect", disconnectPlc],
]);
const writes = new Map([
  ["POST /api/write-custom", writeCustomAddresses],
  ["POST /api/write-fields", writeStructuredFields],
  ["POST /api/write-register", writeSingleField],
  ["POST /api/write-health", writeSoftwareHealthy],
  ["POST /api/write-bit", writeCommandBit],
  ["POST /api/loopback-test", runLoopbackTest],
]);

function configure(body) {
  if (body.offsetMode && body.offsetMode !== state.offsetMode) {
    cancelAck();
    state.offsetMode = normalizeOffsetMode(body.offsetMode);
  }
  if ([1, 10, 100].includes(Number(body.floatScale))) state.floatScale = Number(body.floatScale);
  if (["fc06", "fc16"].includes(body.writeMode)) state.writeMode = body.writeMode;
  return getStatusPayload();
}

export function isLanTarget(host) {
  if (!isIPv4(host)) return false;
  const [a, b] = host.split(".").map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32)
    || (a === 169 && b === 254) || host === "127.0.0.1";
}

export function resetPlc() {
  cancelAck();
  return enqueueModbus(disconnectPlc);
}

export async function handlePlcRequest(req, res, pathname, session = null) {
  const route = req.method + " " + pathname;
  const operation = reads.get(route) || writes.get(route);
  if (!operation) return sendJson(res, 404, { error: "Unknown PLC operation." });
  const body = req.method === "POST" ? await readRequestBody(req) : {};
  const isWrite = writes.has(route);
  function respond(code, data) {
    if (session) res.setHeader("X-PLC-Writes", session.canWrite() ? "enabled" : "locked");
    sendJson(res, code, data);
  }
  const locked = () => respond(403, { error: "Read-only. To authorize writes for this connection, type ENABLE in the bridge window." });
  if (session && isWrite && !session.canWrite()) return locked();

  return enqueueModbus(async () => {
    if (res.destroyed) return;
    if (session) {
      if (!session.valid()) return respond(401, { error: "Pair the bridge again." });
      if (operation === connectPlc && !isLanTarget(body?.host)) {
        return respond(400, { error: "Enter the PLC's private IPv4 address on this laptop's network." });
      }
      if (operation === connectPlc || operation === disconnectPlc ||
          (operation === configure && body?.offsetMode && body.offsetMode !== state.offsetMode)) {
        session.lock();
      }
      if (isWrite && !session.canWrite()) return locked();
      if (!session.canWrite()) cancelAck();
    }
    activeSession = session;
    try {
      const result = await operation(body);
      if (operation === connectPlc) session?.onConnect(result);
      return respond(200, result);
    } catch (err) {
      let message = err.message || "PLC request failed.";
      const isRead = operation === readAllRegisters || operation === readCustomAddresses;
      if (isRead && /timed? ?out/i.test(message)) {
        message = `TCP opened, but Modbus unit ${state.unitId} did not reply. Check the unit ID, Modbus TCP settings and address base.`;
      }
      if (isRead || isWrite) state.lastError = message;
      if (isRead || isWrite || !isClientConnected()) session?.lock();
      return respond(400, { error: message, status: getStatusPayload() });
    } finally {
      activeSession = null;
    }
  });
}
