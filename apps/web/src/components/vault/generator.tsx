'use client';
import {
  CHARACTER_SETS,
  generatePassphrase,
  generatePassword,
  MAX_WORDS,
  maximumEntropyBits,
  MIN_PASSWORD_LENGTH,
  MIN_WORDS,
  passphraseEntropyBits,
} from '@vaultx/password-generator';
import { Button, Checkbox, cn, Notice, SelectField, TextField } from '@vaultx/ui';
import { RefreshCw } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { loadWords } from '@/lib/words';
import { CopyButton } from './copy-button';

const MAX_LENGTH = 100;
const SETS = [
  ['uppercase', 'Capital letters'],
  ['lowercase', 'Small letters'],
  ['digits', 'Digits'],
  ['symbols', 'Symbols'],
] as const;
const SEPARATORS = [
  ['-', 'Hyphen'],
  [' ', 'Space'],
  ['.', 'Full stop'],
  ['_', 'Underscore'],
  ['', 'None'],
] as const;

/** Bits of randomness, not the look of the result. Below 60, a stolen list of hashes is a risk. */
function rate(bits: number) {
  if (bits < 60) return { text: 'Weak', tone: 'text-bad' };
  if (bits < 80) return { text: 'Good', tone: 'text-warn' };
  return { text: 'Strong', tone: 'text-good' };
}

export function Generator({ onUse }: { onUse?: (password: string) => void }) {
  const [kind, setKind] = useState<'password' | 'passphrase'>('password');
  const [sets, setSets] = useState({
    uppercase: true,
    lowercase: true,
    digits: true,
    symbols: true,
  });
  const [length, setLength] = useState(20);
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(false);
  const [custom, setCustom] = useState('');
  const [words, setWords] = useState(6);
  const [separator, setSeparator] = useState('-');
  const [capitalise, setCapitalise] = useState(false);
  const [digit, setDigit] = useState(false);
  const [count, setCount] = useState(1);
  const [round, setRound] = useState(0);
  const [list, setList] = useState<readonly string[]>();
  useEffect(() => {
    if (kind === 'passphrase') void loadWords().then(setList);
  }, [kind]);

  const result = useMemo(() => {
    void round;
    try {
      const password = { length, ...sets, excludeAmbiguous, custom };
      const phrase = list && { list, words, separator, capitalise, digit };
      if (kind === 'password') {
        return {
          bits: maximumEntropyBits(password),
          values: Array.from({ length: count }, () => generatePassword(password)),
        };
      }
      return phrase
        ? {
            bits: passphraseEntropyBits(phrase),
            values: Array.from({ length: count }, () => generatePassphrase(phrase)),
          }
        : { bits: 0, values: [] };
    } catch {
      return undefined;
    }
  }, [
    kind,
    sets,
    length,
    excludeAmbiguous,
    custom,
    list,
    words,
    separator,
    capitalise,
    digit,
    count,
    round,
  ]);
  const rating = rate(result?.bits ?? 0);

  return (
    <div className="flex flex-col gap-5">
      <div role="group" aria-label="Kind" className="flex gap-1 self-start rounded-md bg-hover p-1">
        {(['password', 'passphrase'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => setKind(value)}
            className={cn(
              'h-7 rounded px-3 text-sm text-ink-muted',
              kind === value && 'bg-surface font-medium text-ink shadow-sm',
            )}
          >
            {value === 'password' ? 'Password' : 'Passphrase'}
          </button>
        ))}
      </div>

      {result && result.values.length > 0 && (
        <div>
          <ul
            aria-label="Generated"
            className="divide-y divide-line rounded-lg border border-line bg-canvas"
          >
            {result.values.map((value, index) => (
              <li key={index} className="flex items-center gap-1 py-1 pr-1 pl-3">
                <output className="min-w-0 flex-1 font-mono text-sm break-all">{value}</output>
                {onUse && (
                  <Button variant="ghost" onClick={() => onUse(value)}>
                    Use
                  </Button>
                )}
                <CopyButton
                  value={value}
                  label={index === 0 ? 'password' : `password ${index + 1}`}
                />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink-muted">
            <span className={cn('font-medium', rating.tone)}>{rating.text}</span>, about{' '}
            {Math.floor(result.bits)} bits of randomness
          </p>
        </div>
      )}
      {!result && <Notice tone="warn">Choose at least one kind of character.</Notice>}
      <Button className="self-start" onClick={() => setRound(round + 1)}>
        <RefreshCw aria-hidden />
        Generate again
      </Button>

      {kind === 'password' ? (
        <>
          <Slider
            label="Length"
            min={MIN_PASSWORD_LENGTH}
            max={MAX_LENGTH}
            value={length}
            onChange={setLength}
          />
          <div className="grid gap-2.5 sm:grid-cols-2">
            {SETS.map(([name, label]) => (
              <Checkbox
                key={name}
                checked={sets[name]}
                onChange={(event) => setSets({ ...sets, [name]: event.target.checked })}
              >
                {label}
                {name === 'symbols' && (
                  <span className="block font-mono text-xs break-all text-ink-muted">
                    {CHARACTER_SETS.symbols}
                  </span>
                )}
              </Checkbox>
            ))}
            <Checkbox
              checked={excludeAmbiguous}
              onChange={(event) => setExcludeAmbiguous(event.target.checked)}
            >
              Leave out characters that look alike
            </Checkbox>
          </div>
          <TextField
            label="Further characters"
            hint="At least one of them will be in the password."
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
            className="font-mono"
          />
        </>
      ) : (
        <>
          <Slider label="Words" min={MIN_WORDS} max={MAX_WORDS} value={words} onChange={setWords} />
          <SelectField
            label="Between the words"
            value={separator}
            onChange={setSeparator}
            options={SEPARATORS}
          />
          <div className="grid gap-2.5 sm:grid-cols-2">
            <Checkbox
              checked={capitalise}
              onChange={(event) => setCapitalise(event.target.checked)}
            >
              Capital first letters
            </Checkbox>
            <Checkbox checked={digit} onChange={(event) => setDigit(event.target.checked)}>
              Add a digit
            </Checkbox>
          </div>
        </>
      )}
      {!onUse && (
        <SelectField
          label="How many"
          value={String(count)}
          onChange={(value) => setCount(Number(value))}
          options={['1', '5', '10', '20'].map((value) => [value, value] as const)}
          className="w-auto self-start"
        />
      )}
    </div>
  );
}

function Slider({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="flex justify-between text-sm font-medium">
        {label}
        <span aria-hidden className="tabular-nums">
          {value}
        </span>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-6 w-full accent-accent"
      />
    </div>
  );
}
