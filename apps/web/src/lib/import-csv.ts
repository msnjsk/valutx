/** Reads CSV files of other password managers. Everything stays in memory; nothing is logged. */
import { readTotpKey } from '@vaultx/crypto';
import { MAX_FIELD_LENGTH, MAX_NAME_LENGTH, MAX_NOTES_LENGTH } from '@vaultx/validation';
import {
  type Edit,
  emptyDraft,
  type ItemDraft,
  type VaultSnapshot,
  webAddress,
} from '@vaultx/vault-client';
import { knownItems, namesToIds, sameKey } from './add-items';

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 10_000;

export interface Row {
  /** Of its first line in the file. */
  line: number;
  cells: string[];
}
export type CsvProblem = 'empty' | 'open-quote' | 'too-many' | 'no-header';

/** RFC 4180, with the separators that spreadsheet programs use instead of a comma. */
export function parseCsv(text: string): { rows: Row[]; problem?: CsvProblem } {
  const source = text.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const count = (char: string) => firstLine.split(char).length;
  const separator = [',', ';', '\t'].reduce((best, char) =>
    count(char) > count(best) ? char : best,
  );
  const rows: Row[] = [];
  let row: Row = { line: 1, cells: [] };
  let cell = '';
  let line = 1;
  let quoted = false;
  const endRow = () => {
    row.cells.push(cell);
    cell = '';
    if (row.cells.some((value) => value.trim())) rows.push(row);
    row = { line: line + 1, cells: [] };
  };
  for (let at = 0; at < source.length; at += 1) {
    const char = source.charAt(at);
    if (quoted) {
      if (char === '"' && source[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else if (char === '"') quoted = false;
      else {
        cell += char;
        if (char === '\n') line += 1;
      }
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) {
      row.cells.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[at + 1] === '\n') at += 1;
      endRow();
      line += 1;
      if (rows.length > MAX_IMPORT_ROWS + 1) return { rows: [], problem: 'too-many' };
    } else cell += char;
  }
  if (quoted) return { rows: [], problem: 'open-quote' };
  if (cell || row.cells.length > 0) endRow();
  return rows.length < 2 ? { rows: [], problem: 'empty' } : { rows };
}

export const COLUMNS = {
  title: 'Name',
  url: 'Website address',
  username: 'Username',
  email: 'Email',
  password: 'Password',
  totp: 'One-time code key',
  notes: 'Notes',
  folder: 'Folder',
  tags: 'Tags',
  favourite: 'Favourite',
} as const;
export type Column = keyof typeof COLUMNS;
/** Position of each column in the file. */
export type Mapping = Partial<Record<Column, number>>;

const NAMES: Record<Column, string[]> = {
  title: ['name', 'title', 'account', 'item', 'itemname', 'entry', 'service', 'site'],
  url: ['url', 'loginuri', 'website', 'websiteaddress', 'uri', 'web', 'address', 'link', 'urls'],
  username: ['username', 'loginusername', 'user', 'login', 'loginname', 'userid', 'account name'],
  email: ['email', 'emailaddress', 'mail'],
  password: ['password', 'loginpassword', 'pass', 'pwd', 'secret'],
  totp: ['totp', 'logintotp', 'otpauth', 'otp', 'otpurl', 'otpsecret', 'twofactorsecret', '2fa'],
  notes: ['notes', 'note', 'extra', 'comment', 'comments', 'description'],
  folder: ['folder', 'grouping', 'group', 'category', 'collection', 'collections'],
  tags: ['tags', 'tag', 'labels'],
  favourite: ['favorite', 'favourite', 'fav'],
};
const plain = (text: string) => text.toLowerCase().replace(/[^a-z\d]/g, '');

export type Format =
  'Bitwarden' | 'Chrome, Edge or Brave' | 'Firefox' | 'LastPass' | '1Password' | 'other';
export interface Table {
  format: Format;
  header: string[];
  rows: Row[];
  mapping: Mapping;
}
/** Undefined if the first line names no known column. It is then an entry, which must not be shown. */
export function readTable(rows: Row[]): Table | undefined {
  const [first, ...rest] = rows;
  const header = (first?.cells ?? []).map((cell) => cell.trim());
  const names = header.map(plain);
  const has = (...wanted: string[]) => wanted.every((name) => names.includes(name));
  const format: Format = has('loginuri', 'loginpassword', 'type')
    ? 'Bitwarden'
    : has('httprealm', 'formactionorigin')
      ? 'Firefox'
      : has('grouping', 'extra')
        ? 'LastPass'
        : has('otpauth', 'archived')
          ? '1Password'
          : names.join() === 'name,url,username,password,note' ||
              names.join() === 'name,url,username,password'
            ? 'Chrome, Edge or Brave'
            : 'other';
  const mapping: Mapping = {};
  for (const column of Object.keys(NAMES) as Column[]) {
    // In the order of the names, because the first is the most certain.
    const at = NAMES[column].map((name) => names.indexOf(plain(name))).find((index) => index >= 0);
    if (at !== undefined && !Object.values(mapping).includes(at)) mapping[column] = at;
  }
  return Object.keys(mapping).length < 2 ? undefined : { format, header, rows: rest, mapping };
}

export interface Candidate {
  line: number;
  draft: ItemDraft;
  folder: string[];
  tags: string[];
  /** The same item is in the vault, or further up in the file. */
  isPresent: boolean;
  warnings: string[];
}
export interface ImportReport {
  candidates: Candidate[];
  /** Rows that cannot be imported. */
  rejected: { line: number; reason: string }[];
  /** Columns with content that would go into no field. They become custom fields. */
  extraColumns: string[];
}
const TRUE = ['1', 'true', 'yes', 'y', 'x'];
/** What Bitwarden writes and VaultX keeps elsewhere or has no use for. */
const BITWARDEN_ONLY = ['type', 'reprompt', 'fields', 'archiveddate'];
const TECHNICAL = [
  'httprealm',
  'formactionorigin',
  'guid',
  'timecreated',
  'timelastused',
  'timepasswordchanged',
  'archived',
];

export function readCandidates(
  { format, header, rows, mapping }: Table,
  known: Pick<VaultSnapshot, 'items' | 'folders' | 'tags'>,
): ImportReport {
  const names = header.map(plain);
  const mapped = new Set(Object.values(mapping));
  const ignored = format === 'Bitwarden' ? BITWARDEN_ONLY : format === 'other' ? [] : TECHNICAL;
  const extra = header.flatMap((label, index) =>
    mapped.has(index) || ignored.includes(names[index] ?? '') ? [] : [{ label, index }],
  );
  const report: ImportReport = { candidates: [], rejected: [], extraColumns: [] };
  const present = new Set(knownItems(known).keys());
  const usedExtra = new Set<string>();
  for (const { line, cells } of rows) {
    const get = (column: Column) => {
      const at = mapping[column];
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const raw = (name: string) => (cells[names.indexOf(name)] ?? '').trim();
    // Spaces can be part of a password.
    const password = cells[mapping.password ?? -1] ?? '';
    const warnings: string[] = [];
    if (cells.length > header.length) {
      report.rejected.push({ line, reason: 'More columns than in the first line' });
      continue;
    }
    // LastPass marks notes by this address.
    const isNote = raw('type') === 'note' || get('url') === 'http://sn';
    const draft = emptyDraft(isNote ? 'secure-note' : 'login');
    const add = (label: string, value: string, hidden: boolean) => {
      if (value) {
        const name = label.trim().slice(0, MAX_NAME_LENGTH) || 'Field';
        draft.customFields.push({ label: name, value, hidden });
      }
    };
    if (!isNote) {
      const [url = '', ...others] = get('url').split(/,(?=[a-z][a-z\d+.-]*:\/\/)/i);
      const values = { url, username: get('username'), email: get('email'), password };
      draft.values = Object.fromEntries(Object.entries(values).filter(([, value]) => value));
      others.forEach((other, index) => add(`Website address ${index + 2}`, other, false));
      const totp = get('totp');
      if (totp && isTotp(totp)) draft.values['totp'] = totp;
      else if (totp) {
        add('One-time code key', totp, true);
        warnings.push('The one-time code key is not valid. It is kept as a custom field.');
      }
    }
    draft.notes = get('notes');
    if (format === 'Bitwarden') {
      for (const field of raw('fields').split(/\r?\n/)) {
        const [, label = '', value = ''] = /^(.*?): (.*)$/.exec(field) ?? [undefined, '', field];
        // The file does not say which ones were hidden.
        add(label, value, true);
      }
    }
    for (const { label, index } of extra) {
      const value = (cells[index] ?? '').trim();
      if (!value) continue;
      usedExtra.add(label);
      add(label, value, true);
    }
    const isEmpty =
      Object.keys(draft.values).length === 0 && !draft.notes && draft.customFields.length === 0;
    if (isEmpty) {
      report.rejected.push({ line, reason: 'Nothing in it but a name' });
      continue;
    }
    draft.title =
      get('title') ||
      webAddress(draft.values['url'])?.hostname.replace(/^www\./, '') ||
      draft.values['username'] ||
      'Without a name';
    if (draft.title.length > MAX_NAME_LENGTH) {
      draft.title = draft.title.slice(0, MAX_NAME_LENGTH);
      warnings.push('The name is too long and was shortened.');
    }
    const isTooLong =
      draft.notes.length > MAX_NOTES_LENGTH ||
      draft.customFields.length > 50 ||
      [...Object.values(draft.values), ...draft.customFields.map(({ value }) => value)].some(
        (value) => value.length > MAX_FIELD_LENGTH,
      );
    if (isTooLong) {
      report.rejected.push({ line, reason: 'A field is longer than VaultX can save' });
      continue;
    }
    if (!isNote && !password) warnings.push('No password.');
    draft.favourite = TRUE.includes(get('favourite').toLowerCase());
    const key = sameKey(draft);
    report.candidates.push({
      line,
      draft,
      folder: get('folder').split(format === 'LastPass' ? '\\' : '/'),
      tags: get('tags')
        .split(/[,;]/)
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 50),
      isPresent: present.has(key),
      warnings,
    });
    present.add(key);
  }
  report.extraColumns = [...usedExtra];
  return report;
}
function isTotp(text: string): boolean {
  try {
    readTotpKey(text);
    return true;
  } catch {
    return false;
  }
}

export function planImport(
  candidates: Candidate[],
  known: Pick<VaultSnapshot, 'items' | 'folders' | 'tags'>,
): Edit[] {
  const names = namesToIds(known);
  const items = candidates.map(({ draft, folder, tags }): Edit => {
    const tagIds = [...new Set(tags.map((tag) => names.tag(tag)))];
    const content = { ...draft, folderId: names.folder(folder), tagIds };
    return { op: 'put-item', id: crypto.randomUUID(), basedOn: 0, content };
  });
  return [...names.edits, ...items];
}

/** Strict: a wrong encoding would silently change passwords. */
export async function readText(file: Blob): Promise<string | undefined> {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return undefined;
  }
}
