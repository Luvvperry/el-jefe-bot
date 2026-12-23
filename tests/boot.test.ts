import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';
import path from 'path';

const ROOT = path.join(__dirname, '..', '..');
const DIST_INDEX = path.join(ROOT, 'dist', 'src', 'index.js');

function runDryRun(): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn('node', [DIST_INDEX, '--dry-run'], { cwd: ROOT });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    const timer = setTimeout(() => child.kill(), 30_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

test('el bot arranca en modo --dry-run sin WhatsApp y sin colgarse', async () => {
  const { code, stdout } = await runDryRun();
  assert.equal(code, 0, `dry-run salió con código ${code}`);
  assert.match(stdout, /DRY RUN OK/);
  assert.match(stdout, /Comandos cargados: \d+/);
  assert.match(stdout, /Base de datos:/);
});
