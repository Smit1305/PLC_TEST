import { once } from "node:events";
import ModbusRTU from "modbus-serial";

export async function simulator() {
  const writes = [];
  const words = new Uint16Array(65536);
  words[4001] = 123;
  words[4015] = 68; // Both handshake bits are already high on initial connection.
  const server = new ModbusRTU.ServerTCP({
    getHoldingRegister(address) { return words[address]; },
    setRegister(address, value) {
      writes.push({ address, value });
      words[address] = value;
    },
  }, { host: "127.0.0.1", port: "0", unitID: 7 });
  await once(server, "initialized");
  return {
    target: { host: "127.0.0.1", port: server._server.address().port, unitId: 7, timeoutMs: 400 },
    writes, words,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
