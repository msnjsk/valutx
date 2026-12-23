import { type AddressInfo, createServer, type Socket } from 'node:net';
import { Logger } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import { parseEnv } from '../config/env.js';
import { Mailer } from './mailer.js';

it('sends nothing to a mail server without TLS, and logs no address or link', async () => {
  const received: string[] = [];
  const server = createServer((socket: Socket) => {
    socket.write('220 test\r\n');
    socket.on('error', () => undefined);
    socket.on('data', (data) => {
      received.push(data.toString());
      // Offers no STARTTLS, as an attacker in between would do.
      socket.write(/^EHLO/i.test(data.toString()) ? '250 test\r\n' : '502 no\r\n');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  const mailer = new Mailer(
    parseEnv({
      DATABASE_URL: 'postgresql://localhost/unused',
      REDIS_URL: 'redis://localhost',
      WEB_ORIGIN: 'https://vault.test',
      AUTH_SECRET: 'a'.repeat(64),
      TOTP_ENCRYPTION_KEY: 'b'.repeat(64),
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String((server.address() as AddressInfo).port),
      SMTP_USER: 'mail-user',
      SMTP_PASSWORD: 'mail-password',
    }),
  );
  mailer.send({ to: 'ada@test.invalid', subject: 'x', text: 'secret-link' });
  await vi.waitFor(() => expect(log).toHaveBeenCalled(), 5_000);
  server.close();

  const wire = received.join('');
  expect(wire).toMatch(/STARTTLS/i);
  expect(wire).not.toMatch(/AUTH|MAIL FROM|secret-link/);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/ada@|secret-link|mail-password/);
});
