import { generatePassword, MAX_PASSWORD_LENGTH } from '@vaultx/password-generator';
import { Button, Checkbox, Notice } from '@vaultx/ui';
import { useId, useState } from 'react';
import { askVault } from '../messages';

const LONGEST = Math.min(64, MAX_PASSWORD_LENGTH);

export function Generator() {
  const [length, setLength] = useState(20);
  const [symbols, setSymbols] = useState(true);
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(false);
  const [round, setRound] = useState(0);
  const [note, setNote] = useState<string>();
  const [made, setMade] = useState({ key: '', password: '' });
  const id = useId();
  const key = JSON.stringify([length, symbols, excludeAmbiguous, round]);
  if (made.key !== key) {
    setMade({ key, password: generatePassword({ length, symbols, excludeAmbiguous }) });
  }
  const copy = async () => {
    await navigator.clipboard.writeText(made.password);
    // Only an open vault can empty the clipboard later.
    const isCleared = await askVault({ type: 'copied' }).then(
      () => true,
      () => false,
    );
    setNote(isCleared ? 'Copied. The clipboard is emptied in a moment.' : 'Copied.');
  };
  return (
    <div className="flex flex-col gap-4">
      <output
        aria-label="New password"
        className="block rounded-md border border-line bg-surface p-3 font-mono text-sm break-all"
      >
        {made.password}
      </output>
      <div className="flex gap-2">
        <Button
          variant="primary"
          onClick={() => void copy().catch(() => setNote('The browser did not allow copying.'))}
        >
          Copy
        </Button>
        <Button onClick={() => setRound(round + 1)}>New password</Button>
      </div>
      {note && <Notice tone="good">{note}</Notice>}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          Length: {length}
        </label>
        <input
          id={id}
          type="range"
          min={8}
          max={LONGEST}
          value={length}
          onChange={(event) => setLength(Number(event.target.value))}
          className="accent-accent"
        />
      </div>
      <Checkbox checked={symbols} onChange={(event) => setSymbols(event.target.checked)}>
        Symbols
      </Checkbox>
      <Checkbox
        checked={excludeAmbiguous}
        onChange={(event) => setExcludeAmbiguous(event.target.checked)}
      >
        Without characters that look alike
      </Checkbox>
    </div>
  );
}
