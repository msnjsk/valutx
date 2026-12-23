import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import type { Env } from '../config/env.js';

/**
 * Structured request logs by allow-list: id, method, path, status and duration. Headers, query
 * strings, bodies and client addresses are never passed to the logger, so there is nothing to
 * redact and a newly added sensitive field cannot leak by default.
 */
export function loggerParams(env: Env, stream?: DestinationStream): Params {
  const options = {
    level: env.LOG_LEVEL,
    // Always server-generated: a client-supplied id would allow log forging.
    genReqId: (_req: IncomingMessage, res: ServerResponse) => {
      const id = randomUUID();
      res.setHeader('x-request-id', id);
      return id;
    },
    serializers: {
      req: (req: { id: string; method: string; url: string }) => ({
        id: req.id,
        method: req.method,
        path: req.url.split('?', 1)[0],
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
    autoLogging: {
      ignore: (req: IncomingMessage) => req.url?.startsWith('/api/v1/health/') ?? false,
    },
  };
  return { pinoHttp: stream ? [options, stream] : options };
}
