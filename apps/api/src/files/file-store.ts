import { mkdir, open, rm, stat, statfs } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

const isMissing = (error: unknown) => (error as { code?: unknown } | null)?.code === 'ENOENT';

/**
 * Encrypted files on the disk, outside the database. Names are random ids that the server chose, so no
 * part of a path ever comes from a request.
 */
@Injectable()
export class FileStore {
  private readonly logger = new Logger(FileStore.name);
  private readonly folder: string;

  constructor(@Inject(ENV) env: Env) {
    this.folder = resolve(env.ATTACHMENTS_DIR);
  }

  private path(key: string): string {
    if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error('Unexpected storage key');
    return join(this.folder, key.slice(0, 2), key);
  }

  /** Zero for a file that does not exist. */
  async size(key: string): Promise<number> {
    try {
      return (await stat(this.path(key))).size;
    } catch (error) {
      if (isMissing(error)) return 0;
      throw error;
    }
  }

  async write(key: string, position: number, data: Uint8Array): Promise<void> {
    const path = this.path(key);
    await mkdir(join(path, '..'), { recursive: true });
    const file = await open(path, position === 0 ? 'w' : 'r+', 0o600);
    try {
      let done = 0;
      while (done < data.length) {
        const { bytesWritten } = await file.write(data, done, data.length - done, position + done);
        done += bytesWritten;
      }
      await file.sync();
    } finally {
      await file.close();
    }
  }

  /** Null if the file is missing or shorter, for example after a restore without the files. */
  async read(key: string, position: number, length: number): Promise<Buffer | null> {
    try {
      const file = await open(this.path(key), 'r');
      try {
        const buffer = Buffer.alloc(length);
        let done = 0;
        while (done < length) {
          const { bytesRead } = await file.read(buffer, done, length - done, position + done);
          if (bytesRead === 0) return null;
          done += bytesRead;
        }
        return buffer;
      } finally {
        await file.close();
      }
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  /** Of the disk that holds the files, not of one user. */
  async space(): Promise<{ freeBytes: number; totalBytes: number }> {
    await mkdir(this.folder, { recursive: true });
    const { bavail, blocks, bsize } = await statfs(this.folder);
    return { freeBytes: bavail * bsize, totalBytes: blocks * bsize };
  }

  /** After the row is gone. A file that stays behind wastes space but can be read by nobody. */
  async remove(keys: string[]): Promise<void> {
    for (const key of keys) {
      await rm(this.path(key), { force: true }).catch(() => {
        this.logger.warn({ key }, 'A deleted file could not be removed from the disk');
      });
    }
  }
}
