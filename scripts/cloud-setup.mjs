#!/usr/bin/env node
// SessionStart hook。クラウドのセッションでだけ、検査(npm run check)に要る依存を入れる。手元では何もしない。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.CLAUDE_CODE_REMOTE === 'true') {
  for (const folder of ['.', 'app']) {
    const cwd = join(ROOT, folder);
    if (!existsSync(join(cwd, 'package-lock.json'))) continue;
    // 導入が最後まで終わったときの依存の宣言を控える。途中で失敗したときと、宣言が変わったときは入れ直す。
    const wanted = ['package.json', 'package-lock.json'].map((file) => readFileSync(join(cwd, file), 'utf8')).join('\n');
    const done = join(cwd, 'node_modules', '.installed-from');
    if (existsSync(done) && readFileSync(done, 'utf8') === wanted) continue;
    const run = spawnSync('npm ci --include=dev --no-audit --no-fund', { cwd, shell: true, encoding: 'utf8' });
    if (run.status === 0) writeFileSync(done, wanted);
    // 標準出力はセッションの文脈に入るので、結果だけを 1 行で知らせる。
    console.log(run.status === 0 ? `依存を入れました: ${folder}` : `依存を入れられませんでした: ${folder}(npm ci を実行して原因を確かめてください)`);
  }
}
