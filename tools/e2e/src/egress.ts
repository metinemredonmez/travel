// Sürece `--import` ile yüklenir ve kurduğu her TCP bağlantısının hedefini yazar (ARC-01, EXT-02): kod envanteri
// (apps/api/test/unit/egress-inventory.unit.test.ts) ile çalışan sürecin gerçekten gittiği yer karşılaştırılır.
// Bağlantı kurulamasa da deneme yazılır; içerik okunmaz.
import { subscribe } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';
import type { Socket } from 'node:net';

const file = process.env.E2E_EGRESS;
if (file !== undefined) {
  subscribe('net.client.socket', (message) => {
    const { socket } = message as { socket: Socket };
    socket.on('connectionAttempt', (ip, port) => { appendFileSync(file, `${ip}:${port}\n`); });
    socket.on('lookup', (err: Error | null, _ip, _family, host) => { if (err) appendFileSync(file, `${host}:çözülemedi\n`); });
  });
}
