#!/usr/bin/env node
// Stop hook(Claude Code と Codex で共通)。作業を終える前に check を走らせ、失敗したら終了コード 2 で続行させる。
// 登録先は .claude/settings.json と .codex/hooks.json。標準入力には hook の JSON が届く。
//
// 差し戻しは、止まらない繰り返しにならないようにする:
//   - 同じセッションで同じ状態の失敗を差し戻すのは 1 回だけ。2 回目からは止めずに警告を出す。
//   - 1 つのセッションで差し戻すのは続けて 5 回まで。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, inspect } from './check.mjs';

const MAX_BLOCKS = 5;

function readJson(read) {
  try {
    return JSON.parse(read() || '{}') ?? {};
  } catch {
    return {};
  }
}

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0 ? (r.stdout || '').trim() : '';
}

// HEAD と、変更されたファイルの大きさと更新時刻から、いまの状態の指紋を作る。
function fingerprint(files) {
  const hash = createHash('sha256').update(git(['rev-parse', 'HEAD']));
  for (const file of files) {
    let stamp = 'missing';
    try {
      const stat = statSync(join(ROOT, file));
      stamp = `${stat.size}:${stat.mtimeMs}`;
    } catch {
      // 削除されたファイル
    }
    hash.update(`\n${file}:${stamp}`);
  }
  return hash.digest('hex');
}

const tail = (text, max = 4000) => (text.length > max ? `(前略)\n${text.slice(-max)}` : text);
const warn = (message) => console.log(JSON.stringify({ systemMessage: message }));

function main() {
  const input = readJson(() => readFileSync(0, 'utf8'));
  // 続行中(この hook が一度止めた後)かどうか。Claude Code と Codex の両方が渡す。
  const again = input.stop_hook_active === true;
  const session = typeof input.session_id === 'string' ? input.session_id : '';

  const info = inspect();
  if (info.changed.length === 0) return 0;

  // 覚え書きは作業ツリーの外(git の管理フォルダ)に置く。worktree ごとに別になる。
  const gitDir = git(['rev-parse', '--absolute-git-dir']);
  const memoFile = gitDir ? join(gitDir, 'harness-stop.json') : '';
  const memo = memoFile ? readJson(() => readFileSync(memoFile, 'utf8')) : {};
  const save = () => {
    if (memoFile) writeFileSync(memoFile, `${JSON.stringify(memo)}\n`);
  };

  // 前に合格した状態から何も変わっていなければ、走らせ直さない。
  const state = fingerprint(info.changed);
  if (memo.passed !== state) {
    const run = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check.mjs'), '--quiet'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 240_000,
    });
    if (run.status !== 0) {
      const sameSession = memo.failed?.session === session;
      const blocks = sameSession ? memo.failed.blocks : 0;
      if (again || (sameSession && memo.failed.state === state) || blocks >= MAX_BLOCKS) {
        warn('npm run check が失敗したままです。結果を確かめてください。');
        return 0;
      }
      memo.failed = { session, state, blocks: blocks + 1 };
      save();
      console.error(
        'npm run check が失敗しました。原因を直してから終えてください。'
        + '直せない事情があるときは、失敗の内容と理由を最終報告に書いてください。\n\n'
        + (run.error?.code === 'ETIMEDOUT' ? '(検査が 240 秒で終わらず、打ち切りました)\n' : '')
        + tail(`${run.stdout || ''}${run.stderr || ''}`),
      );
      return 2;
    }
    memo.passed = state;
    delete memo.failed;
    save();
  }

  // 合否の基準に影響する変更は、変更の状態ごとに 1 回だけ、報告に書くよう求める。
  const watched = info.watched.flatMap((group) => group.files);
  if (watched.length && !again) {
    const watchedState = fingerprint(watched);
    if (memo.reported !== watchedState) {
      memo.reported = watchedState;
      save();
      console.error(
        '合否の基準に影響するファイルに変更があります。\n'
        + `${info.watched.map(({ label, files }) => `${label}:\n${files.map((file) => `  ${file}`).join('\n')}`).join('\n')}\n`
        + '最終報告に、変えたファイル、理由、合否の基準がどう変わるかを書いてください。意図しない変更なら元に戻してください。',
      );
      return 2;
    }
  }
  return 0;
}

// 出力を書き切ってから終わるように、process.exit は使わない。
process.exitCode = main();
