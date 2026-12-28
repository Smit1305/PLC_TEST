import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  PLATFORM_THICKNESS_MM,
  calculateRackSlots,
  getReservedBaseHeight,
  getSlotFloorY,
  getSlotRowNumber,
} from "/plannerEngine.js";

export const MM_TO_SCENE = 1 / 1600;
const POST_SIZE = 24 * MM_TO_SCENE;
const BEAM_SIZE = 14 * MM_TO_SCENE;
const PLATFORM_THICKNESS = PLATFORM_THICKNESS_MM * MM_TO_SCENE;
const PRODUCT_OUTLINE_PADDING = 2 * MM_TO_SCENE;

export function createRackViewport3D(containerEl, overlayEl, { onSelectRack, onSelectPlacement } = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#ffffff");
  scene.fog = new THREE.Fog("#ffffff", 9, 18);

  const camera = new THREE.PerspectiveCamera(
    45,
    Math.max(containerEl.clientWidth, 1) / Math.max(containerEl.clientHeight, 1),
    0.1,
    100
  );
  camera.position.set(4.2, 3.2, 4.6);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(Math.max(containerEl.clientWidth, 1), Math.max(containerEl.clientHeight, 1));
  containerEl.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 1.2;
  controls.maxDistance = 8.5;

  const ambient = new THREE.AmbientLight(0xffffff, 0.85);
  const dirLight = new THREE.DirectionalLight(0xffffff, 1.65);
  dirLight.position.set(4, 6, 3);
  const pointLight = new THREE.PointLight(0xbae6fd, 0.45);
  pointLight.position.set(-4, 3, -3);
  scene.add(ambient, dirLight, pointLight);

  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const pickTargets = [];
  const labelAnchors = [];
  let currentRacks = [];
  let currentPreset = "isometric";
  let hasFittedInitial = false;

  function addBox(parent, pos, size, color, opacity = 1) {
    const geom = new THREE.BoxGeometry(size[0], size[1], size[2]);
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.42,
      metalness: 0.08,
      transparent: opacity < 1,
      opacity,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    parent.add(mesh);
    return mesh;
  }

  function addWireframeBox(parent, pos, size, color, opacity = 0.6) {
    const geom = new THREE.BoxGeometry(size[0], size[1], size[2]);
    const mat = new THREE.MeshBasicMaterial({
      color,
      wireframe: true,
      transparent: true,
      opacity,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    parent.add(mesh);
    return mesh;
  }

  function registerLabel(worldVec, html, className = "") {
    const el = document.createElement("div");
    el.className = `scene-label ${className}`;
    el.innerHTML = html;
    overlayEl.appendChild(el);
    labelAnchors.push({ worldVec, el });
  }

  function clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if (child.children && child.children.length > 0) {
        clearGroup(child);
      }
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
  }

  function getSceneMetrics(racks) {
    if (!racks || racks.length === 0) {
      return { center: new THREE.Vector3(0, 0.8, 0), distance: 4.5 };
    }
    const minZ = Math.min(...racks.map((r) => r.position.z - r.depth / 2));
    const maxZ = Math.max(...racks.map((r) => r.position.z + r.depth / 2));
    const maxH = Math.max(...racks.map((r) => r.height));
    const maxW = Math.max(...racks.map((r) => r.width));
    const maxD = Math.max(...racks.map((r) => r.depth));
    const center = new THREE.Vector3(0, (maxH * MM_TO_SCENE) / 2, ((minZ + maxZ) / 2) * MM_TO_SCENE);
    const widest = Math.max(maxW, maxH, maxD, maxZ - minZ) * MM_TO_SCENE;
    return { center, distance: Math.max(3.1, widest * 1.45) };
  }

  function applyCameraPreset(preset = "isometric") {
    currentPreset = preset;
    const visible = currentRacks.filter((r) => r.isVisible !== false);
    const { center, distance } = getSceneMetrics(visible.length > 0 ? visible : currentRacks);
    const positions = {
      isometric: new THREE.Vector3(center.x + distance, center.y + distance * 0.72, center.z + distance),
      front: new THREE.Vector3(center.x, center.y + distance * 0.25, center.z + distance),
      side: new THREE.Vector3(center.x + distance, center.y + distance * 0.25, center.z),
      top: new THREE.Vector3(center.x, center.y + distance, center.z + 0.001),
      reset: new THREE.Vector3(center.x + distance, center.y + distance * 0.72, center.z + distance),
    };
    camera.position.copy(positions[preset] || positions.isometric);
    controls.target.copy(center);
    camera.lookAt(center);
    controls.update();
  }

  function renderScene({
    racks = [],
    placements = [],
    selectedRackId = null,
    activePlacementId = null,
    dropTarget = null,
    pickupTarget = null,
    dropTargets = null,
    pickupTargets = null,
    inputPickup = null,
    outputDrop = null,
    productDims = null,
  }) {
    const dropList = Array.isArray(dropTargets) ? dropTargets : dropTarget ? [dropTarget] : [];
    const pickupList = Array.isArray(pickupTargets) ? pickupTargets : pickupTarget ? [pickupTarget] : [];
    let firstPickupWorldVec = null;
    let firstDropWorldVec = null;
    currentRacks = racks;
    clearGroup(rootGroup);
    pickTargets.length = 0;
    labelAnchors.length = 0;
    overlayEl.innerHTML = "";

    const visibleRacks = racks.filter((r) => r.isVisible !== false);

    visibleRacks.forEach((rack, rackIdx) => {
      const rackGroup = new THREE.Group();
      const width = rack.width * MM_TO_SCENE;
      const height = rack.height * MM_TO_SCENE;
      const depth = rack.depth * MM_TO_SCENE;
      const slotHeight = rack.slotHeight * MM_TO_SCENE;
      const reservedBaseHeight = getReservedBaseHeight(rack.height, rack.reservedBaseHeight) * MM_TO_SCENE;
      const rx = (rack.position?.x || 0) * MM_TO_SCENE;
      const rz = (rack.position?.z || 0) * MM_TO_SCENE;
      const possibleSlots = calculateRackSlots(rack).possibleSlots;
      const isSelected = selectedRackId === rack.id;

      rackGroup.position.set(rx, 0, rz);

      const beamColor = isSelected ? 0x087f5b : 0x0f5f4a;
      const platformColor = isSelected ? 0x83e6bd : 0xc8f7df;

      // 4 Vertical Posts
      const post1 = addBox(rackGroup, [-width / 2, height / 2, -depth / 2], [POST_SIZE, height, POST_SIZE], beamColor);
      addBox(rackGroup, [width / 2, height / 2, -depth / 2], [POST_SIZE, height, POST_SIZE], beamColor);
      addBox(rackGroup, [-width / 2, height / 2, depth / 2], [POST_SIZE, height, POST_SIZE], beamColor);
      addBox(rackGroup, [width / 2, height / 2, depth / 2], [POST_SIZE, height, POST_SIZE], beamColor);
      post1.userData = { type: "rack", rackId: rack.id };
      pickTargets.push(post1);

      // Slot beams
      for (let i = 0; i <= possibleSlots; i += 1) {
        const y = Math.min(reservedBaseHeight + i * slotHeight, height);
        addBox(rackGroup, [0, y, -depth / 2], [width + POST_SIZE, BEAM_SIZE, BEAM_SIZE], beamColor);
        addBox(rackGroup, [0, y, depth / 2], [width + POST_SIZE, BEAM_SIZE, BEAM_SIZE], beamColor);
        addBox(rackGroup, [-width / 2, y, 0], [BEAM_SIZE, BEAM_SIZE, depth + POST_SIZE], beamColor);
        addBox(rackGroup, [width / 2, y, 0], [BEAM_SIZE, BEAM_SIZE, depth + POST_SIZE], beamColor);
      }

      // Slot platforms
      for (let i = 0; i < possibleSlots; i += 1) {
        const y = Math.min(reservedBaseHeight + i * slotHeight + PLATFORM_THICKNESS / 2, height);
        const plat = addBox(rackGroup, [0, y, 0], [width, PLATFORM_THICKNESS, depth], platformColor, 0.72);
        plat.userData = { type: "rack", rackId: rack.id };
        pickTargets.push(plat);
      }

      if (possibleSlots > 1 && possibleSlots <= 12) {
        for (let s = 1; s <= possibleSlots; s += 1) {
          const sy = getSlotFloorY(rack, s) * MM_TO_SCENE + 0.02;
          registerLabel(
            new THREE.Vector3(rx - width / 2 - 0.03, sy, rz + depth / 2),
            `<span style="color:#475569;font-family:monospace;">S${s}/R${getSlotRowNumber(rack, s)}</span>`
          );
        }
      }

      // Reserved bottom base
      addBox(rackGroup, [0, reservedBaseHeight / 2, 0], [width, reservedBaseHeight, depth], 0xcbd5e1, 0.5);

      if (isSelected) {
        addWireframeBox(rackGroup, [0, height / 2, 0], [width + 0.08, height + 0.08, depth + 0.08], 0x11a36a, 0.45);
      }

      // Rack title label
      registerLabel(
        new THREE.Vector3(rx, height + 0.14, rz),
        `<span style="color:#064e3b;">Rack ${rack.name} (ID ${rack.plcRackId}) • ${String(rack.sizeCategory || "medium").toUpperCase()}</span>`
      );

      // Show BACK/FRONT labels on first rack so view stays clean
      if (rackIdx === 0) {
        registerLabel(
          new THREE.Vector3(rx, height + 0.06, rz - depth / 2 - 0.1),
          `<span style="color:#047857;">BACK (Inbound)</span>`
        );
        registerLabel(
          new THREE.Vector3(rx, height + 0.06, rz + depth / 2 + 0.1),
          `<span style="color:#0284c7;">FRONT (Outbound)</span>`
        );
      }

      // Placed product boxes
      const rackPlacements = placements.filter((p) => p.rackId === rack.id);
      for (const p of rackPlacements) {
        const pw = Math.min(p.productWidth * MM_TO_SCENE, width);
        const ph = Math.min(p.productHeight * MM_TO_SCENE, slotHeight);
        const pd = Math.min(p.productLength * MM_TO_SCENE, depth);
        const xCenter = p.xEnd > p.xStart ? p.xStart + (p.xEnd - p.xStart) / 2 : p.xMid;
        const px = Math.min(Math.max(xCenter * MM_TO_SCENE - width / 2, -width / 2 + pw / 2), width / 2 - pw / 2);
        const slotBaseY = getSlotFloorY(rack, p.slotNumber) * MM_TO_SCENE;
        const yOff = p.yEnd > p.yStart ? p.yStart * MM_TO_SCENE : 0;
        const py = Math.min(slotBaseY + PLATFORM_THICKNESS + yOff + ph / 2, height - ph / 2);
        const zOff = p.zEnd > p.zStart ? p.zStart * MM_TO_SCENE : 0;
        const pz = Math.min(-depth / 2 + zOff + pd / 2, depth / 2 - pd / 2);

        const isActive = activePlacementId === p.id;
        const boxColor = isActive ? 0x0f9f7a : 0x0e8f8f;
        const mesh = addBox(rackGroup, [px, py, pz], [pw, ph, pd], boxColor, isActive ? 0.94 : 0.82);
        mesh.userData = { type: "placement", placementId: p.id, rackId: rack.id };
        pickTargets.push(mesh);

        addWireframeBox(
          rackGroup,
          [px, py, pz],
          [pw + PRODUCT_OUTLINE_PADDING, ph + PRODUCT_OUTLINE_PADDING, pd + PRODUCT_OUTLINE_PADDING],
          isActive ? 0x087f5b : 0x0e8f8f,
          isActive ? 0.8 : 0.35
        );

        if (isActive) {
          addWireframeBox(
            rackGroup,
            [px, py, pz],
            [(p.productWidth + (p.leftClearance ?? 15) + (p.rightClearance ?? 15)) * MM_TO_SCENE, ph + 0.003, pd + 0.003],
            0x10b981,
            0.7
          );
        }
      }

      // Drop target ghost boxes + robot target markers (1..Qty)
      const rackDrops = productDims ? dropList.filter((t) => t && t.rackId === rack.id) : [];
      rackDrops.forEach((dt, idx) => {
        const countTag = rackDrops.length > 1 ? ` (${rackDrops.length}x)` : "";
        const markerPos = renderTargetMarker(rackGroup, rack, dt, productDims, width, height, depth, slotHeight, reservedBaseHeight, rx, rz, {
          color: 0x10b981,
          badgeBg: "#064e3b",
          compact: idx > 0,
          compactLabel: `#${idx + 1} X:${Math.round(dt.xStart)} Z:${Math.round(dt.zMid ?? 0)}`,
          title: `DROP TARGET${countTag}: RACK ${rack.name} (ID ${rack.plcRackId}) ROW ${dt.rowNumber}`,
          axisLabel: `Start:${Math.round(dt.xStart)} Mid:${Math.round(dt.xMid)} Y:${Math.round(dt.yMid)}mm`,
        });
        if (!firstDropWorldVec && markerPos) {
          firstDropWorldVec = markerPos;
        }
      });

      // Pickup target ghost boxes (1..Qty)
      const rackPickups = productDims ? pickupList.filter((t) => t && t.rackId === rack.id) : [];
      rackPickups.forEach((pt, idx) => {
        const countTag = rackPickups.length > 1 ? ` (${rackPickups.length}x)` : "";
        const markerPos = renderTargetMarker(rackGroup, rack, pt, productDims, width, height, depth, slotHeight, reservedBaseHeight, rx, rz, {
          color: 0x0284c7,
          badgeBg: "#0c4a6e",
          compact: idx > 0,
          compactLabel: `#${idx + 1} X:${Math.round(pt.xStart)} Z:${Math.round(pt.zMid ?? 0)}`,
          title: `PICKUP TARGET${countTag}: RACK ${rack.name} (ID ${rack.plcRackId}) ROW ${pt.rowNumber}`,
          axisLabel: `Start:${Math.round(pt.xStart)} Mid:${Math.round(pt.xMid)} Y:${Math.round(pt.yMid)}mm`,
        });
        if (!firstPickupWorldVec && markerPos) {
          firstPickupWorldVec = markerPos;
        }
      });

      rootGroup.add(rackGroup);
    });

    // External Input Station (I1 = 101 / I2 = 102) when In (I1/I2) Pickup is selected
    if (inputPickup && visibleRacks.length > 0) {
      const maxW = Math.max(...visibleRacks.map((r) => r.width));
      const maxH = Math.max(...visibleRacks.map((r) => r.height));
      const inQty = Math.max(1, Math.min(5, Number(inputPickup.qty) || 1));
      const pw = ((productDims?.width || 100) * MM_TO_SCENE);
      const ph = ((productDims?.height || 100) * MM_TO_SCENE);
      const pd = ((productDims?.length || 160) * MM_TO_SCENE);
      const padGap = 16 * MM_TO_SCENE;
      const inPadW = Math.max(320 * MM_TO_SCENE, inQty * pw + (inQty + 1) * padGap + 40 * MM_TO_SCENE);
      const inPadD = Math.max(320 * MM_TO_SCENE, pd + 80 * MM_TO_SCENE);
      const stationY = Math.min(maxH * 0.55, 950) * MM_TO_SCENE;
      const ix = -(maxW / 2 + 420) * MM_TO_SCENE;
      const iz = (Number(inputPickup.plcRackId) === 102 ? 120 : -180) * MM_TO_SCENE;

      const inGroup = new THREE.Group();
      inGroup.position.set(ix, 0, iz);

      // Station tray + 4 slim legs
      addBox(inGroup, [0, stationY - PLATFORM_THICKNESS / 2, 0], [inPadW, PLATFORM_THICKNESS, inPadD], 0xa7f3d0, 0.9);
      addWireframeBox(inGroup, [0, stationY - PLATFORM_THICKNESS / 2, 0], [inPadW + 0.004, PLATFORM_THICKNESS + 0.004, inPadD + 0.004], 0x059669, 0.85);
      const legOffX = inPadW / 2 - POST_SIZE / 2;
      const legOffZ = inPadD / 2 - POST_SIZE / 2;
      for (const lx of [-legOffX, legOffX]) {
        for (const lz of [-legOffZ, legOffZ]) {
          addBox(inGroup, [lx, stationY / 2, lz], [POST_SIZE * 0.7, stationY, POST_SIZE * 0.7], 0x064e3b, 0.85);
        }
      }

      // Incoming product ghost box(es) waiting on Input Station
      const totalBoxesW = inQty * pw + (inQty - 1) * padGap;
      const startBoxX = -totalBoxesW / 2 + pw / 2;
      for (let i = 0; i < inQty; i += 1) {
        const bx = startBoxX + i * (pw + padGap);
        const by = stationY + ph / 2;
        addBox(inGroup, [bx, by, 0], [pw, ph, pd], 0x10b981, 0.45);
        addWireframeBox(inGroup, [bx, by, 0], [pw + 0.004, ph + 0.004, pd + 0.004], 0x059669, 0.95);
      }

      rootGroup.add(inGroup);

      // Path line from Input Station outside rack -> Drop box in rack
      if (firstDropWorldVec) {
        const inAnchor = new THREE.Vector3(ix, stationY + ph / 2, iz);
        const midArc = new THREE.Vector3(
          (inAnchor.x + firstDropWorldVec.x) / 2,
          Math.max(inAnchor.y, firstDropWorldVec.y) + 0.14,
          (inAnchor.z + firstDropWorldVec.z) / 2
        );
        const lineGeom = new THREE.BufferGeometry().setFromPoints([inAnchor, midArc, firstDropWorldVec]);
        const lineMat = new THREE.LineBasicMaterial({ color: 0x059669 });
        rootGroup.add(new THREE.Line(lineGeom, lineMat));
      }

      const inLabel = Number(inputPickup.plcRackId) === 102 ? "I2 (ID 102)" : "I1 (ID 101)";
      registerLabel(
        new THREE.Vector3(ix, stationY + ph + 0.08, iz),
        `<div style="background:#065f46;color:#fff;padding:3px 8px;border-radius:5px;border:1px solid #34d399;font-size:10px;line-height:1.25;">
          <div style="font-weight:700;">IN STATION: ${inLabel}${inQty > 1 ? ` (${inQty}x)` : ""}</div>
          <div style="opacity:0.95;font-family:monospace;">Into Rack (PLC Default)</div>
        </div>`,
        "target-label"
      );
    }

    // External Output Station (O1 = 111 / O2 = 112) when Product Out is selected
    if (outputDrop && visibleRacks.length > 0) {
      const maxW = Math.max(...visibleRacks.map((r) => r.width));
      const maxH = Math.max(...visibleRacks.map((r) => r.height));
      const outQty = Math.max(1, Math.min(5, Number(outputDrop.qty) || 1));
      const pw = ((productDims?.width || 100) * MM_TO_SCENE);
      const ph = ((productDims?.height || 100) * MM_TO_SCENE);
      const pd = ((productDims?.length || 160) * MM_TO_SCENE);
      const padGap = 16 * MM_TO_SCENE;
      const outPadW = Math.max(320 * MM_TO_SCENE, outQty * pw + (outQty + 1) * padGap + 40 * MM_TO_SCENE);
      const outPadD = Math.max(320 * MM_TO_SCENE, pd + 80 * MM_TO_SCENE);
      const stationY = Math.min(maxH * 0.55, 950) * MM_TO_SCENE;
      const ox = (maxW / 2 + 420) * MM_TO_SCENE;
      const oz = (Number(outputDrop.plcRackId) === 112 ? -180 : 120) * MM_TO_SCENE;

      const outGroup = new THREE.Group();
      outGroup.position.set(ox, 0, oz);

      // Station tray + 4 slim legs
      addBox(outGroup, [0, stationY - PLATFORM_THICKNESS / 2, 0], [outPadW, PLATFORM_THICKNESS, outPadD], 0xbae6fd, 0.9);
      addWireframeBox(outGroup, [0, stationY - PLATFORM_THICKNESS / 2, 0], [outPadW + 0.004, PLATFORM_THICKNESS + 0.004, outPadD + 0.004], 0x0284c7, 0.85);
      const legOffX = outPadW / 2 - POST_SIZE / 2;
      const legOffZ = outPadD / 2 - POST_SIZE / 2;
      for (const lx of [-legOffX, legOffX]) {
        for (const lz of [-legOffZ, legOffZ]) {
          addBox(outGroup, [lx, stationY / 2, lz], [POST_SIZE * 0.7, stationY, POST_SIZE * 0.7], 0x0c4a6e, 0.85);
        }
      }

      // Exiting product ghost box(es) sitting on Output Station
      const totalBoxesW = outQty * pw + (outQty - 1) * padGap;
      const startBoxX = -totalBoxesW / 2 + pw / 2;
      for (let i = 0; i < outQty; i += 1) {
        const bx = startBoxX + i * (pw + padGap);
        const by = stationY + ph / 2;
        addBox(outGroup, [bx, by, 0], [pw, ph, pd], 0xf59e0b, 0.45);
        addWireframeBox(outGroup, [bx, by, 0], [pw + 0.004, ph + 0.004, pd + 0.004], 0xd97706, 0.95);
      }

      rootGroup.add(outGroup);

      // Path line from Pickup box in rack -> Output Station outside rack
      if (firstPickupWorldVec) {
        const outAnchor = new THREE.Vector3(ox, stationY + ph / 2, oz);
        const midArc = new THREE.Vector3(
          (firstPickupWorldVec.x + outAnchor.x) / 2,
          Math.max(firstPickupWorldVec.y, outAnchor.y) + 0.14,
          (firstPickupWorldVec.z + outAnchor.z) / 2
        );
        const lineGeom = new THREE.BufferGeometry().setFromPoints([firstPickupWorldVec, midArc, outAnchor]);
        const lineMat = new THREE.LineBasicMaterial({ color: 0xd97706 });
        rootGroup.add(new THREE.Line(lineGeom, lineMat));
      }

      const outLabel = Number(outputDrop.plcRackId) === 112 ? "O2 (ID 112)" : "O1 (ID 111)";
      registerLabel(
        new THREE.Vector3(ox, stationY + ph + 0.08, oz),
        `<div style="background:#9a3412;color:#fff;padding:3px 8px;border-radius:5px;border:1px solid #fbbf24;font-size:10px;line-height:1.25;">
          <div style="font-weight:700;">OUT STATION: ${outLabel}${outQty > 1 ? ` (${outQty}x)` : ""}</div>
          <div style="opacity:0.95;font-family:monospace;">Out of Rack (PLC Default)</div>
        </div>`,
        "target-label"
      );
    }

    if (!hasFittedInitial && visibleRacks.length > 0) {
      applyCameraPreset(currentPreset);
      hasFittedInitial = true;
    }
  }

  function renderTargetMarker(
    rackGroup,
    rack,
    target,
    productDims,
    width,
    height,
    depth,
    slotHeight,
    reservedBaseHeight,
    rx,
    rz,
    style
  ) {
    const pw = Math.min(productDims.width * MM_TO_SCENE, width);
    const ph = Math.min(productDims.height * MM_TO_SCENE, slotHeight);
    const pd = Math.min(productDims.length * MM_TO_SCENE, depth);
    const xCenter = target.xStart + productDims.width / 2;
    const tx = Math.min(Math.max(xCenter * MM_TO_SCENE - width / 2, -width / 2 + pw / 2), width / 2 - pw / 2);
    const slotBaseY = getSlotFloorY(rack, target.slotNumber) * MM_TO_SCENE;
    const ty = Math.min(slotBaseY + PLATFORM_THICKNESS + ph / 2, height - ph / 2);
    const zStart = target.zStart ?? Math.max(rack.depth - productDims.length, 0);
    const tz = Math.min(-depth / 2 + zStart * MM_TO_SCENE + pd / 2, depth / 2 - pd / 2);

    // Translucent target box + clearance wireframe
    addBox(rackGroup, [tx, ty, tz], [pw, ph, pd], style.color, 0.35);
    addWireframeBox(rackGroup, [tx, ty, tz], [pw + 0.004, ph + 0.004, pd + 0.004], style.color, 0.95);
    addWireframeBox(
      rackGroup,
      [tx, ty, tz],
      [(productDims.width + (rack.sideClearanceMm ?? 15) * 2) * MM_TO_SCENE, ph + 0.003, pd + 0.003],
      style.color,
      0.55
    );

    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 16, 16),
      new THREE.MeshBasicMaterial({ color: style.color })
    );
    sphere.position.set(tx, ty, tz);
    rackGroup.add(sphere);

    registerLabel(
      new THREE.Vector3(rx + tx, ty + ph / 2 + (style.compact ? 0.015 : 0.04), rz + tz),
      style.compact
        ? `<div style="background:${style.badgeBg};color:#fff;padding:1px 5px;border-radius:4px;border:1px solid #94a3b8;font-size:9.5px;font-family:monospace;">${style.compactLabel}</div>`
        : `<div style="background:${style.badgeBg};color:#fff;padding:3px 7px;border-radius:5px;border:1px solid #34d399;font-size:10px;line-height:1.25;">
            <div style="font-weight:700;">${style.title}</div>
            <div style="opacity:0.9;font-family:monospace;">${style.axisLabel}</div>
          </div>`,
      "target-label"
    );
    return new THREE.Vector3(rx + tx, ty, rz + tz);
  }

  function updateLabels() {
    const w = containerEl.clientWidth;
    const h = containerEl.clientHeight;
    if (w <= 0 || h <= 0) return;

    const proj = new THREE.Vector3();
    for (const item of labelAnchors) {
      proj.copy(item.worldVec).project(camera);
      if (proj.z > 1 || proj.z < -1) {
        item.el.style.display = "none";
        continue;
      }
      const x = (proj.x * 0.5 + 0.5) * w;
      const y = (-proj.y * 0.5 + 0.5) * h;
      item.el.style.display = "block";
      item.el.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  function handlePointerDown(ev) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickTargets, false);
    if (hits.length === 0) return;
    const data = hits[0].object.userData;
    if (data?.type === "placement" && onSelectPlacement) {
      onSelectPlacement(data.placementId, data.rackId);
    } else if (data?.type === "rack" && onSelectRack) {
      onSelectRack(data.rackId);
    }
  }

  renderer.domElement.addEventListener("click", handlePointerDown);

  const resizeObserver = new ResizeObserver(() => {
    const w = Math.max(containerEl.clientWidth, 1);
    const h = Math.max(containerEl.clientHeight, 1);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });
  resizeObserver.observe(containerEl);

  let rafId = 0;
  function animate() {
    rafId = requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
    updateLabels();
  }
  animate();

  return {
    renderScene,
    applyCameraPreset,
    dispose() {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("click", handlePointerDown);
      controls.dispose();
      renderer.dispose();
    },
  };
}
