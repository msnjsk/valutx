import { breachRangesSchema, sessionSchema } from '@vaultx/validation';
import { afterAll, beforeAll, beforeEach, expect, it, type MockInstance, vi } from 'vitest';
import { RangeSource } from '../src/breaches/range-source.js';
import { type Api, codeOf, startApi } from './harness.js';

let api: Api;
let source: MockInstance<RangeSource['fetch']>;
const entry = `${'0'.repeat(35)}:7`;
beforeAll(async () => {
  api = await startApi({ RATE_LIMIT_PER_MINUTE: '1000', BREACH_CHECK_ENABLED: 'true' });
  // The tests never contact the real service.
  source = vi.spyOn(api.app.get(RangeSource), 'fetch');
});
beforeEach(() => source.mockReset().mockResolvedValue([entry]));
afterAll(() => api.stop());

async function member(enabled = true) {
  const { browser } = await api.register();
  if (enabled) await browser.send('PATCH', '/account/settings', { breachCheckEnabled: true });
  return browser;
}
const ask = (browser: Awaited<ReturnType<typeof member>>, prefixes: unknown) =>
  browser.post('/breaches/ranges', { prefixes });

it('asks nobody before the user has turned it on, and after turning it off', async () => {
  const browser = await member(false);
  const session = async () => sessionSchema.parse((await browser.get('/auth/session')).body);
  expect(await session()).toMatchObject({ breachCheckEnabled: false, breachCheckAvailable: true });
  expect((await ask(browser, ['ABCDE'])).status).toBe(403);
  await browser.send('PATCH', '/account/settings', { breachCheckEnabled: true });
  expect((await session()).breachCheckEnabled).toBe(true);
  expect((await ask(browser, ['ABCDE'])).status).toBe(200);
  await browser.send('PATCH', '/account/settings', { breachCheckEnabled: false });
  expect((await ask(browser, ['ABCDE'])).status).toBe(403);
  expect(source).toHaveBeenCalledExactlyOnceWith('ABCDE');
});

it('needs a session', async () => {
  expect((await ask(new api.Browser(), ['ABCDE'])).status).toBe(401);
  expect(source).not.toHaveBeenCalled();
});

it('passes on five digits each and returns the lists', async () => {
  const reply = await ask(await member(), ['ABCDE', '01234', 'ABCDE']);
  expect(breachRangesSchema.parse(reply.body).ranges).toEqual([
    { prefix: 'ABCDE', entries: [entry] },
    { prefix: '01234', entries: [entry] },
  ]);
  expect(source.mock.calls).toEqual([['ABCDE'], ['01234']]);
});

it('refuses longer fingerprints, passwords, paths and too many at once', async () => {
  const browser = await member();
  const many = Array.from({ length: 11 }, (_, index) => `ABC${String(index).padStart(2, '0')}`);
  const whole = '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8';
  for (const prefixes of [[whole], ['hunter2'], ['../AB'], ['abcde'], [], many, 'ABCDE']) {
    expect((await ask(browser, prefixes)).status).toBe(400);
  }
  expect(source).not.toHaveBeenCalled();
});

it('neither logs nor stores what was asked', async () => {
  const browser = await member();
  source.mockRejectedValueOnce(new Error('No answer for C0FFE'));
  const reply = await ask(browser, ['C0FFE']);
  expect([reply.status, codeOf(reply)]).toEqual([503, 'breach_check_unavailable']);
  expect((await ask(browser, ['C0FFE'])).status).toBe(200);
  expect(api.logs.join('')).toContain('/breaches/ranges');
  expect(api.logs.join('')).not.toContain('C0FFE');
  const events = JSON.stringify((await browser.get('/account/activity')).body);
  expect(events).not.toContain('C0FFE');
});

it('stays off unless the administrator has turned it on', async () => {
  const closed = await startApi({ BREACH_CHECK_ENABLED: 'false' });
  try {
    const remote = vi.spyOn(closed.app.get(RangeSource), 'fetch');
    const { browser, session } = await closed.register();
    expect(session.breachCheckAvailable).toBe(false);
    await browser.send('PATCH', '/account/settings', { breachCheckEnabled: true });
    expect(codeOf(await ask(browser, ['ABCDE']))).toBe('breach_check_unavailable');
    expect(remote).not.toHaveBeenCalled();
  } finally {
    await closed.stop();
  }
});
