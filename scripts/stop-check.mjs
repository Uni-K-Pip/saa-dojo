#!/usr/bin/env node
// Stop hook(Claude Code と Codex で共通)。作業を終える前に check を走らせ、失敗したら終了コード 2 で続行させる。
// 登録先は .claude/settings.json と .codex/hooks.json。標準入力には hook の JSON が届く。
//
// 差し戻しは、止まらない繰り返しにならないようにする:
//   - 同じセッションで同じ状態の失敗を差し戻すのは 1 回だけ。2 回目からは止めずに警告を出す。
//   - 1 つのセッションで差し戻すのは続けて 5 回まで。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { ROOT, inspect } from './check.mjs';

// Codex の登録は git の別名を通すので、呼んだ側のリポジトリの指定が環境に残る。どのツリーかは、場所だけで決める。
for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete process.env[name];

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

// Claude Code Desktop の worktree セッションでは、本体のチェックアウトにある hook が本体で動き、
// 作業中のツリーは入力の cwd だけで分かる。ROOT だけを見ると、worktree の失敗を見逃す。
// 同じリポジトリの別のツリーで作業しているときは、そのツリーのパスを返す。
function otherTree(cwd) {
  if (typeof cwd !== 'string' || !existsSync(cwd)) return '';
  const inTree = (dir, args) => {
    const r = spawnSync('git', ['rev-parse', ...args], { cwd: dir, encoding: 'utf8' });
    return r.status === 0 ? resolve(dir, r.stdout.trim()) : '';
  };
  // native は、ドライブ名の揺れを直した実際のパスを返す。名前の大文字と小文字だけが違う別のツリーは区別する。
  const same = (a, b) => a && b && realpathSync.native(a) === realpathSync.native(b);
  const tree = inTree(cwd, ['--show-toplevel']);
  if (!tree || same(tree, ROOT)) return '';
  return same(inTree(cwd, ['--git-common-dir']), inTree(ROOT, ['--git-common-dir'])) ? tree : '';
}

// 手元の PC の Claude Code に共通の検査(~/.agents/harness)が登録されていれば、そちらが同じ check を走らせる。
// Codex では、共通の hook が信頼済みかをここから確かめられないので、こちらも走らせる。
function sharedGate() {
  if (process.env.CLAUDE_CODE_REMOTE === 'true' || !process.env.CLAUDE_PROJECT_DIR) return false;
  const script = join(homedir(), '.agents', 'harness', 'stop-gate.mjs');
  const settings = readJson(() => readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8'));
  return existsSync(script) && /harness\/stop-gate\.mjs/.test(JSON.stringify(settings.hooks?.Stop ?? ''));
}

const tail = (text, max = 4000) => (text.length > max ? `(前略)\n${text.slice(-max)}` : text);
const warn = (message) => console.log(JSON.stringify({ systemMessage: message }));

function main() {
  const raw = readFileSync(0, 'utf8');
  const input = readJson(() => raw);

  if (sharedGate()) return 0;

  const tree = otherTree(input.cwd);
  if (tree) {
    const script = join(tree, 'scripts', 'stop-check.mjs');
    if (!existsSync(script)) {
      // この仕組みより前に作ったブランチには、検査が無い。消した場合は CI の「合格基準の保護」が止める。
      warn(`${tree} には scripts/stop-check.mjs が無いので、終了時の検査をしていません。`);
      return 0;
    }
    const run = spawnSync(process.execPath, [script], { cwd: tree, input: raw, stdio: ['pipe', 'inherit', 'inherit'], timeout: 280_000 });
    if (run.status === 0 || run.status === 2) return run.status;
    // 0 と 2 のほかは、検査の結果ではなく故障。続行中なら止めずに知らせる。
    const failure = `${tree} の検査が最後まで動きませんでした(${run.error?.code ?? run.signal ?? run.status})。npm run check を実行し、結果を最終報告に書いてください。`;
    if (input.stop_hook_active === true) {
      warn(failure);
      return 0;
    }
    console.error(failure);
    return 2;
  }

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
