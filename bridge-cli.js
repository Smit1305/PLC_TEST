import { createInterface } from "node:readline";
import { BRIDGE_PORT, createBridge, SITE } from "./bridge.js";

console.log("PICKORA  |  PLC Bridge for Windows\n");
console.log("Open " + SITE + " on this laptop.");
console.log("Enter the code below on that site only. Keep this window open.");
console.log("Type PAIR and press Enter to reset pairing, or close this window to exit.");

const { server, command } = createBridge();
const input = createInterface({ input: process.stdin });
input.on("line", command);
server.on("error", (error) => {
  console.error(error.code === "EADDRINUSE"
    ? "Bridge port is busy. Check whether PLC Bridge is already running."
    : error.message);
  process.exitCode = 1;
  if (process.stdin.isTTY) input.question("Press Enter to close.", () => input.close());
  else input.close();
});
server.listen(BRIDGE_PORT, "127.0.0.1");
