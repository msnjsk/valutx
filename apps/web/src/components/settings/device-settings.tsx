'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Notice, TextField } from '@vaultx/ui';
import type { AccountEvent, Device } from '@vaultx/validation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { errorText } from '@vaultx/vault-client';
import { useAction } from '@/lib/use-action';
import { useSession, useVault } from '@/lib/vault';
import { useSignOut } from '@/components/sign-out';
import { Form } from '@/components/account/form';
import { Block } from './block';

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const TYPE: Record<Device['type'], string> = {
  WEB: 'Web browser',
  BROWSER_EXTENSION: 'Browser extension',
  MOBILE: 'Mobile app',
};
const DEVICES = ['account', 'devices'];

const useDevices = () =>
  useQuery({ queryKey: DEVICES, queryFn: () => api.devices(), retry: false });

function Status({ query }: { query: { isPending: boolean; error: Error | null } }) {
  if (query.error) return <Notice tone="bad">{errorText(query.error)}</Notice>;
  if (query.isPending) return <p className="text-sm text-ink-muted">Loading</p>;
  return null;
}

export function DeviceSettings() {
  const query = useDevices();
  return (
    <Block
      title="Your devices"
      text="Revoking a device signs it out at once, and it must sign in again as a new device. A copy of the vault for offline use is deleted there as soon as it reaches the server, not before. What it has already shown or copied cannot be taken back."
    >
      <Status query={query} />
      <ul className="divide-y divide-line">
        {query.data?.map((device) => (
          <DeviceRow key={device.id} device={device} />
        ))}
      </ul>
    </Block>
  );
}

function DeviceRow({ device }: { device: Device }) {
  const { deviceId } = useSession();
  const { refresh } = useVault();
  const queries = useQueryClient();
  const [mode, setMode] = useState<'view' | 'rename' | 'revoke'>('view');
  const [name, setName] = useState(device.name);
  const { busy, error, run } = useAction();
  const current = device.id === deviceId;
  const finish = async () => {
    setMode('view');
    if (mode === 'revoke' && current) await refresh();
    else await queries.invalidateQueries({ queryKey: ['account'] });
  };
  const cancel = <Button onClick={() => setMode('view')}>Cancel</Button>;
  return (
    <li className="py-3 text-sm">
      <p className="font-medium">
        {device.name}
        {current && <span className="font-normal text-good"> (this device)</span>}
      </p>
      <p className="text-ink-muted">
        {TYPE[device.type]}: {[device.browser, device.os].filter(Boolean).join(', ') || 'unknown'}
        {device.sessions.length > 0 ? ', signed in' : ', signed out'}
        {device.trustedUntil && `, no code needed until ${time(device.trustedUntil)}`}
      </p>
      <p className="text-ink-muted">
        Last active {time(device.lastActiveAt)}.{' '}
        {device.lastSyncedAt
          ? `Last synced ${time(device.lastSyncedAt)}.`
          : 'Never synced the vault.'}{' '}
        Added {time(device.createdAt)}.
      </p>
      {mode === 'view' && (
        <div className="mt-2 flex gap-2">
          <Button aria-label={`Rename ${device.name}`} onClick={() => setMode('rename')}>
            Rename
          </Button>
          <Button aria-label={`Revoke ${device.name}`} onClick={() => setMode('revoke')}>
            Revoke
          </Button>
        </div>
      )}
      {mode !== 'view' && (
        <div className="mt-3">
          <Form
            busy={busy}
            error={error}
            submit={mode === 'rename' ? 'Save name' : 'Revoke device'}
            secondary={cancel}
            onSubmit={() =>
              void run(async () => {
                if (mode === 'rename') await api.renameDevice(device.id, name);
                else await api.revokeDevice(device.id);
                await finish();
              })
            }
          >
            {mode === 'rename' ? (
              <TextField
                label="Device name"
                hint="Stored unencrypted, so the server can read it."
                required
                maxLength={100}
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            ) : (
              <p>{current ? 'This signs you out here.' : 'This signs the device out.'}</p>
            )}
          </Form>
        </div>
      )}
    </li>
  );
}

