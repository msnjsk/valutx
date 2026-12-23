// Creates .env from .env.example with random secrets. In an existing file it only adds settings that
// are missing, and never changes a value.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const target = new URL('../.env', import.meta.url);
const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const setting = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(example)?.[1];
const secret = (bytes = 24) => randomBytes(bytes).toString('hex');

const owner = secret();
const app = secret();
const redis = secret();
const database = `127.0.0.1:${setting('POSTGRES_PORT')}/${setting('POSTGRES_DB')}`;
const values = {
  POSTGRES_OWNER_PASSWORD: owner,
  POSTGRES_APP_PASSWORD: app,
  REDIS_PASSWORD: redis,
  MIGRATION_DATABASE_URL: `postgresql://vaultx_owner:${owner}@${database}`,
  DATABASE_URL: `postgresql://vaultx_app:${app}@${database}`,
  REDIS_URL: `redis://:${redis}@127.0.0.1:${setting('REDIS_PORT')}`,
  AUTH_SECRET: secret(32),
  TOTP_ENCRYPTION_KEY: secret(32),
};
const fill = (text) =>
  text.replace(/^([A-Z_]+)=$/gm, (line, name) => `${name}=${values[name] ?? ''}`);

if (existsSync(target)) {
  const present = new Set(readFileSync(target, 'utf8').match(/^[A-Z_]+(?==)/gm));
  const missing = example
    .split('\n')
    .filter((line) => /^[A-Z_]+=/.test(line) && !present.has(line.split('=', 1)[0]));
  if (missing.length > 0) appendFileSync(target, `\n${fill(missing.join('\n'))}\n`);
  const names = missing.map((line) => line.split('=', 1)[0]).join(', ');
  console.log(names ? `Added to .env: ${names}` : '.env is complete; left unchanged.');
} else {
  writeFileSync(target, fill(example), { mode: 0o600, flag: 'wx' });
  console.log('Created .env with random secrets.');
}
