// The production console talks directly to the operator's loopback bridge.
// Never try the cloud server as a fallback for a failed PLC request.
const local = ["localhost", "127.0.0.1"].includes(location.hostname);
const bridge = "http://127.0.0.1:47631";
const key = "pickora.bridge.session";
const byId = (id) => document.getElementById(id);
let token = local ? null : sessionStorage.getItem(key);
let panel;
let writable = false;
let issue = "";

export function writeControl(button) {
  button.dataset.plcWrite = "";
  button.disabled = button.hasAttribute("data-active") || (!local && !writable);
}

function renderPanel() {
  if (!panel) return;
  document.querySelectorAll("[data-plc-write]").forEach(writeControl);
  byId("pairControls").hidden = Boolean(token);
  byId("forgetBridge").hidden = !token;
  const badge = byId("bridgeStatus");
  badge.textContent = !token ? "Windows bridge" : writable ? "Paired · Writes enabled" : "Paired · Read only";
  panel.dataset.state = !token ? "pending" : writable ? "enabled" : "paired";
  byId("bridgeHelp").textContent = !token
    ? "Extract the ZIP and run PLC-Bridge.exe on this laptop. Enter its code and allow local network access."
    : writable ? "Type LOCK in the bridge window to stop new writes."
    : "After connecting, verify the PLC in the bridge window. Type ENABLE there only if authorized to write.";
  byId("bridgeIssue").textContent = issue;
}

function clearSession(message) {
  token = null;
  writable = false;
  sessionStorage.removeItem(key);
  issue = message;
  renderPanel();
  window.dispatchEvent(new Event("bridgeoffline"));
}

async function request(path, method, body) {
  const headers = { "Content-Type": "application/json" };
  if (local) headers["X-PLC-Console"] = "1";
  const session = token;
  if (session) headers.Authorization = "Bearer " + session;
  let res;
  let data;
  try {
    res = await fetch((local ? "" : bridge) + path, {
      method,
      headers,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(path === "/pair" ? 45000 : 15000),
      body: body === null ? undefined : JSON.stringify(body),
    });
    data = await res.json();
  } catch {
    if (local) throw new Error("Cannot reach the local PLC server. Check that npm start is running.");
    const message = "Cannot reach PLC Bridge. Keep it running on this laptop and allow local network access in Chrome or Edge. Type PAIR for a new code.";
    if (session && session === token) clearSession(message);
    throw new Error(message);
  }
  if (session && session !== token) throw new Error("The bridge session changed.");
  if (res.status === 401 && !local) clearSession(data.error);
  const enabled = res.headers.get("X-PLC-Writes") === "enabled";
  if (session && writable !== enabled) {
    writable = enabled;
    renderPanel();
    if (!enabled) window.dispatchEvent(new Event("bridgewriteoff"));
  }
  if (session && (path === "/api/read-all" || path === "/api/disconnect" || path === "/api/connect")) {
    const next = res.ok ? "" : data.error;
    if (session === token && issue !== next) {
      issue = next;
      renderPanel();
    }
  }
  if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ")");
  return data;
}

function setupBridge() {
  panel = document.createElement("section");
  panel.className = "bridge";
  panel.setAttribute("aria-label", "Local PLC bridge");
  panel.innerHTML = `
    <div class="bridge-info">
      <strong id="bridgeStatus"></strong>
      <span id="bridgeHelp"></span>
      <span role="alert" id="bridgeIssue"></span>
    </div>
    <div id="pairControls">
      <a href="/PLC-Bridge.zip" download>Download for Windows x64</a>
      <input id="pairCode" aria-label="Pairing code" inputmode="numeric" maxlength="8" placeholder="8-digit code" autocomplete="off" />
      <button type="button" class="primary" id="pairBridge">Pair bridge</button>
    </div>
    <button type="button" id="forgetBridge">Unpair</button>`;
  const topbar = document.querySelector(".topbar");
  if (topbar) topbar.after(panel);
  else document.querySelector(".header-row").after(panel);
  const code = byId("pairCode");
  const pair = byId("pairBridge");
  code.addEventListener("keydown", (event) => {
    if (event.key === "Enter") pair.click();
  });
  pair.addEventListener("click", async () => {
    if (!/^\d{8}$/.test(code.value.trim())) {
      issue = "Enter the 8 digits shown by PLC Bridge.";
      renderPanel();
      return;
    }
    pair.disabled = true;
    pair.textContent = "Pairing…";
    issue = "";
    renderPanel();
    try {
      const result = await request("/pair", "POST", { code: code.value.trim() });
      sessionStorage.setItem(key, result.token);
      token = result.token;
      code.value = "";
    } catch (error) {
      issue = error.message;
    } finally {
      pair.disabled = false;
      pair.textContent = "Pair bridge";
      renderPanel();
    }
  });
  byId("forgetBridge").addEventListener("click", async () => {
    try {
      await request("/unpair", "POST", {});
      clearSession("");
    } catch (err) {
      clearSession(err.message);
    }
  });
  renderPanel();
}

if (!local) setupBridge();

export async function api(path, method = "GET", body = null) {
  if (!local) {
    // Keep demos and positions separate per browser, usable without a PLC.
    if (path === "/api/demo-state" || path === "/api/positions-state") {
      const storageKey = "pickora." + path;
      if (method === "GET") return { state: JSON.parse(localStorage.getItem(storageKey)) };
      localStorage.setItem(storageKey, JSON.stringify(body.state));
      return { ok: true };
    }
    if (!token) {
      if (path === "/api/status" || path === "/api/config") return { connected: false };
      byId("pairCode").focus();
      throw new Error("Pair PLC Bridge on this laptop first.");
    }
  }
  if (path === "/api/connect") {
    const unit = byId("unitId");
    if (!unit.checkValidity() || !unit.value) throw new Error("Enter a unit ID between 0 and 255.");
    body.unitId = Number(unit.value);
    byId("btnConnect").disabled = true;
    try {
      return await request(path, method, body);
    } catch (error) {
      byId("btnConnect").disabled = false;
      throw error;
    }
  }
  return request(path, method, body);
}

// Avoid accumulating overlapping polling cycles when a Modbus response is slow.
export function pollEvery(task, interval) {
  let pending = false;
  return setInterval(async () => {
    if (pending) return;
    pending = true;
    try { await task(); } finally { pending = false; }
  }, interval);
}
