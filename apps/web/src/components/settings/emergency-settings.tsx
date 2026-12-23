'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Checkbox, Notice, SelectField, TextField } from '@vaultx/ui';
import { type Emergency, MAX_EMERGENCY_CONTACTS, WAITING_DAYS } from '@vaultx/validation';
import { errorText } from '@vaultx/vault-client';
import { useEffect, useState } from 'react';
import { Form } from '@/components/account/form';
import { ConfirmButton } from '@/components/vault/confirm';
import { api } from '@/lib/api';
import {
  agreeToBeContact,
  type Candidate,
  contactEmail,
  findContact,
  nameContact,
  ownCode,
} from '@/lib/emergency';
import { useAction } from '@/lib/use-action';
import { useSession, useVaultKey } from '@/lib/vault';
import { Block } from './block';
import { useProof } from './proof';
import { ReleasedVault } from './released-vault';

const KEY = ['account', 'emergency'];
const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const days = (number: number) => (number === 1 ? '1 day' : `${number} days`);

export function EmergencySettings() {
  const queries = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: () => api.emergency(), retry: false });
  const reload = () => queries.invalidateQueries({ queryKey: ['account'] });
  if (query.error) {
    return (
      <Block title="Emergency contacts">
        <Notice tone="bad">{errorText(query.error)}</Notice>
      </Block>
    );
  }
  if (!query.data) return null;
  return (
    <>
      <Contacts data={query.data} reload={reload} />
      <Owners data={query.data} reload={reload} />
      <OwnKey data={query.data} reload={reload} />
    </>
  );
}
interface Part {
  data: Emergency;
  reload: () => Promise<void>;
}

// ---------------------------------------------------------------- People who can open this vault

function Contacts({ data, reload }: Part) {
  const [adding, setAdding] = useState(false);
  return (
    <Block
      title="Emergency contacts"
      text="A person you trust can ask to read your vault, for example if something happens to you. You are told and can refuse. If you do not answer in the time that you choose, access is given."
    >
      <div className="flex flex-col items-start gap-4">
        <Notice tone="warn">
          The waiting time is kept by this server, not by the encryption. An administrator who works
          together with your contact could skip it. After access was given, your contact knows the
          key of your vault, and it cannot be replaced yet. Name only people you would trust with
          everything in it.
        </Notice>
        {data.contacts.length > 0 && (
          <ul className="w-full divide-y divide-line">
            {data.contacts.map((contact) => (
              <Contact key={contact.id} contact={contact} reload={reload} />
            ))}
          </ul>
        )}
        {adding ? (
          <AddContact
            onCancel={() => setAdding(false)}
            onAdded={async () => {
              await reload();
              setAdding(false);
            }}
          />
        ) : (
          data.contacts.length < MAX_EMERGENCY_CONTACTS && (
            <Button onClick={() => setAdding(true)}>Name a contact</Button>
          )
        )}
      </div>
    </Block>
  );
}

