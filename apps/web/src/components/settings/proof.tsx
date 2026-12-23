'use client';
import type { WrappingKey } from '@vaultx/crypto';
import type { Proof } from '@vaultx/api-client';
import { PasswordField } from '@vaultx/ui';
import type { Session } from '@vaultx/validation';
import { type ReactNode, useState } from 'react';
import { CodeField } from '@/components/account/form';
import { passwordKeys } from '@vaultx/vault-client';

/** Asks for the password, and the code if needed, before a sensitive change. */
export function useProof(session: Session): {
  fields: ReactNode;
  prove: () => Promise<{ proof: Proof; wrappingKey: WrappingKey }>;
  clear: () => void;
} {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const fields = (
    <>
      <PasswordField
        label="Current master password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {session.twoFactorEnabled && <CodeField value={code} onChange={setCode} />}
    </>
  );
  const prove = async () => {
    const { authenticationKey, wrappingKey } = await passwordKeys(password, session);
    return { proof: { authenticationKey, code: code.trim() || undefined }, wrappingKey };
  };
  const clear = () => {
    setPassword('');
    setCode('');
  };
  return { fields, prove, clear };
}
