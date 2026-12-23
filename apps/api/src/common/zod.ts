import { applyDecorators, BadRequestException, Body, type PipeTransform } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';

class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    // No details: they could quote the input. The client checks with the same schema.
    if (!result.success) throw new BadRequestException();
    return result.data;
  }
}

/** Request body, validated against a schema of packages/validation. */
export const ZodBody = (schema: z.ZodType) => Body(new ZodPipe(schema));

/** Describes the same schema in the OpenAPI page. */
export const ApiZodBody = (schema: z.ZodType) =>
  applyDecorators(ApiBody({ schema: z.toJSONSchema(schema, { io: 'input' }) as object }));

export const fromBase64Url = (text: string) => new Uint8Array(Buffer.from(text, 'base64url'));
export const toBase64Url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
