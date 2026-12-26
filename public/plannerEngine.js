export const DEMO_STATE_VERSION = 3;
export const MIN_SLOT_HEIGHT_MM = 60;
export const PLATFORM_THICKNESS_MM = 5;
export const RACK_BOTTOM_RESERVED_MM = 400;
export const DEFAULT_RACK_GAP_MM = 470;
export const DEFAULT_SIDE_CLEARANCE_MM = 15;

export const RACK_NAMES = ["A", "B", "C", "D", "E", "F", "G", "H"];

export const DEFAULT_RACK_PROFILES = {
  small: {
    type: "small",
    label: "Small Slot (160mm)",
    plcRackSize: 1,
    width: 1600,
    height: 2000,
    depth: 260,
    slotHeight: 160,
    maxWeightKg: 40,
    sideClearanceMm: 15,
  },
  medium: {
    type: "medium",
    label: "Medium Slot (265mm)",
    plcRackSize: 2,
    width: 1600,
    height: 2000,
    depth: 260,
    slotHeight: 265,
    maxWeightKg: 60,
    sideClearanceMm: 15,
  },
  large: {
    type: "large",
    label: "Large Slot (400mm)",
    plcRackSize: 3,
    width: 1600,
    height: 2000,
    depth: 260,
    slotHeight: 400,
    maxWeightKg: 90,
    sideClearanceMm: 15,
  },
};

export function getReservedBaseHeight(rackHeight, customReservedBase) {
  if (Number.isFinite(customReservedBase) && customReservedBase >= 0) {
    return customReservedBase;
  }
  if (rackHeight <= 1200) {
    return Math.max(150, Math.round(rackHeight * 0.15));
  }
  if (rackHeight <= 1600) {
    return Math.max(250, Math.round(rackHeight * 0.2));
  }
  return RACK_BOTTOM_RESERVED_MM;
}

export function calculateRackSlots(rack) {
  const reservedBase = getReservedBaseHeight(rack.height, rack.reservedBaseHeight);
  const usableHeight = Math.max(rack.height - reservedBase, 0);
  const possibleSlots = Math.max(Math.floor(usableHeight / rack.slotHeight), 1);
  const usedHeight = possibleSlots * rack.slotHeight;
  const remainingHeight = Math.max(usableHeight - usedHeight, 0);
  return {
    reservedBase,
    possibleSlots,
    usedHeight,
    remainingHeight,
    slotVolume: rack.width * rack.depth * rack.slotHeight,
  };
}

export function getSlotFloorY(rack, slotNumber) {
  const { reservedBase, possibleSlots } = calculateRackSlots(rack);
  const clamped = Math.max(1, Math.min(possibleSlots, Math.round(Number(slotNumber) || 1)));
  const indexFromBottom = possibleSlots - clamped;
  return reservedBase + indexFromBottom * rack.slotHeight;
}

export function getPlcRackIdFromName(rackName) {
  const idx = RACK_NAMES.indexOf(String(rackName || "").trim().toUpperCase());
  return idx >= 0 ? idx + 1 : 1;
}

export function getPlcRackSizeCode(sizeCategory) {
  if (sizeCategory === "small") return 1;
  if (sizeCategory === "large") return 3;
  return 2;
}

export function getSlotRowNumber(rack, slotNumber) {
  const startRow = Number.isFinite(Number(rack.rowStartNumber)) ? Number(rack.rowStartNumber) : 11;
  const step = Number.isFinite(Number(rack.rowStep)) ? Number(rack.rowStep) : 1;
  return Math.max(1, Math.min(90, Math.round(startRow + (slotNumber - 1) * step)));
}

export function createRackFromProfile({
  id,
  name,
  sizeCategory = "medium",
  profiles = DEFAULT_RACK_PROFILES,
  index = 0,
  rackSpacing = DEFAULT_RACK_GAP_MM,
  overrides = {},
}) {
  const profile = profiles[sizeCategory] || DEFAULT_RACK_PROFILES.medium;
  const rack = {
    id: id || `rack-${name.toLowerCase()}`,
    name: String(name).toUpperCase(),
    plcRackId: Number.isInteger(Number(overrides.plcRackId)) && Number(overrides.plcRackId) > 0
      ? Number(overrides.plcRackId)
      : getPlcRackIdFromName(name),
    sizeCategory,
    width: Number(overrides.width ?? profile.width),
    height: Number(overrides.height ?? profile.height),
    depth: Number(overrides.depth ?? profile.depth),
    slotHeight: Number(overrides.slotHeight ?? profile.slotHeight),
    reservedBaseHeight: Number(overrides.reservedBaseHeight ?? getReservedBaseHeight(Number(overrides.height ?? profile.height))),
    maxWeightKg: Number(overrides.maxWeightKg ?? profile.maxWeightKg),
    sideClearanceMm: Number(overrides.sideClearanceMm ?? profile.sideClearanceMm ?? DEFAULT_SIDE_CLEARANCE_MM),
    rowStartNumber: Number(overrides.rowStartNumber ?? 11),
    rowStep: Number(overrides.rowStep ?? 1),
    isVisible: overrides.isVisible !== false,
    position: { x: 0, y: 0, z: 0 },
  };
  rack.slots = calculateRackSlots(rack);
  return rack;
}

