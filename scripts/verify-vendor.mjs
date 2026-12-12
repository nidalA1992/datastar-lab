// npm run verify:integrity — сверка vendor/datastar с manifest.json. Ненулевой exit code при расхождении.
import { DEFAULT_VENDOR_DIR, loadVerifiedVendor } from '../src/integrity.mjs';

try {
  const { manifest } = await loadVerifiedVendor(process.argv[2] ?? DEFAULT_VENDOR_DIR);
  for (const f of manifest.files) console.log(`OK  ${f.path}  sha256=${f.sha256}  size=${f.size}`);
  console.log(`vendor integrity: ${manifest.name} v${manifest.version} (${manifest.source.tag} @ ${manifest.source.commitSha})`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
