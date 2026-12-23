import { emptyDraft, type VaultItem } from '@vaultx/vault-client';
import { describe, expect, it } from 'vitest';
import { knownItems } from './add-items';
import { parseCsv, planImport, readCandidates, readTable, readText } from './import-csv';

const EMPTY = { items: new Map(), folders: new Map(), tags: new Map() };
const table = (text: string) => {
  const found = readTable(parseCsv(text).rows);
  if (!found) throw new Error('No table');
  return found;
};
const read = (text: string, known: Parameters<typeof readCandidates>[1] = EMPTY) =>
  readCandidates(table(text), known);

describe('the parser', () => {
  const cells = (text: string) => parseCsv(text).rows.map((row) => row.cells);
  it('reads quotes, separators and line breaks inside fields', () => {
    expect(cells('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n\r\n3,4')).toEqual([
      ['a', 'b'],
      ['x, "y"', '1\n2'],
      ['3', '4'],
    ]);
    expect(cells('a;b\n1,5;2')).toEqual([
      ['a', 'b'],
      ['1,5', '2'],
    ]);
    expect(cells('a\tb\n1\t2')[1]).toEqual(['1', '2']);
  });
  it('knows the line of each entry', () => {
    const { rows } = parseCsv('a,b\n"1\n1",2\n\n3,4');
    expect(rows.map((row) => row.line)).toEqual([1, 2, 5]);
  });
  it('refuses a file that is cut off, empty or has no names for the columns', () => {
    expect(parseCsv('a,b\n"1,2').problem).toBe('open-quote');
    expect(parseCsv('a,b\n').problem).toBe('empty');
    expect(readTable(parseCsv('site,ada,secret1\nshop,ada,secret2').rows)).toBeUndefined();
  });
  it('refuses another text encoding instead of changing passwords', async () => {
    expect(await readText(new Blob([Uint8Array.of(0x70, 0xe4)]))).toBeUndefined();
    expect(await readText(new Blob(['pä']))).toBe('pä');
  });
});

describe('the formats', () => {
  it('Bitwarden, with notes, custom fields and several addresses', () => {
    const report = read(
      [
        'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
        'Work/Mail,1,login,Mail,"a\nb","PIN: 1234\nQuestion: Dog: Rex",0,"https://a.test,https://b.test",ada, pass word ,JBSWY3DPEHPK3PXP',
        ',,note,Wifi,The note,,0,,,,',
      ].join('\n'),
    );
    expect(report.rejected).toEqual([]);
    expect(report.extraColumns).toEqual([]);
    const [mail, note] = report.candidates;
    expect(mail).toMatchObject({ folder: ['Work', 'Mail'], warnings: [] });
    expect(mail?.draft).toMatchObject({
      type: 'login',
      title: 'Mail',
      favourite: true,
      notes: 'a\nb',
      values: {
        url: 'https://a.test',
        username: 'ada',
        password: ' pass word ',
        totp: 'JBSWY3DPEHPK3PXP',
      },
      customFields: [
        { label: 'Website address 2', value: 'https://b.test', hidden: false },
        { label: 'PIN', value: '1234', hidden: true },
        { label: 'Question', value: 'Dog: Rex', hidden: true },
      ],
    });
    expect(note?.draft).toMatchObject({ type: 'secure-note', title: 'Wifi', notes: 'The note' });
  });

  it.each([
    ['Chrome, Edge or Brave', 'name,url,username,password,note\nMail,https://a.test,ada,s1,'],
    [
      'Firefox',
      '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://a.test","ada","s1","","https://a.test","{1}","1","2","3"',
    ],
    [
      'LastPass',
      'url,username,password,totp,extra,name,grouping,fav\nhttps://a.test,ada,s1,,,Mail,,0',
    ],
    [
      '1Password',
      'Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nMail,https://a.test,ada,s1,,false,false,,',
    ],
    ['other', 'Service;Website;User;Password\nMail;https://a.test;ada;s1'],
  ])('%s', (format, text) => {
    expect(table(text).format).toBe(format);
    const { candidates, extraColumns } = read(text);
    expect(extraColumns).toEqual([]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.draft.values).toEqual({
      url: 'https://a.test',
      username: 'ada',
      password: 's1',
    });
  });
});

describe('the report', () => {
  it('keeps unknown columns, and says what is wrong without repeating a secret', () => {
    const report = read(
      [
        'name,username,password,totp,PIN',
        'One,ada,s1,not a key!,1234',
        'Two,,,,',
        'Three,ada,s3,,,left over',
        `Four,ada,${'x'.repeat(20_000)},,`,
        'Five,ada,,,',
      ].join('\n'),
    );
    expect(report.extraColumns).toEqual(['PIN']);
    expect(report.rejected.map(({ line }) => line)).toEqual([3, 4, 5]);
    expect(report.candidates.map(({ line }) => line)).toEqual([2, 6]);
    expect(report.candidates[0]?.draft.customFields).toEqual([
      { label: 'One-time code key', value: 'not a key!', hidden: true },
      { label: 'PIN', value: '1234', hidden: true },
    ]);
    const texts = JSON.stringify([
      report.rejected,
      report.candidates.map(({ warnings }) => warnings),
    ]);
    expect(texts).not.toMatch(/s1|s3|not a key|1234|xxx/);
  });

  it('finds what is there already, in the vault and in the file', () => {
    const content = {
      ...emptyDraft('login'),
      title: 'Mail',
      values: { username: 'ada', password: 's1' },
      schemaVersion: 1 as const,
      modifiedAt: '',
      passwordChangedAt: null,
    };
    const item = { id: crypto.randomUUID(), content, trashedAt: null } as unknown as VaultItem;
    const text = 'name,username,password\nMail,ada,s1\nMail,ada,s2\nMail,ada,s2';
    const present = (known: typeof EMPTY) => read(text, known).candidates.map((c) => c.isPresent);
    expect(present({ ...EMPTY, items: new Map([[item.id, item]]) })).toEqual([true, false, true]);
    const trashed = { ...item, trashedAt: '2026-01-01T00:00:00.000Z' };
    expect(knownItems({ ...EMPTY, items: new Map([[item.id, trashed]]) }).size).toBe(0);
  });

  it('creates each folder and tag once, parents first', () => {
    const { candidates } = read(
      'title,password,folder,tags\nA,1,Work/Mail,"red,blue"\nB,2,work/mail,Red\nC,3,,',
    );
    const edits = planImport(candidates, EMPTY);
    expect(edits.map(({ op }) => op)).toEqual([
      'put-tag',
      'put-tag',
      'put-folder',
      'put-folder',
      'put-item',
      'put-item',
      'put-item',
    ]);
    const items = edits.flatMap((edit) => (edit.op === 'put-item' ? [edit.content] : []));
    expect(items[0]?.folderId).toBe(items[1]?.folderId);
    expect(items[0]?.tagIds).toContain(items[1]?.tagIds[0]);
    expect(items[2]).toMatchObject({ folderId: null, tagIds: [] });
  });
});