export function normalizeRacksLayout(racks, rackSpacing = DEFAULT_RACK_GAP_MM) {
  const count = racks.length;
  return racks.map((rack, index) => {
    const stepZ = rack.depth + rackSpacing;
    const centeredOffset = ((count - 1) * stepZ) / 2;
    const slots = calculateRackSlots(rack);
    const customPlcId = Number(rack.plcRackId);
    return {
      ...rack,
      plcRackId: Number.isInteger(customPlcId) && customPlcId > 0 ? customPlcId : getPlcRackIdFromName(rack.name),
      slots,
      position: {
        x: 0,
        y: 0,
        z: index * stepZ - centeredOffset,
      },
    };
  });
}

export function createDefaultDemoState() {
  const profiles = structuredClone(DEFAULT_RACK_PROFILES);
  const commonRackOverrides = {
    width: 330,
    height: 1675,
    depth: 300,
    slotHeight: 160,
    reservedBaseHeight: 1515,
    maxWeightKg: 40,
    sideClearanceMm: 15,
    rowStartNumber: 11,
    rowStep: 1,
  };
  const racks = normalizeRacksLayout(
    [
      createRackFromProfile({
        name: "A",
        sizeCategory: "small",
        profiles,
        rackSpacing: DEFAULT_RACK_GAP_MM,
        overrides: { ...commonRackOverrides, plcRackId: 1 },
      }),
      createRackFromProfile({
        name: "B",
        sizeCategory: "small",
        profiles,
        rackSpacing: DEFAULT_RACK_GAP_MM,
        overrides: { ...commonRackOverrides, plcRackId: 3 },
      }),
    ],
    DEFAULT_RACK_GAP_MM
  );

  const products = [
    {
      id: "prod-test-1",
      sku: "SKU-01",
      name: "Test Product 100x160x108",
      category: "Small",
      sizeCategory: "auto",
      width: 100,
      length: 160,
      height: 108,
      weight: 300,
      defaultQty: 1,
    },
  ];

  const initialPreview = getRackSlotPlacementPreview(products[0], racks[0], [], 1, profiles);
  const initialPlacements = initialPreview?.canFit
    ? [buildPlacementFromPreview(products[0], initialPreview, "2026-12-22T00:00:00.000Z")]
    : [];

  return {
    version: DEMO_STATE_VERSION,
    rackSpacing: DEFAULT_RACK_GAP_MM,
    rackProfiles: profiles,
    racks,
    products,
    placements: initialPlacements,
  };
}

export function getProductSkuKey(product) {
  return [
    String(product.sku || "").trim().toLowerCase(),
    String(product.name || "").trim().toLowerCase(),
    Number(product.length),
    Number(product.width),
    Number(product.height),
  ].join("|");
}

export function getDepthCapacity(product, rackDepth) {
  if (!Number.isFinite(product.length) || product.length <= 0) return 0;
  return Math.floor(rackDepth / product.length);
}

export function getRequiredRackCategory(product, rackProfiles = DEFAULT_RACK_PROFILES) {
  if (product.sizeCategory === "small" || product.sizeCategory === "medium" || product.sizeCategory === "large") {
    return product.sizeCategory;
  }
  const ordered = [rackProfiles.small, rackProfiles.medium, rackProfiles.large].sort(
    (a, b) => a.slotHeight - b.slotHeight
  );
  for (const profile of ordered) {
    if (product.height <= profile.slotHeight) {
      return profile.type;
    }
  }
  return ordered[ordered.length - 1]?.type || "large";
}

function getLanePlacements(placements, rackId, slotNumber) {
  return placements.filter((p) => p.rackId === rackId && p.slotNumber === slotNumber);
}

