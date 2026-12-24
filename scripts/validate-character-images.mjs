#!/usr/bin/env node
/**
 * Valida cada URL de src/data/character-images.json con un HEAD (curl):
 * tiene que responder 200 con content-type image/*.
 * Guarda el resultado en scripts/character-images-validation.json y lista
 * las URLs muertas. Uso: node scripts/validate-character-images.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const JSON_PATH = path.join(ROOT, '..', 'src', 'data', 'character-images.json');
const OUT = path.join(ROOT, 'character-images-validation.json');
const CONCURRENCY = 20;

const data = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
const entries = Object.entries(data.images).filter(([, v]) => v?.url);

async function check([name, { url }]) {
  try {
    const { stdout } = await execFileAsync('curl', [
      '-s', '-o', '/dev/null', '-w', '%{http_code} %{content_type}',
      '-I', '-m', '15', '-A', 'EL-JEFE-bot/1.0 (validation)', url,
    ]);
    const [code, type] = stdout.trim().split(/\s+/);
    const ok = code === '200' && (type ?? '').startsWith('image/');
    return { name, url, ok, code, type: type ?? '' };
  } catch (e) {
    return { name, url, ok: false, code: 'ERR', type: String(e?.message ?? e).slice(0, 80) };
  }
}

const results = [];
let i = 0;
const workers = Array.from({ length: CONCURRENCY }, async () => {
  while (i < entries.length) {
    const entry = entries[i++];
    results.push(await check(entry));
    if (results.length % 200 === 0) console.log(`  validados ${results.length}/${entries.length}`);
  }
});
await Promise.all(workers);

const bad = results.filter((r) => !r.ok);
const report = {
  generated_at: new Date().toISOString(),
  total: results.length,
  ok: results.length - bad.length,
  bad: bad.length,
  results: Object.fromEntries(results.map((r) => [r.name, { ok: r.ok, code: r.code, type: r.type }])),
};
fs.writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(`\nOK ${report.ok}/${report.total} · malas: ${report.bad}`);
for (const r of bad) console.log(`  MALA: ${r.name} [${r.code} ${r.type}] ${r.url}`);
