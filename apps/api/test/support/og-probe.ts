// Paylaşım kartı çizim alt sürecinin izin yoklaması (FIL-02). OgRenderer'ın bayraklarıyla (sandboxArgs) çalıştırılır;
// her girişimin sonucunu JSON yazar. Ağ denemesi yalnız yerel kapalı bir kapıya; dışarıya istek yok.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

function attempt(fn: () => unknown): string {
  try {
    fn();
    return 'allowed';
  } catch (err) {
    return (err as { code?: string }).code ?? 'error';
  }
}

function net(): Promise<string> {
  return new Promise((resolve) => {
    try {
      const socket = connect({ host: '127.0.0.1', port: 9 });
      socket.on('error', (err: NodeJS.ErrnoException) => resolve(err.code ?? 'error'));
      socket.on('connect', () => {
        socket.destroy();
        resolve('allowed');
      });
    } catch (err) {
      resolve((err as { code?: string }).code ?? 'error');
    }
  });
}

const result = {
  // Rastgele adlı dizin: izin modeli bozulsa bile öngörülebilir geçici dosya açılmaz (CodeQL js/insecure-temporary-file).
  write: attempt(() => mkdtempSync(join(tmpdir(), 'og-probe-'))),
  readOutside: attempt(() => readFileSync('/etc/hosts')),
  childProcess: attempt(() => execFileSync('/bin/echo', ['x'])),
  worker: attempt(() => new Worker('0', { eval: true })),
  // Bilerek dizgeden kod denenir: bayrak (--disallow-code-generation-from-strings) engellemeli.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  codeFromString: attempt(() => new Function('return 1')), // sast-ignore: ts-new-function bayrağın engellediği sınanır
  envKeys: Object.keys(process.env),
  net: await net(),
};
process.stdout.write(JSON.stringify(result));