function getSlotPlaceGroups(placements, rackId, slotNumber) {
  const groups = new Map();
  for (const p of getLanePlacements(placements, rackId, slotNumber)) {
    const key = p.placeId || [p.rackId, p.slotNumber, p.skuKey, Math.round(p.xStart)].join("|");
    const list = groups.get(key) || [];
    list.push(p);
    groups.set(key, list);
  }
  return [...groups.values()].map((g) => g.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || ""))));
}

function getOccupiedSegments(placements, rackId, slotNumber, sideClearance) {
  return getSlotPlaceGroups(placements, rackId, slotNumber)
    .map((group) => {
      const first = group[0];
      const w = first?.productWidth || Math.max((first?.xEnd ?? 0) - (first?.xStart ?? 0), 0);
      const start = first?.xStart ?? sideClearance;
      const end = first?.xEnd ?? start + w;
      return { start, end, width: Math.max(end - start, w) };
    })
    .sort((a, b) => a.start - b.start);
}

function findSmallestWidthGap(rackWidth, occupiedSegments, productWidth, sideClearance) {
  const minX = sideClearance;
  const maxX = Math.max(rackWidth - sideClearance, minX);
  const candidates = [];

  if (occupiedSegments.length === 0) {
    return maxX - minX >= productWidth ? { start: minX, width: maxX - minX } : null;
  }

  const first = occupiedSegments[0];
  if (first.start - minX - sideClearance >= productWidth) {
    candidates.push({ start: minX, width: first.start - minX - sideClearance });
  }

  for (let i = 0; i < occupiedSegments.length - 1; i += 1) {
    const current = occupiedSegments[i];
    const next = occupiedSegments[i + 1];
    const available = next.start - current.end - sideClearance * 2;
    if (available >= productWidth) {
      candidates.push({ start: current.end + sideClearance, width: available });
    }
  }

  const last = occupiedSegments[occupiedSegments.length - 1];
  if (maxX - last.end - sideClearance >= productWidth) {
    candidates.push({ start: last.end + sideClearance, width: maxX - last.end - sideClearance });
  }

  return candidates.sort((a, b) => a.width - b.width || a.start - b.start)[0] || null;
}

export function getRackSlotPlacementPreview(product, rack, placements, slotNumber, rackProfiles = DEFAULT_RACK_PROFILES) {
  const sideClearance = Number.isFinite(rack.sideClearanceMm) ? rack.sideClearanceMm : DEFAULT_SIDE_CLEARANCE_MM;
  const effectiveWidth = product.width + sideClearance * 2;
  const skuKey = getProductSkuKey(product);
  const depthCapacity = getDepthCapacity(product, rack.depth);
  const placeGroups = getSlotPlaceGroups(placements, rack.id, slotNumber);
  const sameSkuGroup = placeGroups.find((g) => g[0]?.skuKey === skuKey && g.length < depthCapacity);
  const occupiedSegments = getOccupiedSegments(placements, rack.id, slotNumber, sideClearance);
  const newGap = sameSkuGroup ? null : findSmallestWidthGap(rack.width, occupiedSegments, product.width, sideClearance);
  const sameSkuPlacements = sameSkuGroup || [];

  const requiredRackCategory = getRequiredRackCategory(product, rackProfiles);
  const fitsSizeCategory =
    !product.sizeCategory || product.sizeCategory === "auto"
      ? rack.sizeCategory === requiredRackCategory
      : rack.sizeCategory === product.sizeCategory;
  const fitsWidth = Boolean(sameSkuGroup || newGap);
  const fitsHeight = product.height <= rack.slotHeight;
  const fitsDepth = depthCapacity > 0;
  const hasLaneRoom = sameSkuPlacements.length < depthCapacity;

  const currentSlotWeightGrams = getLanePlacements(placements, rack.id, slotNumber).reduce(
    (sum, p) => sum + (p.productWeight || 100),
    0
  );
  const maxSlotWeightGrams = (rack.maxWeightKg || 60) * 1000;
  const fitsWeight = currentSlotWeightGrams + (product.weight || 100) <= maxSlotWeightGrams;

  const xStart = sameSkuGroup?.[0]?.xStart ?? newGap?.start ?? sideClearance;
  const xEnd = xStart + product.width;
  const yStart = 0;
  const yEnd = product.height;
  const depthIndex = sameSkuPlacements.length;
  const zStart = rack.depth - (depthIndex + 1) * product.length;
  const zEnd = zStart + product.length;

  const slotBaseY = getSlotFloorY(rack, slotNumber) + PLATFORM_THICKNESS_MM;
  const xMid = xStart + product.width / 2;
  const yMid = slotBaseY + product.height / 2;
  const zMid = zStart + product.length / 2;

  const rackCode = String(rack.name || "R").trim().charAt(0).toUpperCase();
  const placeId = sameSkuGroup?.[0]?.placeId || `${rackCode}${slotNumber}-P${Math.round(xStart)}`;
  const placementId = `${rackCode}${slotNumber}-${Math.round(xMid)}-${Math.round(yMid)}-${Math.round(zMid)}`;
  const rowNumber = getSlotRowNumber(rack, slotNumber);

  const maxXEnd = occupiedSegments.reduce((max, s) => Math.max(max, s.end), 0);
  const remainingWidth =
    maxXEnd > 0
      ? Math.max(rack.width - (maxXEnd + sideClearance), 0)
      : Math.max(rack.width - sideClearance * 2, 0);

  const customPlcId = Number(rack.plcRackId);
  const plcRackId = Number.isInteger(customPlcId) && customPlcId > 0 ? customPlcId : getPlcRackIdFromName(rack.name);

  return {
    canFit: fitsSizeCategory && fitsWidth && fitsHeight && fitsDepth && hasLaneRoom && fitsWeight,
    reasons: {
      fitsSizeCategory,
      fitsWidth,
      fitsHeight,
      fitsDepth,
      hasLaneRoom,
      fitsWeight,
    },
    rackId: rack.id,
    rackName: rack.name,
    plcRackId,
    rackSizeCategory: rack.sizeCategory,
    plcRackSize: getPlcRackSizeCode(rack.sizeCategory),
    slotNumber,
    rowNumber,
    placementId,
    placeId,
    skuKey,
    depthIndex,
    depthCapacity,
    existingQtyInLane: sameSkuPlacements.length,
    isExistingSkuLane: Boolean(sameSkuGroup),
    sideClearance,
    effectiveWidth,
    remainingWidth,
    xStart,
    xEnd,
    yStart,
    yEnd,
    zStart,
    zEnd,
    xMid,
    yMid,
    zMid,
    currentSlotWeightGrams,
    maxSlotWeightGrams,
    requiredRackCategory,
  };
}

