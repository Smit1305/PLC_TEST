import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const DIST_DIR = path.join(ROOT, "dist");
const THREE_DIR = path.join(ROOT, "node_modules", "three");
const BRIDGE_ZIP = path.join(ROOT, "downloads", "PLC-Bridge.zip");
const VERCEL_JSON = path.join(ROOT, "vercel.json");

const HTML_PAGES = ["index.html", "demo.html", "positions.html"];

function copyRecursive(src, dest) {
  fs.cpSync(src, dest, { recursive: true, force: true });
}

function buildPage(fileName) {
  const srcPath = path.join(PUBLIC_DIR, fileName);
  const baseName = path.basename(fileName, ".html");
  let html = fs.readFileSync(srcPath, "utf8");

  // Extract inline module scripts so static CSP can stay strict (no 'unsafe-inline' in script-src).
  let moduleCount = 0;
  html = html.replace(/<script type="module">([\s\S]*?)<\/script>/g, (_, code) => {
    moduleCount += 1;
    const outName = moduleCount === 1 ? `${baseName}.page.js` : `${baseName}.page.${moduleCount}.js`;
    fs.writeFileSync(path.join(DIST_DIR, outName), code.replace(/\r\n/g, "\n"), "utf8");
    return `<script type="module" src="/${outName}"></script>`;
  });

  if (moduleCount === 0) {
    throw new Error(`Expected at least one inline module script in ${fileName}`);
  }

  // Normalize importmap line endings and verify its SHA-256 hash matches vercel.json CSP.
  html = html.replace(/<script type="importmap">([\s\S]*?)<\/script>/g, (_, content) => {
    const normalized = content.replace(/\r\n/g, "\n");
    const hash = "sha256-" + crypto.createHash("sha256").update(normalized, "utf8").digest("base64");
    const vercelConfig = JSON.parse(fs.readFileSync(VERCEL_JSON, "utf8"));
    const headerRules = vercelConfig.headers || [];
    const expectedRoute = baseName === "index" ? "/" : `/${baseName}`;
    const rule = headerRules.find((r) => r.source === expectedRoute);
    const csp = rule?.headers?.find((h) => h.key.toLowerCase() === "content-security-policy")?.value || "";
    if (!csp.includes(`'${hash}'`)) {
      throw new Error(
        `CSP hash mismatch for ${fileName} importmap. Expected '${hash}' in vercel.json header for "${expectedRoute}".`
      );
    }
    return `<script type="importmap">${normalized}</script>`;
  });

  fs.writeFileSync(path.join(DIST_DIR, fileName), html, "utf8");
}

fs.rmSync(DIST_DIR, { recursive: true, force: true });
fs.mkdirSync(DIST_DIR, { recursive: true });

// Copy static assets from public/
for (const entry of fs.readdirSync(PUBLIC_DIR, { withFileTypes: true })) {
  const src = path.join(PUBLIC_DIR, entry.name);
  const dest = path.join(DIST_DIR, entry.name);
  if (entry.isFile() && HTML_PAGES.includes(entry.name)) {
    buildPage(entry.name);
  } else {
    copyRecursive(src, dest);
  }
}

// Copy shared root module served at /registerMap.js
fs.copyFileSync(path.join(ROOT, "registerMap.js"), path.join(DIST_DIR, "registerMap.js"));

// Copy Three.js assets served at /vendor/three/
const threeDest = path.join(DIST_DIR, "vendor", "three");
fs.mkdirSync(threeDest, { recursive: true });
copyRecursive(path.join(THREE_DIR, "build"), path.join(threeDest, "build"));
copyRecursive(path.join(THREE_DIR, "examples", "jsm"), path.join(threeDest, "examples", "jsm"));

// Copy Windows PLC Bridge download served straight from the CDN
if (!fs.existsSync(BRIDGE_ZIP)) {
  throw new Error(`Missing bridge archive: ${BRIDGE_ZIP}`);
}
fs.copyFileSync(BRIDGE_ZIP, path.join(DIST_DIR, "PLC-Bridge.zip"));

console.log(`Static Vercel bundle built in ${path.relative(ROOT, DIST_DIR)}/`);
