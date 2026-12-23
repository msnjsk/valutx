'use client';
import { Notice } from '@vaultx/ui';
import { errorText } from '@vaultx/vault-client';
import { sizeText } from '@/lib/files';
import { useFiles } from '@/lib/use-files';
import { Block } from './block';

export function FileSpace() {
  const { opened, error } = useFiles();
  const from = opened?.from;
  return (
    <Block
      title="Space for files"
      text="Files that are attached to items are only on the server, not in the copy for offline use."
    >
      {error && <Notice tone="bad">{errorText(error)}</Notice>}
      {from && (
        <>
          <meter
            aria-label="Used space"
            min={0}
            max={Math.max(1, from.quotaBytes)}
            value={from.usedBytes}
            className="w-full"
          />
          <p className="mt-1 text-sm text-ink-muted">
            {from.attachments.length === 1 ? '1 file' : `${from.attachments.length} files`},{' '}
            {sizeText(from.usedBytes)} of {sizeText(from.quotaBytes)} used. One file can have up to{' '}
            {sizeText(from.maxFileBytes)}.
          </p>
        </>
      )}
    </Block>
  );
}