export function findProductSlotSuggestions(product, racks, placements, rackProfiles = DEFAULT_RACK_PROFILES) {
  const list = [];
  for (const rack of racks) {
    const slots = calculateRackSlots(rack).possibleSlots;
    for (let slotNumber = 1; slotNumber <= slots; slotNumber += 1) {
      const preview = getRackSlotPlacementPreview(product, rack, placements, slotNumber, rackProfiles);
      if (preview.canFit) {
        list.push(preview);
      }
    }
  }

  return list.sort((a, b) => {
    const sameA = a.isExistingSkuLane ? 0 : 1;
    const sameB = b.isExistingSkuLane ? 0 : 1;
    if (sameA !== sameB) return sameA - sameB;

    const rackA = racks.find((r) => r.id === a.rackId);
    const rackB = racks.find((r) => r.id === b.rackId);
    const diffA = Math.abs((rackA?.slotHeight ?? 0) - product.height);
    const diffB = Math.abs((rackB?.slotHeight ?? 0) - product.height);
    if (diffA !== diffB) return diffA - diffB;

    return a.plcRackId - b.plcRackId || a.slotNumber - b.slotNumber;
  });
}

export function buildPlacementFromPreview(product, preview, createdAt = new Date().toISOString()) {
  return {
    id: preview.placementId,
    placeId: preview.placeId,
    productId: product.id,
    sku: product.sku,
    productName: product.name,
    rackId: preview.rackId,
    rackName: preview.rackName,
    slotNumber: preview.slotNumber,
    rowNumber: preview.rowNumber,
    skuKey: preview.skuKey,
    depthIndex: preview.depthIndex,
    depthCapacity: preview.depthCapacity,
    xStart: preview.xStart,
    xEnd: preview.xEnd,
    yStart: preview.yStart,
    yEnd: preview.yEnd,
    zStart: preview.zStart,
    zEnd: preview.zEnd,
    productWidth: product.width,
    productHeight: product.height,
    productLength: product.length,
    productWeight: product.weight || 100,
    leftClearance: preview.sideClearance,
    rightClearance: preview.sideClearance,
    effectiveWidth: preview.effectiveWidth,
    xMid: preview.xMid,
    yMid: preview.yMid,
    zMid: preview.zMid,
    ...(preview.manualX ? { manualX: true } : {}),
    createdAt,
  };
}

