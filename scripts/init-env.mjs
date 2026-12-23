// Creates .env from .env.example with random secrets. Never overwrites an existing file.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const target = new URL('../.env', import.meta.url);
if (existsSync(target)) {
  console.log('.env already exists; left unchanged.');
  process.exit(0);
}

const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const setting = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(example)?.[1];
const secret = () => randomBytes(24).toString('hex');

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
};

const content = example.replace(/^([A-Z_]+)=$/gm, (line, name) => `${name}=${values[name] ?? ''}`);
writeFileSync(target, content, { mode: 0o600, flag: 'wx' });
console.log('Created .env with random secrets.');
