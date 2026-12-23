import { STATUS_CODES } from 'node:http';
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { ApiErrorBody } from '@vaultx/shared-types';
import type { Request, Response } from 'express';
import { ApiException } from './api.exception.js';

function statusOf(exception: unknown): number {
  if (exception instanceof HttpException) return exception.getStatus();
  // Express middleware (body parser and similar) throws http-errors objects, not HttpException.
  const status = (exception as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : 500;
}

/**
 * Gives every error one shape. The text comes from the status code only, because exception messages
 * can quote request input or database internals. ApiException adds a code from a fixed list.
 */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const requestId = String(http.getRequest<Request & { id?: unknown }>().id ?? 'unknown');
    const status = statusOf(exception);

    if (status >= 500) {
      // Stack frames only: the first line of a stack repeats the message.
      const error = exception instanceof Error ? exception : undefined;
      const frames = error?.stack?.split('\n').filter((line) => /^\s+at /.test(line));
      this.logger.error(
        { requestId, errorName: error?.name ?? 'unknown', frames },
        'Unhandled error',
      );
    }
    if (response.headersSent) {
      response.end();
      return;
    }
    const message = STATUS_CODES[status] ?? 'Error';
    const known = exception instanceof ApiException ? exception : undefined;
    const code = known?.code ?? message.toLowerCase().replace(/[^a-z]+/g, '_');
    const body: ApiErrorBody = { error: { code, message, requestId } };
    if (known?.retryAfterSeconds) response.setHeader('Retry-After', known.retryAfterSeconds);
    response.status(status).json(body);
  }
}
