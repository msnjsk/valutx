// Bundles each worker into one file at a fixed address. next.config.ts gives these addresses their
// own policies: only the key derivation may use WebAssembly, so the policy of the pages stays strict.
import { rolldown } from 'rolldown';

const WORKERS = { 'kdf.worker': 'kdf-worker', 'service.worker': 'sw' };
for (const [source, target] of Object.entries(WORKERS)) {
  const bundle = await rolldown({
    input: `src/workers/${source}.ts`,
    platform: 'browser',
    logLevel: 'warn',
  });
  await bundle.write({
    file: `public/${target}.js`,
    format: 'esm',
    minify: true,
    codeSplitting: false,
  });
  await bundle.close();
}
