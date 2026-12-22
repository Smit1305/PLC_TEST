import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
mkdirSync("build", { recursive: true });
await build({
  entryPoints: ["../../bridge-cli.js"],
  platform: "node",
  target: "node26",
  format: "cjs",
  bundle: true,
  // Only Modbus TCP is used. Hardware serial drivers are optional and native.
  external: ["serialport", "@serialport/*"],
  outfile: "build/bridge.cjs",
});
writeFileSync("build/sea.json", JSON.stringify({
  main: "build/bridge.cjs",
  output: "build/PLC-Bridge.exe",
  disableExperimentalSEAWarning: true,
  execArgvExtension: "none",
}));
execFileSync("node_modules/node-win-x64/bin/node.exe", ["--build-sea", "build/sea.json"], { stdio: "inherit" });