export function rebalanceAllPlacements(placements, racks) {
  const rackById = new Map(racks.map((r) => [r.id, r]));
  const slotMap = new Map();

  for (const p of placements) {
    const rack = rackById.get(p.rackId);
    if (!rack) continue;
    const slotKey = `${p.rackId}|${p.slotNumber}`;
    const laneMap = slotMap.get(slotKey) || new Map();
    const laneKey = p.placeId || p.skuKey;
    const arr = laneMap.get(laneKey) || [];
    arr.push(p);
    laneMap.set(laneKey, arr);
    slotMap.set(slotKey, laneMap);
  }

  const next = [];
  for (const laneMap of slotMap.values()) {
    const groups = [...laneMap.values()].sort((a, b) => (a[0]?.xStart ?? 0) - (b[0]?.xStart ?? 0));
    const rack = rackById.get(groups[0]?.[0]?.rackId);
    if (!rack) continue;
    const sideClearance = Number.isFinite(rack.sideClearanceMm) ? rack.sideClearanceMm : DEFAULT_SIDE_CLEARANCE_MM;
    const reservedBase = getReservedBaseHeight(rack.height, rack.reservedBaseHeight);
    let prevEnd = 0;
    let cursor = sideClearance;

    for (const group of groups) {
      const sorted = group.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
      const first = sorted[0];
      const maxStart = Math.max(rack.width - sideClearance - first.productWidth, sideClearance);
      const manualFit =
        Boolean(first.manualX) &&
        first.xStart >= prevEnd &&
        first.xStart <= Math.max(rack.width - first.productWidth, 0);
      const assignedX = manualFit
        ? first.xStart
        : first.xStart >= cursor && first.xStart <= maxStart
          ? first.xStart
          : cursor;
      prevEnd = assignedX + first.productWidth;
      cursor = prevEnd + sideClearance;
      const depthCap = Math.max(getDepthCapacity({ length: first.productLength }, rack.depth), 1);
      const items = sorted.slice(0, depthCap);
      const slotBaseY = getSlotFloorY(rack, first.slotNumber) + PLATFORM_THICKNESS_MM;

      items.forEach((item, idx) => {
        const zStart = rack.depth - (items.length - idx) * item.productLength;
        const zEnd = zStart + item.productLength;
        const xMid = assignedX + item.productWidth / 2;
        const yMid = slotBaseY + item.productHeight / 2;
        const zMid = zStart + item.productLength / 2;
        const rackCode = rack.name.charAt(0).toUpperCase();
        next.push({
          ...item,
          id: `${rackCode}${item.slotNumber}-${Math.round(xMid)}-${Math.round(yMid)}-${Math.round(zMid)}`,
          rackName: rack.name,
          rowNumber: getSlotRowNumber(rack, item.slotNumber),
          depthIndex: idx,
          depthCapacity: depthCap,
          placeId: item.placeId || `${rackCode}${item.slotNumber}-P${Math.round(assignedX)}`,
          xStart: assignedX,
          xEnd: assignedX + item.productWidth,
          zStart,
          zEnd,
          xMid,
          yMid,
          zMid,
          leftClearance: sideClearance,
          rightClearance: sideClearance,
          effectiveWidth: item.productWidth + sideClearance * 2,
        });
      });
    }
  }
  return next;
}

export function findProductBatchSlotSuggestions(
  product,
  racks,
  placements,
  rackProfiles = DEFAULT_RACK_PROFILES,
  count = 1
) {
  const total = Math.max(0, Math.round(Number(count) || 0));
  if (!product || total <= 0) return [];
  const results = [];
  let simulated = [...placements];

  for (let i = 0; i < total; i += 1) {
    const best = findProductSlotSuggestions(product, racks, simulated, rackProfiles)[0];
    if (!best) break;
    results.push({ ...best, productNumber: i + 1 });
    const created = buildPlacementFromPreview(product, best, new Date(Date.now() + i).toISOString());
    simulated = rebalanceAllPlacements([...simulated, created], racks);
  }
  return results;
}

export function findFifoPlacementBySku(placements, sku) {
  const normalizedSku = String(sku || "").trim().toLowerCase();
  if (!normalizedSku) return null;
  const matching = placements.filter(
    (p) => String(p.sku || "").trim().toLowerCase() === normalizedSku
  );
  if (matching.length === 0) return null;
  return [...matching].sort((a, b) => {
    const depthDiff = (a.depthIndex ?? 0) - (b.depthIndex ?? 0);
    if (depthDiff !== 0) return depthDiff;
    const zDiff = (a.zStart ?? 0) - (b.zStart ?? 0);
    if (zDiff !== 0) return zDiff;
    return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
  })[0];
}
