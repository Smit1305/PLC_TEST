# Pickora PLC_TEST Console

Standalone Modbus TCP test console, Pickora 3D Robot Demo module, and Pick/Drop Position (`X, Y, Z, G1, G2`) tester.

## Prerequisites
1. Connect an Ethernet cable from your PC to the **PLC Ethernet 1** port (or router on the same subnet).
2. Ensure your PC Ethernet adapter IPv4 is on the same subnet as the PLC (e.g., `192.168.250.x` or `192.168.1.x`).

## Run the Test & Demo Server
```powershell
cd c:\pickora\PLC_TEST
npm start
```
- **Register Test Page**: `http://localhost:4000/`
- **Robot Demo & 3D Planner**: `http://localhost:4000/demo`
- **Pick & Drop Position (X, Y, Z, G1, G2)**: `http://localhost:4000/positions`
