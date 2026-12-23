// Bundles the key derivation worker into one file at a fixed address. next.config.ts gives exactly
// that address the policy that allows WebAssembly, so the policy of the pages stays strict.
import { rolldown } from 'rolldown';

const bundle = await rolldown({
  input: 'src/workers/kdf.worker.ts',
  platform: 'browser',
  logLevel: 'warn',
});
await bundle.write({
  file: 'public/kdf-worker.js',
  format: 'esm',
  minify: true,
  codeSplitting: false,
});
await bundle.close();
