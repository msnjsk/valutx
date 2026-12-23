import { describe, expect, it } from 'vitest';
import { emailSchema, readinessReportSchema } from './index.js';

describe('emailSchema', () => {
  it('normalises case and surrounding whitespace', () => {
    expect(emailSchema.parse('  Ada@Example.COM ')).toBe('ada@example.com');
  });

  it.each(['', 'ada', 'ada@', `${'a'.repeat(250)}@example.com`])('rejects %j', (value) => {
    expect(emailSchema.safeParse(value).success).toBe(false);
  });
});

describe('readinessReportSchema', () => {
  it('rejects unexpected fields so that new server output is a deliberate change', () => {
    const report = { status: 'ok', version: '1', checks: { database: 'up', redis: 'up' } };
    expect(readinessReportSchema.safeParse(report).success).toBe(true);
    expect(readinessReportSchema.safeParse({ ...report, host: 'db-1' }).success).toBe(false);
  });
});
