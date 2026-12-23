/** A running API on the development database, and clients that behave like browsers. */
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { KDF_PROFILES } from '@vaultx/crypto';
import { apiErrorBodySchema, type Credentials, sessionSchema } from '@vaultx/validation';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { parseEnv } from '../src/config/env.js';
import { PrismaService } from '../src/infrastructure/prisma.service.js';
import { type Mail, Mailer } from '../src/mail/mailer.js';

process.loadEnvFile(new URL('../../../.env', import.meta.url));

export const random = (length: number) => randomBytes(length).toString('base64url');
/** For tests about accounts. Tests about keys use the real client functions. */
export const randomCredentials = (): Credentials => ({
  kdf: { ...KDF_PROFILES.standard },
  kdfSalt: random(16),
  authenticationKey: random(32),
  wrappedVaultKey: random(126),
});

export interface Reply {
  status: number;
  body: unknown;
  text: string;
  bytes: Buffer;
  headers: Headers;
}
export const codeOf = (reply: Reply) => apiErrorBodySchema.parse(reply.body).error.code;

export async function startApi(overrides: Record<string, string> = {}) {
  const filesDir = await mkdtemp(join(tmpdir(), 'vaultx-test-'));
  const env = parseEnv({
    ...process.env,
    ATTACHMENTS_DIR: filesDir,
    NODE_ENV: 'test',
    LOG_LEVEL: 'debug',
    // Each test client gets its own address, as behind nginx.
    TRUST_PROXY_HOPS: '1',
    WEB_ORIGIN: 'http://127.0.0.1:3100',
    REGISTRATION_ENABLED: 'true',
    ...overrides,
  });
  const logs: string[] = [];
  const mails: Mail[] = [];
  const module = await Test.createTestingModule({
    imports: [AppModule.forRoot(env, { write: (line) => void logs.push(line) })],
  })
    .overrideProvider(Mailer)
    .useValue({ available: true, send: (mail: Mail) => void mails.push(mail) })
    .compile();
  const app = module.createNestApplication<NestExpressApplication>();
  configureApp(app, env);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  const db = app.get(PrismaService);
  const emails: string[] = [];

  class Browser {
    readonly cookies = new Map<string, string>();
    readonly replies: Reply[] = [];
    ip = `2001:db8:${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}::1`;
    origin: string | null = env.WEB_ORIGIN;
    /** Of the extension, which has no cookies. */
    bearer: string | undefined;

    async send(method: string, path: string, body?: unknown): Promise<Reply> {
      const headers: Record<string, string> = {
        'x-forwarded-for': this.ip,
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/156.0 Safari/537.36',
        cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      };
      if (this.bearer) headers['authorization'] = `Bearer ${this.bearer}`;
      if (this.origin) headers['origin'] = this.origin;
      const isBinary = Buffer.isBuffer(body);
      if (body !== undefined) {
        headers['content-type'] = isBinary ? 'application/octet-stream' : 'application/json';
      }
      const response = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
        method,
        headers,
        body: body === undefined ? null : isBinary ? body : JSON.stringify(body),
      });
      for (const cookie of response.headers.getSetCookie()) {
        const [pair = ''] = cookie.split(';', 1);
        const [name = '', value = ''] = pair.split('=');
        if (value) this.cookies.set(name, value);
        else this.cookies.delete(name);
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const isJson = response.headers.get('content-type')?.includes('json');
      const text = bytes.toString('utf8');
      const reply = {
        status: response.status,
        body: text && isJson ? (JSON.parse(text) as unknown) : undefined,
        text,
        bytes,
        headers: response.headers,
      };
      this.replies.push(reply);
      return reply;
    }
    get = (path: string) => this.send('GET', path);
    post = (path: string, body: unknown = {}) => this.send('POST', path, body);

    /** Copy of the cookies, as a thief would have. */
    clone(): Browser {
      const copy = new Browser();
      for (const [name, value] of this.cookies) copy.cookies.set(name, value);
      return copy;
    }
  }

  const newEmail = () => {
    const email = `${randomUUID()}@test.invalid`;
    emails.push(email);
    return email;
  };

  async function mailTo(email: string, subject: RegExp): Promise<Mail> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const mail = mails.findLast((entry) => entry.to === email && subject.test(entry.subject));
      if (mail) return mail;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('No such mail');
  }

  async function linkToken(browser: Browser, email: string): Promise<string> {
    await browser.post('/auth/register/start', { email });
    const { text } = await mailTo(email, /Confirm/);
    return /#token=([\w-]{43})/.exec(text)?.[1] ?? '';
  }

  /** Registered and signed in. */
  async function register(input: { credentials?: Credentials; userId?: string } = {}) {
    const browser = new Browser();
    const email = newEmail();
    const credentials = input.credentials ?? randomCredentials();
    const reply = await browser.post('/auth/register/finish', {
      token: await linkToken(browser, email),
      userId: input.userId ?? randomUUID(),
      vaultId: randomUUID(),
      credentials,
    });
    if (reply.status !== 201) throw new Error(`Registration failed: ${reply.status}`);
    const session = sessionSchema.parse(reply.body);
    const { authenticationKey } = credentials;
    return { browser, email, credentials, session, proof: { authenticationKey } };
  }

  async function stop() {
    const users = await db.user.findMany({ where: { email: { in: emails } } });
    const ids = users.map(({ id }) => id);
    await db.auditLog.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.emailVerification.deleteMany({ where: { email: { in: emails } } });
    await app.close();
    await rm(filesDir, { recursive: true, force: true });
  }

  return {
    app,
    db,
    env,
    filesDir,
    logs,
    mails,
    Browser,
    newEmail,
    mailTo,
    linkToken,
    register,
    stop,
  };
}
export type Api = Awaited<ReturnType<typeof startApi>>;
