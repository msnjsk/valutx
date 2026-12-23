'use client';
import { Button, Notice, Panel } from '@vaultx/ui';
import { api } from '@/lib/api';
import { countOf } from '@/lib/health';
import { useAction } from '@/lib/use-action';
import { useSession, useVault } from '@/lib/vault';
import { useVaultHealth } from '@/lib/vault-health';

export function BreachPanel() {
  const { breachCheckAvailable, breachCheckEnabled } = useSession();
  const { refresh } = useVault();
  const { report, unchecked, checkedAt, checking, error, check } = useVaultHealth();
  const setting = useAction();
  const turn = (enabled: boolean) => () =>
    void setting.run(async () => {
      await api.updateSettings({ breachCheckEnabled: enabled });
      await refresh();
    });

  if (!breachCheckAvailable) {
    return (
      <Panel title="Known leaks">
        <p className="px-4 py-3 text-sm text-ink-muted">
          This server does not offer the check against known leaks. The administrator can turn it
          on.
        </p>
      </Panel>
    );
  }
  const total = report?.passwords ?? 0;
  const compromised = report ? countOf(report, 'breached') : 0;
  return (
    <Panel title="Known leaks">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        {!breachCheckEnabled ? (
          <>
            <p>
              Compare your passwords with the leaked ones that the service Have I Been Pwned has
              collected. This is off until you turn it on.
            </p>
            <Privacy />
            <Button
              variant="primary"
              className="self-start"
              disabled={setting.busy}
              onClick={turn(true)}
            >
              Turn on
            </Button>
          </>
        ) : (
          <>
            <p role="status">
              {checking
                ? `Checked ${checking.done} of ${checking.total} different passwords`
                : checkedAt
                  ? `${compromised === 0 ? 'None of the checked passwords was found' : `Items with a leaked password: ${compromised}`}. Checked at ${checkedAt.toLocaleTimeString(undefined, { timeStyle: 'short' })}.`
                  : 'Not checked since you unlocked the vault.'}
            </p>
            {!checking && checkedAt && unchecked > 0 && (
              <p className="text-ink-muted">Passwords added or changed since then: {unchecked}.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={Boolean(checking) || total === 0} onClick={check}>
                {checking ? 'Checking' : checkedAt ? 'Check again' : 'Check now'}
              </Button>
              <Button disabled={setting.busy || Boolean(checking)} onClick={turn(false)}>
                Turn off
              </Button>
            </div>
            <p className="text-ink-muted">
              A password that is not found can still have leaked: the list has only passwords from
              leaks that became public. The result is not saved and is gone when the vault locks.
            </p>
            <details>
              <summary className="cursor-pointer text-accent-ink">What is sent</summary>
              <div className="pt-2">
                <Privacy />
              </div>
            </details>
          </>
        )}
        {(error ?? setting.error) && <Notice tone="bad">{error ?? setting.error}</Notice>}
      </div>
    </Panel>
  );
}

const Privacy = () => (
  <p className="text-ink-muted">
    Your passwords never leave this device. For each one, the first 5 of the 40 characters of its
    fingerprint (SHA-1) go to this VaultX server, which asks Have I Been Pwned for all leaked
    fingerprints with the same beginning. That service sees the address of this server, not yours.
    This server knows who asks, and the 5 characters would make guessing a weak password easier for
    someone who controls it.
  </p>
);
