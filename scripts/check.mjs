#!/usr/bin/env node
// 合格基準の入口。人、agent の Stop hook、CI が同じコマンド(npm run check)を呼ぶ。
//
//   node scripts/check.mjs               基準の保護、コンテンツの検証、app に関わる変更があれば型検査とテスト
//   node scripts/check.mjs --all         変更の有無にかかわらず全部(CI)
//   node scripts/check.mjs --quiet       コンテンツの検証の警告の一覧を省く(Stop hook)
//   node scripts/check.mjs --base <ref>  比べる基準(既定は origin/develop。環境変数 CHECK_BASE でも指定できる)
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 合格基準の中核。名前に harness を含むブランチ以外で変わっていたら失敗にする。
// 一覧を変えたら、.claude/settings.json の permissions.ask と AGENTS.md も合わせる。
const CORE = [
  '.github/',
  '.codex/',
  '.claude/settings.json',
  'package.json',
  'scripts/check.mjs',
  'scripts/stop-check.mjs',
];
// 止めないが、変更を必ず見えるようにする物(Stop hook の差し戻しと CI の警告)。
const WATCH = [
  ['検証ロジック', (file) => file.startsWith('scripts/')],
  ['テストの設定', (file) => /^app\/(package\.json|(vite|vitest|playwright)\.config\.[cm]?[jt]s|tsconfig[^/]*\.json)$/.test(file)],
  ['既存のテスト(変更・削除)', (file, status) => status !== 'A' && /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)],
];
// app の型検査とテストが要る変更。scripts/lib は app からも読み込まれる。
const APP_RELATED = ['app/', 'scripts/lib/'];
const HARNESS_BRANCH = /(^|[/_-])harness([/_-]|$)/i;

const under = (file, prefixes) => prefixes.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p));

function git(args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: ROOT, encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout || '' };
}

const fields = (r) => (r.ok ? r.out.split('\0').filter(Boolean) : []);

// 基準のブランチから見た変更(このブランチの commit、作業ツリー、未追跡のファイル)を分類する。
export function inspect({ base = process.env.CHECK_BASE || 'origin/develop' } = {}) {
  const actions = process.env.GITHUB_ACTIONS === 'true';
  const branch = (actions && process.env.GITHUB_HEAD_REF)
    || git(['branch', '--show-current']).out.trim()
    || (actions && process.env.GITHUB_REF_NAME)
    || '';
  const mergeBase = git(['merge-base', base, 'HEAD']);
  const from = mergeBase.ok ? mergeBase.out.trim() : 'HEAD';

  // ファイルごとの状態(A: 追加、M: 変更、D: 削除)。改名は削除と追加に分ける。
  const status = new Map();
  const diff = fields(git(['diff', '--name-status', '--no-renames', '-z', from]));
  for (let i = 0; i + 1 < diff.length; i += 2) status.set(diff[i + 1], diff[i][0]);
  for (const file of fields(git(['ls-files', '--others', '--exclude-standard', '-z']))) status.set(file, 'A');

  const changed = [...status.keys()].sort();
  const core = changed.filter((file) => under(file, CORE));
  const rest = changed.filter((file) => !core.includes(file));
  return {
    base,
    baseFound: mergeBase.ok,
    branch,
    isHarness: HARNESS_BRANCH.test(branch),
    changed,
    core,
    watched: WATCH
      .map(([label, match]) => ({ label, files: rest.filter((file) => match(file, status.get(file))) }))
      .filter((group) => group.files.length),
    appRelated: changed.some((file) => under(file, APP_RELATED)),
  };
}

const indent = (files) => files.map((file) => `    ${file}`).join('\n');

// GitHub Actions では、注意を実行結果の一覧とサマリーにも出す。
function annotate(title, files) {
  if (process.env.GITHUB_ACTIONS !== 'true') return;
  console.log(`::warning title=${title}::${files.join(', ')}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ⚠ ${title}\n\n${files.map((file) => `- \`${file}\``).join('\n')}\n\n`);
  }
}

function step(label, command, args, options = {}) {
  console.log(`\n▶ ${label}`);
  return spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options }).status === 0;
}

export function main(argv = process.argv.slice(2)) {
  const all = argv.includes('--all');
  const quiet = argv.includes('--quiet');
  const baseAt = argv.indexOf('--base');
  const info = inspect(baseAt >= 0 && argv[baseAt + 1] ? { base: argv[baseAt + 1] } : {});
  const strict = all || process.env.CI === 'true';
  const failures = [];
  const fail = (title, detail = '') => {
    const text = `✖ ${title}${detail ? `\n${detail}` : ''}`;
    failures.push(text);
    console.log(text);
  };

  console.log(`check: ブランチ ${info.branch || '(不明)'}、基準 ${info.base}、変更 ${info.changed.length} ファイル`);

  console.log('\n▶ 合格基準の保護');
  if (!info.baseFound) {
    const message = `基準 ${info.base} が見つからず、合格基準の変更を確かめられません(git fetch origin が要ります)`;
    if (strict) fail(message);
    else console.log(`⚠ ${message}`);
  }
  if (info.core.length && !info.isHarness) {
    fail(
      '合格基準の中核が、名前に harness を含まないブランチで変更されています',
      `${indent(info.core)}\n  基準を変える作業は、名前に harness を含むブランチで行い、人の確認を受けてください。意図しない変更なら元に戻してください。`,
    );
  } else if (info.core.length) {
    console.log(`⚠ 合格基準の中核の変更(harness のブランチ。人の確認が要ります):\n${indent(info.core)}`);
    annotate('合格基準の中核の変更', info.core);
  }
  for (const { label, files } of info.watched) {
    console.log(`⚠ ${label}の変更(合否の基準に影響します。報告と PR に、変えた理由を書いてください):\n${indent(files)}`);
    annotate(`${label}の変更`, files);
  }
  if (info.baseFound && !info.core.length && !info.watched.length) console.log('変更なし');

  if (!step('コンテンツの検証', process.execPath, ['scripts/validate.mjs', ...(quiet ? ['--quiet'] : [])])) {
    fail('コンテンツの検証が失敗しました(上の出力のエラーを直してください)');
  }

  const app = join(ROOT, 'app');
  if (existsSync(join(app, 'package.json')) && (all || info.appRelated)) {
    if (!existsSync(join(app, 'node_modules'))) {
      fail('app の依存が入っておらず、型検査とテストを実行できません(app で npm ci が要ります)');
    } else {
      // npm は Windows では .cmd なので、固定の文字列をシェル経由で実行する。
      const npm = { cwd: app, shell: true };
      if (!step('app の型検査', 'npm run typecheck', [], npm)) fail('app の型検査が失敗しました(上の出力のエラーを直してください)');
      if (!step('app のテスト', 'npm test', [], npm)) fail('app のテストが失敗しました(上の出力の失敗を直してください)');
    }
  }

  if (failures.length) {
    // 理由を最後にもう一度まとめる(長い出力の末尾だけを読む hook にも届くように)。
    console.log(`\ncheck 失敗(${failures.length} 件)\n${failures.join('\n')}`);
    return 1;
  }
  console.log('\n✔ check 成功');
  return 0;
}

// 直接起動されたときだけ実行する(stop-check.mjs からは inspect だけを使う)。
// Windows ではドライブ名の大文字と小文字が揺れるので、実体のパスを小文字にして比べる。
const same = (a, b) => realpathSync(a).toLowerCase() === realpathSync(b).toLowerCase();
if (process.argv[1] && same(resolve(process.argv[1]), fileURLToPath(import.meta.url))) process.exitCode = main();
