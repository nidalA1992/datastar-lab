// npm run fingerprint — отпечаток исходников, не зависящий от git, кешей и сгенерированных доказательств.
// Перечень файлов — scripts/source-files.mjs. Включены vendor и lockfile.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSourceFiles } from './source-files.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

const files = await listSourceFiles(ROOT);
const aggregate = createHash('sha256');
for (const rel of files) {
  const digest = createHash('sha256').update(await readFile(path.join(ROOT, rel))).digest('hex');
  aggregate.update(`${digest}  ${rel}\n`);
  console.log(`${digest}  ${rel}`);
}
console.log(`\nfiles: ${files.length}`);
console.log(`fingerprint (sha256 of "<sha256>  <path>\\n" lines): ${aggregate.digest('hex')}`);
