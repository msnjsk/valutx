import { expect, it } from 'vitest';
import { describeClient, deviceName } from './client.js';

it.each([
  ['Mozilla/5.0 (Windows NT 10.0; Win64) Chrome/156.0 Safari/537.36 Edg/156.0', 'Edge on Windows'],
  ['Mozilla/5.0 (Linux; Android 16) Chrome/156.0 Mobile Safari/537.36', 'Chrome on Android'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 26 like Mac OS X) Version/26 Safari/604', 'Safari on iOS'],
  ['Mozilla/5.0 (X11; Linux x86_64; rv:150) Gecko/20100101 Firefox/150.0', 'Firefox on Linux'],
  ['<script>alert(1)</script>', 'Browser'],
  [undefined, 'Browser'],
])('describes %s', (userAgent, name) => {
  expect(deviceName(describeClient('::1', userAgent))).toBe(name);
});
