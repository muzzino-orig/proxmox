import dgram from 'dgram';

/**
 * Creates a standard Wake-on-LAN magic packet buffer.
 * 6 bytes of 0xFF followed by 16 repetitions of the 6-byte target MAC address.
 */
export function createMagicPacket(macAddress: string): Buffer {
  // Normalize MAC address: remove colons, dashes, spaces
  const cleanMac = macAddress.replace(/[:-\s]/g, '').toLowerCase();
  if (cleanMac.length !== 12 || !/^[0-9a-f]{12}$/.test(cleanMac)) {
    throw new Error(`Invalid MAC address format: "${macAddress}". Expected 12 hexadecimal characters.`);
  }

  const macBytes = Buffer.from(cleanMac, 'hex');
  const magicPacket = Buffer.alloc(6 + 16 * 6);

  // 6 bytes of 0xFF
  for (let i = 0; i < 6; i++) {
    magicPacket[i] = 0xff;
  }

  // 16 repetitions of the target MAC
  for (let i = 0; i < 16; i++) {
    macBytes.copy(magicPacket, 6 + i * 6);
  }

  return magicPacket;
}

export interface SendWolOptions {
  macAddress: string;
  broadcastAddress?: string; // e.g. 192.168.1.255 (subnet-directed broadcast for Docker bridge)
  targetIp?: string; // e.g. 192.168.1.248
  ports?: number[]; // [9, 7]
}

export interface WolSendResult {
  success: boolean;
  mac: string;
  targets: Array<{ address: string; port: number; success: boolean; error?: string }>;
  timestamp: string;
}

/**
 * Sends the Wake-on-LAN magic packet.
 * Multi-destination dispatch ensures delivery even from Docker containers in bridge network mode.
 */
export async function sendWakeOnLan(options: SendWolOptions): Promise<WolSendResult> {
  const { macAddress, broadcastAddress = '192.168.1.255', targetIp = '192.168.1.248', ports = [9, 7] } = options;
  const magicPacket = createMagicPacket(macAddress);

  // Collect destination targets
  const destinations: Array<{ address: string; port: number }> = [];
  const targetAddresses = Array.from(new Set([broadcastAddress, '255.255.255.255', targetIp].filter(Boolean)));

  for (const addr of targetAddresses) {
    for (const port of ports) {
      destinations.push({ address: addr, port });
    }
  }

  const results: Array<{ address: string; port: number; success: boolean; error?: string }> = [];

  const sendSingle = (dest: { address: string; port: number }) => {
    return new Promise<void>((resolve) => {
      const socket = dgram.createSocket('udp4');
      socket.once('error', (err) => {
        results.push({ address: dest.address, port: dest.port, success: false, error: err.message });
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve();
      });

      socket.bind(0, () => {
        try {
          socket.setBroadcast(true);
        } catch {
          // Some platforms/virtual bridges might throw if broadcast flag is restricted
        }

        socket.send(magicPacket, 0, magicPacket.length, dest.port, dest.address, (err) => {
          if (err) {
            results.push({ address: dest.address, port: dest.port, success: false, error: err.message });
          } else {
            results.push({ address: dest.address, port: dest.port, success: true });
          }
          try {
            socket.close();
          } catch {
            // ignore
          }
          resolve();
        });
      });
    });
  };

  await Promise.all(destinations.map((d) => sendSingle(d)));

  const atLeastOneSuccess = results.some((r) => r.success);

  return {
    success: atLeastOneSuccess,
    mac: macAddress,
    targets: results,
    timestamp: new Date().toISOString(),
  };
}
