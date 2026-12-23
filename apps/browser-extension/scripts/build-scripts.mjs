// Two scripts that must be one file each: the key derivation, and the script for websites, which
// cannot import anything. Kept apart from Vite, which would split off the code that they share.
import { rolldown } from 'rolldown';

const SCRIPTS = [
  { source: 'src/kdf-worker.ts', target: 'kdf-worker', format: 'esm' },
  { source: 'src/content.ts', target: 'content', format: 'iife' },
];
for (const { source, target, format } of SCRIPTS) {
  const bundle = await rolldown({ input: source, platform: 'browser', logLevel: 'warn' });
  await bundle.write({ file: `public/${target}.js`, format, minify: true, codeSplitting: false });
  await bundle.close();
}
