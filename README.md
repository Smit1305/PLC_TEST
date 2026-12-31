# Pickora PLC_TEST Console

The console includes the register test, the 3D robot planner and the pick/drop position tester for X, Y, Z, G1 and G2. Vercel hosts the pages. A paired program on the operator's laptop connects to the PLC over Ethernet.

## Connect from the Vercel website

1. Use the Windows x64 laptop connected to the PLC. Confirm its Ethernet adapter can reach the PLC on the configured subnet.
2. [Download PLC Bridge for Windows](https://plc-test-three.vercel.app/PLC-Bridge.zip), extract the ZIP and run `PLC-Bridge.exe`. Keep the window open. The package includes its runtime. The executable is unsigned. Follow your organization's software approval process.
3. Open [the console](https://plc-test-three.vercel.app/) in Chrome or Edge on **that same laptop**. Enter the eight-digit code from the bridge and click **Pair bridge**. Allow local network access for this site if prompted.
4. Enter the actual PLC IP address, TCP port (typically 502), Modbus unit ID and address base. Click **Connect** and confirm the register table updates. The default IP addresses are examples.
5. Stay in the same tab when switching to the [3D demo](https://plc-test-three.vercel.app/demo) or [positions](https://plc-test-three.vercel.app/positions). Hosted demo and position data is saved in that browser's local storage. The 3D simulation can run without pairing.
6. Click **Unpair** and close the bridge window when finished.

### Operator controls

Each bridge connection starts **read-only**. Reviewing registers on a new connection never acknowledges an existing PLC command. Verify the target, register mapping and machine state before authorizing commands.

| Enter in the bridge window | Effect |
| --- | --- |
| `ENABLE` | Allow the paired console to write to the current PLC, including automated cycles and command acknowledgments. |
| `LOCK` | Block new writes. |
| `PAIR` | End the current session, disconnect and display a new code. |

Press Enter after each command. Writes lock again on disconnect, reconnect, address base change or a failed Modbus operation. After a command sets bit 6 of 4015, polling can clear that bit when the PLC acknowledges it while writes are enabled. Locking or disconnecting cannot undo a command already sent. Follow the machine's safety procedures and use its physical safety controls.

### Troubleshooting

- **No pairing code or invalid code** — Type `PAIR` in the bridge window. A code works once and expires after five minutes or five wrong attempts. Sessions expire after 30 minutes without requests. Polling counts as activity.
- **Cannot reach PLC Bridge** — Check that the bridge is open on this laptop. Check the site's local network permission in the browser. The bridge listens on `127.0.0.1:47631` and accepts only the exact Vercel origin and a paired session for PLC access. No router port forwarding is required.
- **TCP connection failed** — Check the PLC's Ethernet settings. For an example PLC at `192.168.250.2`, run `Test-NetConnection 192.168.250.2 -Port 502` on the client laptop. Substitute the real address and port.
- **TCP opened but Modbus timed out** — Verify the unit ID and Modbus TCP configuration. Confirm the address base for registers 4001–4015. A successful TCP test alone does not verify Modbus replies.

## Run from source

From the project root with Node.js 22 or newer installed, run `npm ci`. Choose one mode.

| Command | Use |
| --- | --- |
| `npm run bridge` | Start the same paired bridge for the Vercel website without the Windows executable. |
| `npm start` | Run the original direct local console at [localhost:4000](http://localhost:4000). This mode allows local writes without pairing. Use it only on a trusted PC. |
| `npm test` | Test authorization, Modbus communication and hosted API isolation against a loopback simulator. |

The direct console binds to loopback and keeps its existing JSON files. Vercel builds and serves static files from `dist/` using `npm run build` (`vercel.json`). With `RENDER` or `VERCEL` set or a non-loopback bind address, `server.js` disables direct PLC and shared state APIs. Do not publish the direct console through a proxy. Keep the PLC port private.

## Rebuild the portable Windows download

Run these commands on Windows x64 from the repository root.

```powershell
npm ci
npm ci --prefix tools/windows
.\tools\windows\build.ps1
node tools/windows/browser-test.mjs
```

The separate Windows toolchain pins the runtime and bundler. The build checks the OpenJS runtime signature, bundles the shared Modbus implementation, creates a Node single executable, and packages it with instructions and licenses. The browser test uses installed Chrome, a local copy of the console at the expected browser origin and a simulated PLC. It never targets a physical controller.

Rebuild and commit `downloads/PLC-Bridge.zip` after changes to bridge code or its dependencies. Users must download the new archive for bridge-side updates. Changing the website domain also requires updating the allowed origin in `bridge.js` and rebuilding.