const EVENTS: Record<AccountEvent, string> = {
  'account.created': 'Account created',
  'login.succeeded': 'Signed in',
  'login.failed': 'Wrong password entered',
  'login.code_failed': 'Wrong code entered',
  'session.ended': 'Session ended',
  'session.others_ended': 'All other sessions ended',
  'device.added': 'New device added',
  'device.renamed': 'Device renamed',
  'device.revoked': 'Device revoked',
  'password.changed': 'Master password changed',
  'two_factor.enabled': 'Two-factor authentication turned on',
  'two_factor.disabled': 'Two-factor authentication turned off',
  'two_factor.codes_replaced': 'Recovery codes replaced',
  'two_factor.code_used': 'Recovery code used',
  'recovery_key.created': 'Recovery key created',
  'recovery_key.removed': 'Recovery key removed',
  'recovery_key.used': 'Recovery key used to set a new password',
  'share.created': 'Link shared',
  'share.revoked': 'Shared link revoked',
  'share.opened': 'Shared link opened for the first time',
  'emergency.key_created': 'Agreed to be an emergency contact',
  'emergency.key_removed': 'Stopped being an emergency contact',
  'emergency.contact_added': 'Emergency contact named',
  'emergency.contact_removed': 'Emergency contact removed',
  'emergency.requested': 'Emergency access requested by a contact',
  'emergency.allowed': 'Emergency access allowed',
  'emergency.refused': 'Emergency access refused or ended',
  'emergency.released': 'Emergency access given after the waiting time',
  'emergency.opened': 'Vault opened by an emergency contact',
};

export function SessionSettings() {
  const { sessionId } = useSession();
  const { signOut, dialog } = useSignOut();
  const queries = useQueryClient();
  const devices = useDevices();
  const activity = useQuery({
    queryKey: ['account', 'activity'],
    queryFn: () => api.activity(),
    retry: false,
  });
  const { busy, error, run } = useAction();
  const sessions = (devices.data ?? []).flatMap((device) =>
    device.sessions.map((session) => ({ ...session, device: device.name })),
  );
  const change = (action: () => Promise<void>) =>
    void run(async () => {
      await action();
      await queries.invalidateQueries({ queryKey: ['account'] });
    });
  return (
    <>
      <Block title="Open sessions">
        <Status query={devices} />
        {error && <Notice tone="bad">{error}</Notice>}
        <ul className="mb-3 divide-y divide-line">
          {sessions.map(({ id, device, createdAt, lastUsedAt }) => (
            <li key={id} className="flex items-center justify-between gap-4 py-3 text-sm">
              <div>
                <p className="font-medium">{device}</p>
                <p className="text-ink-muted">
                  Since {time(createdAt)}, last used {time(lastUsedAt)}
                </p>
              </div>
              {id === sessionId ? (
                <span className="shrink-0 text-good">This session</span>
              ) : (
                <Button
                  disabled={busy}
                  aria-label={`End session on ${device}`}
                  onClick={() => change(() => api.endSession(id))}
                >
                  End
                </Button>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          {sessions.length > 1 && (
            <Button disabled={busy} onClick={() => change(() => api.endOtherSessions())}>
              End all other sessions
            </Button>
          )}
          <Button
            disabled={busy}
            onClick={() =>
              change(async () => {
                await api.endOtherSessions();
                signOut();
              })
            }
          >
            Sign out everywhere
          </Button>
        </div>
        {dialog}
      </Block>
      <Block title="Recent activity" text="The last 50 events. Older than 180 days are deleted.">
        <Status query={activity} />
        <ul className="divide-y divide-line">
          {activity.data?.map(({ id, event, createdAt, ipAddress }) => (
            <li key={id} className="py-2 text-sm">
              <p>{event in EVENTS ? EVENTS[event as AccountEvent] : event}</p>
              <p className="text-ink-muted">
                {time(createdAt)}
                {ipAddress && `, from ${ipAddress}`}
              </p>
            </li>
          ))}
        </ul>
      </Block>
    </>
  );
}
