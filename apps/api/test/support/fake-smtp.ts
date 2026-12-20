// Sahte SMTP sunucusu (yerel döngü, rastgele port): taşıyıcı testleri dış servise bağlanmadan konuşmayı sınar.
import { createServer, type Server, type Socket } from 'node:net';

export interface Script {
  greeting?: string;
  ehlo?: string;
  mail?: string;
  rcpt?: string;
  data?: string;
  accept?: string;
  /** Bu aşamada yanıt verilmez (zaman aşımı sınaması). */
  silentAt?: 'greeting' | 'accept';
  /** Bu aşamada bağlantı kapatılır. */
  closeAt?: 'rcpt';
}

export interface Fake {
  port: number;
  commands: string[];
  /** DATA ile gelen ham ileti (sonlandırıcı hariç, nokta doldurması geri alınmamış). */
  raw: string[];
  connections: number;
  close(): Promise<void>;
}

export async function fakeSmtp(script: Script = {}): Promise<Fake> {
  const fake: Fake = { port: 0, commands: [], raw: [], connections: 0, close: () => Promise.resolve() };
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    fake.connections += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    socket.setEncoding('latin1');
    let buffer = '';
    let inData = false;
    if (script.silentAt !== 'greeting') socket.write(script.greeting ?? '220 sahte ESMTP\r\n');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          fake.raw.push(buffer.slice(0, end));
          buffer = buffer.slice(end + 5);
          inData = false;
          if (script.silentAt !== 'accept') socket.write(script.accept ?? '250 2.0.0 Ok: queued as 4ABC123DEF\r\n');
          continue;
        }
        const nl = buffer.indexOf('\r\n');
        if (nl < 0) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        fake.commands.push(line);
        const verb = line.split(/[ :]/)[0]!.toUpperCase();
        if (verb === 'EHLO') socket.write(script.ehlo ?? '250-sahte\r\n250-PIPELINING\r\n250-SIZE 10240000\r\n250 8BITMIME\r\n');
        else if (verb === 'MAIL') socket.write(script.mail ?? '250 2.1.0 Ok\r\n');
        else if (verb === 'RCPT') {
          if (script.closeAt === 'rcpt') return void socket.destroy();
          socket.write(script.rcpt ?? '250 2.1.5 Ok\r\n');
        } else if (verb === 'DATA') {
          const reply = script.data ?? '354 End data with <CR><LF>.<CR><LF>\r\n';
          socket.write(reply);
          inData = reply.startsWith('354');
        } else if (verb === 'QUIT') socket.end('221 2.0.0 Bye\r\n');
        else socket.write('500 5.5.2 bilinmeyen komut\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.port = (server.address() as { port: number }).port;
  fake.close = () =>
    new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    });
  return fake;
}

export function decodeQuotedPrintable(body: string): string {
  const joined = body.replace(/=\r\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < joined.length; i += 1) {
    if (joined[i] === '=') {
      bytes.push(Number.parseInt(joined.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(joined.charCodeAt(i));
  }
  return Buffer.from(bytes).toString('utf8');
}
