import { Agent, request } from 'node:https';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { BREACH_ENTRY } from '@vaultx/validation';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

const HOST = 'api.pwnedpasswords.com';
const TIMEOUT_MS = 8000;
const MAX_BYTES = 500_000;

/** Throws if the text is anything else than a list, for example the page of a proxy. */
export function parseRange(text: string): string[] {
  const entries = text.split(/\r?\n/).filter(Boolean);
  if (entries.length === 0 || !entries.every((entry) => BREACH_ENTRY.test(entry))) {
    throw new Error('Not a range');
  }
  return entries;
}

/** Pwned Passwords. The address is fixed, so no input can direct a request elsewhere. */
@Injectable()
export class RangeSource implements OnModuleDestroy {
  private readonly agent = new Agent({ keepAlive: true, maxSockets: 10 });

  constructor(@Inject(ENV) private readonly env: Env) {}

  onModuleDestroy(): void {
    this.agent.destroy();
  }

  /** Sends five digits and nothing about the user. The caller has checked the format. */
  fetch(prefix: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          agent: this.agent,
          // In containers a relay stands between. The certificate must still be that of HOST.
          host: this.env.BREACH_CHECK_CONNECT_HOST ?? HOST,
          port: 443,
          servername: HOST,
          minVersion: 'TLSv1.2',
          path: `/range/${prefix}`,
          headers: {
            host: HOST,
            'user-agent': 'password-manager-breach-check',
            // Fills the answer up to a similar length, so that the length does not show the prefix.
            'add-padding': 'true',
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
        (response) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (part: string) => {
            text += part;
            if (text.length > MAX_BYTES) response.destroy(new Error('Too long'));
          });
          response.on('error', reject);
          response.on('end', () => {
            try {
              if (response.statusCode !== 200) throw new Error('Unexpected status');
              resolve(parseRange(text));
            } catch (error) {
              reject(error as Error);
            }
          });
        },
      );
      outgoing.on('error', reject);
      outgoing.end();
    });
  }
}
