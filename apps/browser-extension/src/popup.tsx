import { Logo } from '@vaultx/ui';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { VaultStatusRequest, VaultStatusResponse } from './messages';
import './popup.css';

function Popup() {
  const [status, setStatus] = useState<'loading' | 'failed' | VaultStatusResponse>('loading');

  useEffect(() => {
    const request: VaultStatusRequest = { type: 'vault-status' };
    chrome.runtime
      .sendMessage<VaultStatusRequest, VaultStatusResponse | undefined>(request)
      .then((response) => setStatus(response ?? 'failed'))
      .catch(() => setStatus('failed'));
  }, []);

  return (
    <main className="p-4">
      <h1 className="flex items-center gap-2.5 font-semibold">
        <Logo />
        VaultX
      </h1>
      <p role="status" className="mt-4 text-sm text-ink-muted">
        {status === 'loading' && 'Checking the vault.'}
        {status === 'failed' &&
          'The extension did not respond. Reload it from the extensions page.'}
        {typeof status === 'object' &&
          'Foundation build. The vault, autofill and generator are not available yet.'}
      </p>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('popup.html has no #root element');
createRoot(root).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
