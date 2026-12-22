export const PLC_BASE_ADDRESS = 4001;
export const PLC_REGISTER_COUNT = 15; // 4001..4015

export const PICKUP_RACK_OPTIONS = [
  { label: "A", value: 1 },
  { label: "B", value: 2 },
  { label: "C", value: 3 },
  { label: "D", value: 4 },
  { label: "E", value: 5 },
  { label: "F", value: 6 },
  { label: "G", value: 7 },
  { label: "H", value: 8 },
  { label: "I1 (Input 1)", value: 101 },
  { label: "I2 (Input 2)", value: 102 },
];

export const DROP_RACK_OPTIONS = [
  { label: "A", value: 1 },
  { label: "B", value: 2 },
  { label: "C", value: 3 },
  { label: "D", value: 4 },
  { label: "E", value: 5 },
  { label: "F", value: 6 },
  { label: "G", value: 7 },
  { label: "H", value: 8 },
  { label: "O1 (Output 1)", value: 111 },
  { label: "O2 (Output 2)", value: 112 },
];

export const RACK_SIZE_OPTIONS = [
  { label: "1 - A (Small)", value: 1 },
  { label: "2 - B (Medium)", value: 2 },
  { label: "3 - C (Large)", value: 3 },
];

export const COMMAND_BITS = [
  { bit: 0, key: "robotReady", label: "Robot Ready", direction: "PLC -> Software" },
  { bit: 1, key: "robotHoming", label: "Robot Homing", direction: "PLC -> Software" },
  { bit: 2, key: "getMoveData", label: "Get Move Data", direction: "PLC -> Software" },
  { bit: 3, key: "robotBusy", label: "Robot Busy", direction: "PLC -> Software" },
  { bit: 4, key: "robotFaulted", label: "Robot Faulted", direction: "PLC -> Software" },
  { bit: 5, key: "softwareHealthy", label: "Software Healthy", direction: "Software -> PLC" },
  { bit: 6, key: "bit6", label: "Data Sent (Auto)", direction: "Software -> PLC" },
  { bit: 7, key: "bit7", label: "Bit 7", direction: "Spare" },
  { bit: 8, key: "bit8", label: "Bit 8", direction: "Spare" },
  { bit: 9, key: "bit9", label: "Bit 9", direction: "Spare" },
  { bit: 10, key: "bit10", label: "Bit 10", direction: "Spare" },
  { bit: 11, key: "bit11", label: "Bit 11", direction: "Spare" },
  { bit: 12, key: "bit12", label: "Bit 12", direction: "Spare" },
  { bit: 13, key: "bit13", label: "Bit 13", direction: "Spare" },
  { bit: 14, key: "bit14", label: "Bit 14", direction: "Spare" },
  { bit: 15, key: "bit15", label: "Bit 15", direction: "Spare" },
];

