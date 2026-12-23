import { describe, expect, it } from 'vitest';
import { handleMessage } from './messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const popup = { id: ID, origin: `chrome-extension://${ID}` };
const status = { type: 'vault-status' };

describe('handleMessage', () => {
  it('answers the popup', () => {
    expect(handleMessage(status, popup, ID)).toMatchObject({ vault: 'unavailable' });
  });

  it.each([
    ['another extension', { ...popup, id: 'p'.repeat(32) }],
    ['a content script', { ...popup, tab: { id: 1 } as chrome.tabs.Tab }],
    ['a web origin', { ...popup, origin: 'https://evil.example' }],
    ['a sender without origin', { id: ID }],
  ])('ignores %s', (_name, sender) => {
    expect(handleMessage(status, sender, ID)).toBeUndefined();
  });

  it.each([null, 'vault-status', {}, { type: 'export-vault' }])('ignores %j', (message) => {
    expect(handleMessage(message, popup, ID)).toBeUndefined();
  });
});
