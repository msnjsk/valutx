import { createApiClient } from '@vaultx/api-client';

let signedOut: () => void = () => undefined;
/** One listener: the vault provider. */
export function onSignedOut(listener: () => void): () => void {
  signedOut = listener;
  return () => {
    signedOut = () => undefined;
  };
}

export const api = createApiClient({ baseUrl: '/api/v1', onSignedOut: () => signedOut() });
