import { RequestMethod } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { MAX_REQUEST_BYTES, UPLOAD_SEGMENT_BYTES } from '@vaultx/validation';
import cookieParser from 'cookie-parser';
import { json, type NextFunction, raw, type Request, type Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { Env } from './config/env.js';
import { APP_VERSION } from './version.js';

/** Shared by main.ts and the tests so that both run the same HTTP configuration. */
export function configureApp(app: NestExpressApplication, env: Env): void {
  app.useLogger(app.get(Logger));
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.setGlobalPrefix('api/v1', { exclude: [{ path: 'api/docs', method: RequestMethod.GET }] });
  app.enableShutdownHooks();

  // Swagger UI needs inline styles; every other response is JSON and may load nothing at all.
  const strict = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    referrerPolicy: { policy: 'no-referrer' },
  });
  const docs = helmet({ referrerPolicy: { policy: 'no-referrer' } });
  app.use((...args: Parameters<typeof strict>) => {
    const isDocs = env.API_DOCS_ENABLED && args[0].url?.startsWith('/api/docs');
    return isDocs ? docs(...args) : strict(...args);
  });

  // Changes to the vault can carry long notes. All other requests stay at 100 KB. The wrapper is
  // needed: Nest looks for a parser by its name and would leave out its own.
  const largeBody = json({ limit: MAX_REQUEST_BYTES });
  app.use('/api/v1/vault/changes', (req: Request, res: Response, next: NextFunction) =>
    largeBody(req, res, next),
  );
  const segment = raw({ type: 'application/octet-stream', limit: UPLOAD_SEGMENT_BYTES });
  app.use('/api/v1/vault/attachments', (req: Request, res: Response, next: NextFunction) =>
    segment(req, res, next),
  );
  // A share is larger than other requests, but far smaller than a set of changes.
  const share = json({ limit: 400_000 });
  app.use('/api/v1/shares', (req: Request, res: Response, next: NextFunction) =>
    share(req, res, next),
  );
  app.use(cookieParser());

  // Answers hold account data. nginx and browsers must not keep them.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // CORS stays disabled: the web app is same-origin, and the extension asks the user for access to
  // this server, after which the browser lets it read the answers.

  if (env.API_DOCS_ENABLED) {
    const config = new DocumentBuilder().setTitle('VaultX API').setVersion(APP_VERSION).build();
    SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, config));
  }
}