export const REGISTER_DEFINITIONS = [
  {
    plcAddress: 4001,
    key: "pickupRackId",
    section: "Pickup Location",
    variable: "Rack ID (A-H, I1, I2)",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "1..8, 101, 102",
    remark: "'I' Stands for Input Location",
    min: 1,
    max: 102,
    options: PICKUP_RACK_OPTIONS,
  },
  {
    plcAddress: 4002,
    key: "pickupRowZ",
    section: "Pickup Location",
    variable: "Rack Row Number (Z)",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "11 to 90",
    remark: 'Not considered in "I1 & I2"',
    min: 11,
    max: 90,
  },
  {
    plcAddress: 4003,
    key: "pickupStartDistanceY",
    section: "Pickup Location",
    variable: "Start Distance from 0mm (Y)",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "0 to 1600",
    remark: 'Not considered in "I1 & I2"',
    min: 0,
    max: 1600,
    step: 1,
  },
  {
    plcAddress: 4004,
    key: "dropRackId",
    section: "Drop Location",
    variable: "Rack ID (A-H, O1, O2)",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "1..8, 111, 112",
    remark: "'O' Stands for Output Location",
    min: 1,
    max: 112,
    options: DROP_RACK_OPTIONS,
  },
  {
    plcAddress: 4005,
    key: "dropRow",
    section: "Drop Location",
    variable: "Rack Row Number",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "11 to 90",
    remark: 'Not considered in "O1 & O2"',
    min: 11,
    max: 90,
  },
  {
    plcAddress: 4006,
    key: "dropStartDistance",
    section: "Drop Location",
    variable: "Start Distance from 0mm",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "0 to 1600",
    remark: 'Not considered in "O1 & O2"',
    min: 0,
    max: 1600,
    step: 1,
  },
  {
    plcAddress: 4007,
    key: "productWidth",
    section: "Product & Rack",
    variable: "Product Width",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "0 to 240",
    remark: "",
    min: 0,
    max: 240,
    step: 1,
  },
  {
    plcAddress: 4008,
    key: "productLength",
    section: "Product & Rack",
    variable: "Product Length",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "0 to 240",
    remark: "",
    min: 0,
    max: 240,
    step: 1,
  },
  {
    plcAddress: 4009,
    key: "qtyOfProduct",
    section: "Product & Rack",
    variable: "Qty of Product",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "1 to 5",
    remark: "",
    min: 1,
    max: 5,
  },
  {
    plcAddress: 4010,
    key: "rackSize",
    section: "Product & Rack",
    variable: "Rack Size",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "1 to 3",
    remark: "A(Small)=1, B(Medium)=2, C(Large)=3",
    min: 1,
    max: 3,
    options: RACK_SIZE_OPTIONS,
  },
  {
    plcAddress: 4011,
    key: "existingQuantity",
    section: "Product & Rack",
    variable: "Existing Quantity",
    direction: "Software -> PLC",
    dataType: "Integer",
    rangeText: "1 to 20",
    remark: "",
    min: 1,
    max: 20,
  },
  {
    plcAddress: 4012,
    key: "spare4012",
    section: "Spare Data",
    variable: "Spare Data Register 4012",
    direction: "Test / Spare",
    dataType: "Integer",
    rangeText: "0 to 65535 (<10000 for test)",
    remark: "Loopback test register 12 -> 1",
    min: 0,
    max: 65535,
  },
  {
    plcAddress: 4013,
    key: "spare4013",
    section: "Spare Data",
    variable: "Spare Data Register 4013",
    direction: "Test / Spare",
    dataType: "Integer",
    rangeText: "0 to 65535 (<10000 for test)",
    remark: "Loopback test register 13 -> 2",
    min: 0,
    max: 65535,
  },
  {
    plcAddress: 4014,
    key: "spare4014",
    section: "Spare Data",
    variable: "Spare Data Register 4014",
    direction: "Test / Spare",
    dataType: "Integer",
    rangeText: "0 to 65535 (<10000 for test)",
    remark: "Loopback test register 14 -> 3",
    min: 0,
    max: 65535,
  },
  {
    plcAddress: 4015,
    key: "commandFeedback",
    section: "Command / Feedback",
    variable: "Command / Feedback Register",
    direction: "Bidirectional (Bitfield)",
    dataType: "Integer to Bit",
    rangeText: "0-255 (Bit 0..15)",
    remark: "Bits 0-4 from PLC, Bit 5 Software Healthy to PLC",
    min: 0,
    max: 65535,
  },
];

/**
 * Converts a 4xxxx PLC address (4001..4015) to a Modbus protocol offset.
 * - "one-based": 4001 -> 0, 4012 -> 11, 4015 -> 14
 * - "zero-based": 4001 -> 1, 4012 -> 12, 4015 -> 15
 * - "literal": 4001 -> 4001, 4012 -> 4012, 4015 -> 4015
 */
export function toProtocolAddress(plcAddress, offsetMode = "one-based") {
  if (offsetMode === "literal") {
    return plcAddress; // 4001..4015
  }
  const index1Based = plcAddress - 4000; // 1..15
  if (offsetMode === "zero-based") {
    return index1Based; // 1..15
  }
  return index1Based - 1; // 0..14
}

export function encodeRegisterValue(def, value, floatScale = 10) {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value for ${def.plcAddress} (${def.variable})`);
  }
  const scaled = def.dataType === "Floating" ? Math.round(num * floatScale) : Math.round(num);
  if (scaled < 0 || scaled > 65535) {
    throw new Error(
      `Encoded value ${scaled} for ${def.plcAddress} (${def.variable}) exceeds 16-bit uint16 (0..65535). Try a smaller Float Scale.`
    );
  }
  return scaled;
}

export function decodeRegisterValue(def, rawValue, floatScale = 10) {
  const raw = Number(rawValue) & 0xffff;
  if (def.dataType === "Floating") {
    return Number((raw / floatScale).toFixed(floatScale === 100 ? 2 : floatScale === 10 ? 1 : 0));
  }
  return raw;
}

export function decodeCommandBits(raw4015) {
  const value = Number(raw4015) & 0xffff;
  const bits = {};
  for (const item of COMMAND_BITS) {
    bits[item.key] = Boolean((value >> item.bit) & 1);
  }
  const allBits = [];
  for (let i = 0; i < 16; i += 1) {
    allBits.push((value >> i) & 1);
  }
  return {
    raw: value,
    hex: `0x${value.toString(16).toUpperCase().padStart(4, "0")}`,
    binary: value.toString(2).padStart(16, "0"),
    bits,
    allBits,
  };
}

export function formatRackIdLabel(value, isDrop = false) {
  const list = isDrop ? DROP_RACK_OPTIONS : PICKUP_RACK_OPTIONS;
  const found = list.find((o) => o.value === Number(value));
  return found ? found.label : String(value);
}

export function formatRackSizeLabel(value) {
  const found = RACK_SIZE_OPTIONS.find((o) => o.value === Number(value));
  return found ? found.label : String(value);
}