function Contact({
  contact,
  reload,
}: {
  contact: Emergency['contacts'][number];
  reload: () => Promise<void>;
}) {
  const key = useVaultKey();
  const session = useSession();
  const [email, setEmail] = useState('');
  const [allowing, setAllowing] = useState(false);
  const proof = useProof(session);
  const { busy, error, run } = useAction();
  useEffect(() => {
    let isActive = true;
    void contactEmail(key, contact).then(
      (found) => isActive && setEmail(found ?? 'Unknown contact'),
    );
    return () => {
      isActive = false;
    };
  }, [key, contact]);
  const { request, waitingDays, id } = contact;
  const refuse = () =>
    void run(async () => {
      await api.answerContact(id, { allow: false });
      await reload();
    });
  const allow = async () => {
    const { proof: proven } = await proof.prove();
    await api.answerContact(id, { allow: true, ...proven });
    proof.clear();
    setAllowing(false);
    await reload();
  };
  return (
    <li className="flex flex-col gap-2 py-3 text-sm">
      <div>
        <p className="font-medium break-all">{email}</p>
        <p className="text-ink-muted">Waiting time: {days(waitingDays)}.</p>
      </div>
      {request?.status === 'waiting' && (
        <Notice tone="warn">
          Asked for access on {time(request.requestedAt)}. Without an answer, access is given on{' '}
          {time(request.availableAt)}.
        </Notice>
      )}
      {request?.status === 'released' && (
        <Notice tone="warn">
          Can read your vault now. Ending the access stops new data only: everything until now may
          have been copied, so change your most important passwords afterwards.
        </Notice>
      )}
      {request?.status === 'refused' && (
        <p className="text-ink-muted">
          The request of {time(request.requestedAt)} was refused or ended.
        </p>
      )}
      {allowing ? (
        <Form
          busy={busy}
          error={error}
          submit="Give access now"
          onSubmit={() => void run(allow)}
          secondary={<Button onClick={() => setAllowing(false)}>Cancel</Button>}
        >
          {proof.fields}
        </Form>
      ) : (
        <>
          {error && <Notice tone="bad">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            {request?.status === 'waiting' && (
              <>
                <Button variant="primary" disabled={busy} onClick={refuse}>
                  Refuse
                </Button>
                <Button disabled={busy} onClick={() => setAllowing(true)}>
                  Give access now
                </Button>
              </>
            )}
            {request?.status === 'released' && (
              <Button variant="primary" disabled={busy} onClick={refuse}>
                End access
              </Button>
            )}
            <ConfirmButton
              aria-label={`Remove ${email}`}
              title="Remove this contact?"
              text={`${email} can no longer ask for your vault. What was already opened stays known.`}
              confirm="Remove contact"
              onConfirm={async () => {
                await api.removeContact(id);
                await reload();
              }}
            >
              Remove
            </ConfirmButton>
          </div>
        </>
      )}
    </li>
  );
}

function AddContact({ onCancel, onAdded }: { onCancel: () => void; onAdded: () => Promise<void> }) {
  const session = useSession();
  const key = useVaultKey();
  const proof = useProof(session);
  const [email, setEmail] = useState('');
  const [candidate, setCandidate] = useState<Candidate>();
  const [isSame, setIsSame] = useState(false);
  const [waiting, setWaiting] = useState<(typeof WAITING_DAYS)[number]>(7);
  const { busy, error, run } = useAction();
  const cancel = <Button onClick={onCancel}>Cancel</Button>;
  if (!candidate) {
    return (
      <div className="w-full">
        <Form
          busy={busy}
          error={error}
          submit="Continue"
          onSubmit={() => void run(async () => setCandidate(await findContact(email)))}
          secondary={cancel}
        >
          <TextField
            label="Email address of the contact"
            type="email"
            autoComplete="off"
            required
            hint="The person needs an account on this server, and has to agree under Settings, Recovery first."
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Form>
      </div>
    );
  }
  const save = async () => {
    await nameContact(session, key, candidate, waiting, await proof.prove());
    await onAdded();
  };
  return (
    <div className="w-full">
      <p className="mb-3 text-sm text-pretty">
        Call <span className="font-medium break-all">{candidate.email}</span> or meet in person, and
        let them read out their contact code. It must be exactly this one:
      </p>
      <Code text={candidate.code} />
      <Form
        busy={busy}
        error={error}
        submit="Name this contact"
        disabled={!isSame}
        onSubmit={() => void run(save)}
        secondary={cancel}
      >
        <Checkbox checked={isSame} onChange={(event) => setIsSame(event.target.checked)}>
          I heard the code from this person, not in a mail or a chat, and all groups are the same
        </Checkbox>
        <SelectField
          label="Give access without my answer after"
          options={WAITING_DAYS.map((number) => [String(number), days(number)] as const)}
          value={String(waiting)}
          onChange={(value) =>
            setWaiting(WAITING_DAYS.find((number) => String(number) === value) ?? 7)
          }
        />
        {proof.fields}
      </Form>
    </div>
  );
}

const Code = ({ text }: { text: string }) => (
  <p
    aria-label="Contact code"
    className="mb-4 grid grid-cols-3 gap-x-4 gap-y-1 rounded-md border border-line bg-canvas p-3 font-mono"
  >
    {text.split('-').map((group, index) => (
      <span key={index}>{group}</span>
    ))}
  </p>
);

// ---------------------------------------------------------------- Being a contact

function Owners({ data, reload }: Part) {
  const [open, setOpen] = useState<Emergency['owners'][number]>();
  const { busy, error, run } = useAction();
  if (data.owners.length === 0) return null;
  const act = (action: () => Promise<void>) => () =>
    void run(async () => {
      await action();
      await reload();
    });
  return (
    <Block
      title="Vaults you can ask for"
      text="These people named you as emergency contact. You can read their vault after access was given, and change nothing in it."
    >
      {error && <Notice tone="bad">{error}</Notice>}
      <ul className="divide-y divide-line">
        {data.owners.map((owner) => {
          const { id, email, waitingDays, request } = owner;
          const status = request?.status;
          return (
            <li key={id} className="flex flex-col gap-2 py-3 text-sm">
              <div>
                <p className="font-medium break-all">{email}</p>
                <p className="text-ink-muted">
                  {status === 'waiting' && request
                    ? `You asked for access. Without an answer it is given on ${time(request.availableAt)}.`
                    : status === 'released'
                      ? 'You can read this vault.'
                      : status === 'refused'
                        ? 'Your last request was refused or ended.'
                        : `Waiting time: ${days(waitingDays)}.`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {status === 'released' && (
                  <Button variant="primary" onClick={() => setOpen(owner)}>
                    Open vault
                  </Button>
                )}
                {status === 'waiting' && (
                  <Button disabled={busy} onClick={act(() => api.cancelAccess(id))}>
                    Take request back
                  </Button>
                )}
                {(status === undefined || status === 'refused') && (
                  <ConfirmButton
                    title="Ask for access?"
                    text={`${email} is told at once and can refuse. Without an answer you can read the vault after ${days(waitingDays)}.`}
                    confirm="Ask for access"
                    onConfirm={async () => {
                      await api.requestAccess(id);
                      await reload();
                    }}
                  >
                    Ask for access
                  </ConfirmButton>
                )}
                <ConfirmButton
                  title="Stop being this person’s contact?"
                  text={`${email} is told, and has to name you again if this was a mistake.`}
                  confirm="Stop"
                  onConfirm={async () => {
                    await api.removeContact(id);
                    await reload();
                  }}
                >
                  Stop
                </ConfirmButton>
              </div>
            </li>
          );
        })}
      </ul>
      {open && data.ownKey && (
        <ReleasedVault
          entryId={open.id}
          email={open.email}
          sealedPrivateKey={data.ownKey.sealedPrivateKey}
          onClose={() => setOpen(undefined)}
        />
      )}
    </Block>
  );
}

function OwnKey({ data, reload }: Part) {
  const session = useSession();
  const key = useVaultKey();
  const proof = useProof(session);
  const [code, setCode] = useState<string>();
  const [falseKey, setFalseKey] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const { busy, error, run } = useAction();
  const { ownKey } = data;
  useEffect(() => {
    if (!ownKey) return;
    let isActive = true;
    ownCode(session, key, ownKey).then(
      (text) => isActive && setCode(text),
      (failure: unknown) => isActive && setFalseKey(errorText(failure)),
    );
    return () => {
      isActive = false;
    };
  }, [ownKey, session, key]);

  if (!ownKey) {
    const agree = async () => {
      const { proof: proven } = await proof.prove();
      await agreeToBeContact(session, key, proven);
      proof.clear();
      await reload();
    };
    return (
      <Block
        title="Be a contact for somebody else"
        text="After you agree, other people on this server who know your email address can find you and name you as their emergency contact."
      >
        <Form busy={busy} error={error} submit="Agree" onSubmit={() => void run(agree)}>
          {proof.fields}
        </Form>
      </Block>
    );
  }
  const stop = async () => {
    const { proof: proven } = await proof.prove();
    await api.removeContactKey(proven);
    proof.clear();
    setStopping(false);
    await reload();
  };
  return (
    <Block
      title="Your contact code"
      text="Read it out by telephone or in person to somebody who wants to name you. Do not send it by mail or chat: the code protects both of you from a false key."
    >
      {falseKey && <Notice tone="bad">{falseKey}</Notice>}
      {code && <Code text={code} />}
      {stopping ? (
        <Form
          busy={busy}
          error={error}
          submit="Stop for everybody"
          onSubmit={() => void run(stop)}
          secondary={<Button onClick={() => setStopping(false)}>Cancel</Button>}
        >
          <p className="text-sm">Everybody who named you loses you as contact and is told.</p>
          {proof.fields}
        </Form>
      ) : (
        <Button onClick={() => setStopping(true)}>Stop being a contact</Button>
      )}
    </Block>
  );
}
