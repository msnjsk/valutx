'use client';
import { Button, EmptyState, Panel } from '@vaultx/ui';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ADVICE } from '@/lib/advice';
import { countOf, passwordSince, type Problem, PROBLEMS } from '@/lib/health';
import { accountOf, typeLabel, websiteOf } from '@/lib/items';
import { useVaultHealth } from '@/lib/vault-health';
import type { VaultItem } from '@/lib/vault-store';
import { BreachPanel } from './breach-panel';
import { WhenLoaded } from './data-notice';
import { useItemPanel } from './item-panel';
import { Recommendations } from './recommendations';
import { Stats, UNKNOWN } from './stats';

export function SecurityCentre() {
  return (
    <WhenLoaded>
      <Report />
    </WhenLoaded>
  );
}

function Report() {
  const { report, checkedAt, checking } = useVaultHealth();
  const ready = Boolean(report);
  useEffect(() => {
    // The lists do not exist yet when the browser looks for the target of a link.
    if (ready && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [ready]);
  const count = (problem: Problem) => (report ? countOf(report, problem) : UNKNOWN);
  const found = report ? PROBLEMS.filter((problem) => countOf(report, problem) > 0) : [];
  return (
    <>
      <Stats
        values={[
          ['Security score', report?.score ?? UNKNOWN],
          ['Passwords', report?.passwords ?? UNKNOWN],
          ['Strong', report?.strong ?? UNKNOWN],
          ['Weak', count('weak')],
          ['Reused', count('reused')],
          ['Old', count('old')],
          ['Compromised', checkedAt || checking ? count('breached') : UNKNOWN],
        ]}
      />
      <div className="mb-4 grid items-start gap-4 lg:grid-cols-2">
        <Recommendations />
        <div className="flex flex-col gap-4">
          <BreachPanel />
          <Panel title="How the score is counted">
            <p className="px-4 py-3 text-sm text-ink-muted">
              The average of all passwords, from 0 to 100. A weak or compromised password counts 0,
              a reused one 40, an old one 80, any other 100. Weak means that about ten billion
              guesses or fewer are enough. All of this is worked out on this device.
            </p>
          </Panel>
        </div>
      </div>
      <div className="flex flex-col gap-4">
        {report &&
          found.map((problem) => (
            <ProblemList key={problem} problem={problem} groups={report.groups[problem]} />
          ))}
        {report && found.length === 0 && (
          <div className="rounded-lg border border-line bg-surface">
            <EmptyState
              icon={ShieldCheck}
              title={report.passwords === 0 ? 'No passwords to check yet' : 'No problems found'}
            >
              {report.passwords === 0
                ? 'Save a login or a Wi-Fi password. Checks run on this device.'
                : 'Every saved password passed the checks that ran.'}
            </EmptyState>
          </div>
        )}
      </div>
    </>
  );
}

const FIRST = 20;

function ProblemList({ problem, groups }: { problem: Problem; groups: VaultItem[][] }) {
  const { show } = useItemPanel();
  const [all, setAll] = useState(false);
  const total = groups.flat().length;
  let left = all ? Infinity : FIRST;
  const visible = groups.flatMap((group) => {
    const part = group.slice(0, left);
    left -= part.length;
    return part.length > 0 ? [part] : [];
  });
  return (
    <div id={problem} className="scroll-mt-20">
      <Panel title={`${ADVICE[problem].title} (${total})`}>
        <p className="px-4 pt-3 text-sm text-pretty text-ink-muted">{ADVICE[problem].text}</p>
        <div className="divide-y divide-line">
          {visible.map((group) => (
            <ul key={group[0]?.id} className="p-1.5">
              {group.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => show(item.id)}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm hover:bg-hover"
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {item.content.title}
                    </span>
                    <span className="max-w-1/2 truncate text-ink-muted">
                      {problem === 'old'
                        ? new Date(passwordSince(item)).toLocaleDateString()
                        : [accountOf(item), websiteOf(item)].filter(Boolean).join(', ') ||
                          typeLabel(item.content.type)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
        </div>
        {!all && total > FIRST && (
          <Button variant="ghost" className="m-1.5 self-start" onClick={() => setAll(true)}>
            Show all {total}
          </Button>
        )}
      </Panel>
    </div>
  );
}
