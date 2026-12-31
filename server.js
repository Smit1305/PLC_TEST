import fs from "node:fs";
import { randomBytes } from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handlePlcRequest } from "./plc.js";
import { sendJson, readRequestBody } from "./http.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");
const THREE_DIR = path.join(__dirname, "node_modules", "three");
const DEMO_STATE_FILE = path.join(__dirname, "demo-state.json");
const POSITIONS_STATE_FILE = path.join(__dirname, "positions-state.json");
// Only a console explicitly bound to the PC itself can talk to a PLC directly.
const hosted = Boolean(process.env.RENDER || process.env.VERCEL);
const HOST = process.env.HOST || (hosted ? "0.0.0.0" : "127.0.0.1");
const PORT = Number(process.env.PORT || 4000);
const local = !hosted && ["127.0.0.1", "localhost"].includes(HOST);

function serveStaticFile(res, filePath, contentType) {
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    if (contentType.startsWith("text/html")) {
      const nonce = randomBytes(16).toString("base64");
      content = content.toString("utf8").replaceAll("<script ", '<script nonce="' + nonce + '" ');
      res.setHeader("Content-Security-Policy", [
        "default-src 'self'", "script-src 'self' 'nonce-" + nonce + "'",
        "style-src 'self' 'unsafe-inline'", "object-src 'none'", "frame-ancestors 'none'",
        "base-uri 'none'", "form-action 'none'", "connect-src 'self' http://127.0.0.1:47631",
      ].join("; "));
    }
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const pathname = (req.url || "/").split("?")[0];
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  try {
    if (req.method === "GET" && pathname === "/plcClient.js") {
      return serveStaticFile(res, path.join(PUBLIC_DIR, "plcClient.js"), "application/javascript; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/bridge.css") {
      return serveStaticFile(res, path.join(PUBLIC_DIR, "bridge.css"), "text/css; charset=utf-8");
    }
    if (["GET", "HEAD"].includes(req.method) && pathname === "/PLC-Bridge.zip") {
      res.setHeader("Content-Disposition", 'attachment; filename="PLC-Bridge.zip"');
      const archive = path.join(__dirname, "downloads", "PLC-Bridge.zip");
      const { size } = await fs.promises.stat(archive);
      res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": size });
      if (req.method === "HEAD") return res.end();
      const download = fs.createReadStream(archive);
      download.on("error", () => res.destroy());
      res.on("close", () => download.destroy());
      return download.pipe(res);
    }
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

    if (!local) {
      return sendJson(res, 403, { error: "Pair the Windows bridge on the PLC laptop. This server does not access PLCs." });
    }
    // Reject cross-site requests and hostnames pointing back to loopback.
    const host = req.headers.host;
    if (!["localhost:" + PORT, "127.0.0.1:" + PORT].includes(host) ||
        (req.headers.origin && req.headers.origin !== "http://" + host) ||
        req.headers["x-plc-console"] !== "1") {
      return sendJson(res, 403, { error: "Open the console on localhost." });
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

    return await handlePlcRequest(req, res, pathname);
  } catch (err) {
    return sendJson(res, 400, { error: err.message || "Request failed." });
  }
});

server.listen(PORT, HOST, () => {
  console.log(local ? "Local PLC console on http://" + HOST + ":" + PORT : "Web console listening on " + PORT + " (PLC access via desktop bridge only)");
});
