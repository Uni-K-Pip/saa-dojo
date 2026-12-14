import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildPresetConfig, run, type Config, type PresetSwitches } from '../../../../scripts/lib/sims/iam.mjs';
import { IamExplore } from './IamExplore';
import { IamResult, iamSettings, summarizeIam } from './IamResult';

function evaluate(config: Config) {
  const result = run(config);
  if (!result.ok) throw new Error(result.error.message);
  return { config, output: result.output };
}

function iam(switches?: PresetSwitches) {
  return evaluate(buildPresetConfig(switches));
}

const BUCKET = 'arn:aws:s3:::example-reports';
const RESOURCE = `${BUCKET}/2026/q1.csv`;
const ACCOUNT = '111122223333';

describe('IAM のポリシーの評価の結果', () => {
  it('最上位の項目を漏れなく 1 行ずつ要約する', () => {
    const config = buildPresetConfig({ tls: false, scp: 'deny-delete', identity: 'read-write', boundary: 'read',
      bucketPolicy: 'allow-principal-deny-insecure' });
    const rows = iamSettings(config);
    expect(rows.map(({ key }) => key).sort()).toEqual(Object.keys(config).sort());
    expect(rows.map(({ value }) => value).join(' ')).not.toContain('→');
    expect(rows.map(({ label, value }) => [label, value])).toEqual([
      ['操作', 'ポリシーの評価'],
      ['プリンシパル', `IAM ユーザー hana（アカウント ${ACCOUNT}）`],
      ['組織での立場', 'メンバーアカウント（o-exampleorgid）'],
      ['リクエスト', 's3:GetObject（TLS なし）'],
      ['リソース', `${RESOURCE}（アカウント ${ACCOUNT}）`],
      ['SCP', 'ルート: Allow * ／ OU: Allow * ／ アカウント: Allow *; Deny s3:DeleteObject'],
      ['アイデンティティベースのポリシー', `Allow s3:GetObject、s3:PutObject（Resource: ${BUCKET}/*）`],
      ['権限の境界', 'Allow s3:Get*（Resource: *）'],
      ['リソースベースのポリシー', `Allow s3:GetObject、s3:PutObject（Resource: ${BUCKET}/*、Principal: arn:aws:iam::${ACCOUNT}:user/hana） ／ Deny s3:*（Resource: ${BUCKET}/*、Principal: *、Condition: aws:SecureTransport が false に一致）`],
    ]);
  });

  it('ロール、ルートユーザー、組織の立場、空のポリシーと root ARN を表記する', () => {
    const role = buildPresetConfig({ principal: 'role', membership: 'none', identity: 'none', crossAccount: true });
    role.resourcePolicy = [{ effect: 'Allow', actions: ['s3:GetObject'], resources: [`${BUCKET}/*`],
      principal: { arn: `arn:aws:iam::${ACCOUNT}:root` } }];
    const values = (config: Config) => Object.fromEntries(iamSettings(config).map(({ key, value }) => [key, value]));
    expect(values(role)).toMatchObject({
      principal: `ロール analytics-role（アカウント ${ACCOUNT}）`, org: '組織に入っていない',
      request: 's3:GetObject（TLS あり）', resource: `${RESOURCE}（アカウント 444455556666）`,
      scps: 'なし', identityPolicy: 'なし', boundary: 'なし',
      resourcePolicy: `Allow s3:GetObject（Resource: ${BUCKET}/*、Principal: arn:aws:iam::${ACCOUNT}:root）`,
    });
    expect(values(buildPresetConfig({ principal: 'root', membership: 'management' }))).toMatchObject({
      principal: `ルートユーザー（アカウント ${ACCOUNT}）`, org: '管理アカウント（o-exampleorgid）', resourcePolicy: 'なし',
    });
  });

  it('許可、明示的な拒否、暗黙の拒否と決め手を要約する', () => {
    expect(summarizeIam(iam().output)).toBe('許可されます');
    const explicit = buildPresetConfig({ action: 's3:DeleteObject', scp: 'deny-delete', tls: false, bucketPolicy: 'deny-insecure' });
    expect(summarizeIam(iam({ action: 's3:PutObject', scp: 'ou-read-only', identity: 'all' }).output)).toBe('拒否されます（暗黙の拒否）。SCP に、この操作を許可する Allow がない階層があります');
    expect(summarizeIam(evaluate(explicit).output)).toBe('拒否されます（明示的な拒否）。SCP（アカウント）、リソースベースのポリシーに、当てはまる Deny があります');
    expect(summarizeIam(iam({ action: 's3:PutObject' }).output)).toBe('拒否されます（暗黙の拒否）。アイデンティティベースのポリシーにもリソースベースのポリシーにも、このリクエストに当てはまる許可がありません');
    expect(summarizeIam(iam({ action: 's3:PutObject', boundary: 'read' }).output)).toBe('拒否されます（暗黙の拒否）。アイデンティティベースのポリシーにもリソースベースのポリシーにも、このリクエストに当てはまる許可がありません。権限の境界に、このリクエストに該当する Allow がありません');
  });

  it('同じアカウントの段を番号、印、状態とともに表示する', () => {
    render(<IamResult {...iam({ scp: 'full' })} />);
    expect(screen.getByText('許可されます')).toBeVisible();
    const stages = screen.getAllByRole('listitem');
    expect(stages.map((item) => item.firstElementChild?.textContent)).toEqual([
      '1明示的な拒否✓ 拒否なし', '2SCP✓ Allow あり', '3リソースベースのポリシー－ ポリシーなし',
      '4アイデンティティベースのポリシー✓ 許可あり', '5権限の境界－ ポリシーなし',
    ]);
    expect(within(stages[0]).getByText('✓')).toHaveAttribute('aria-hidden', 'true');
    expect(stages[1]).toHaveTextContent('当てはまった文: SCP（ルート）: Allow * ／ SCP（OU）: Allow * ／ SCP（アカウント）: Allow *');
    expect(stages[1]).toHaveTextContent('SCP 自体は権限を付与しません。');
    expect(screen.queryByText(/Allow がない階層:/)).not.toBeInTheDocument();
    expect(stages[2]).toHaveClass('iam-stage-muted');
    expect(stages[3]).toHaveTextContent('許可を与えています。');
  });

  it('SCP の段で当てはまった文の次に Allow がない階層を表示する', () => {
    render(<IamResult {...iam({ action: 's3:PutObject', scp: 'ou-read-only', identity: 'all' })} />);
    const scp = screen.getAllByRole('listitem')[1];
    expect(Array.from(scp.children).map((row) => row.textContent)).toEqual([
      '2SCP－ 該当する Allow がない階層あり',
      '当てはまった文: SCP（ルート）: Allow * ／ SCP（アカウント）: Allow *',
      'この操作を許可する Allow がない階層: SCP（OU）',
      '該当する Allow がない階層があるので、拒否になります。',
    ]);
  });

  it('Allow がない階層に設定済みの階層を並べる', () => {
    const config = buildPresetConfig({ action: 's3:PutObject', scp: 'full', identity: 'all' });
    config.scps = config.scps?.filter(({ at }) => at !== 'ou').map(({ at }) => ({
      at, statements: [{ effect: 'Allow', actions: ['s3:GetObject'], resources: ['*'] }],
    })) ?? null;
    render(<IamResult {...evaluate(config)} />);
    expect(screen.getByText('この操作を許可する Allow がない階層: SCP（ルート）、SCP（アカウント）')).toBeVisible();
  });

  it('権限の境界の Allow が当てはまった段は、許可ありではなく Allow ありと書き、権限を付与しないと添える', () => {
    render(<IamResult {...iam({ boundary: 'read' })} />);
    const boundary = screen.getAllByRole('listitem')[4];
    expect(boundary.firstElementChild?.textContent).toBe('5権限の境界✓ Allow あり');
    expect(boundary).toHaveTextContent('境界自体は権限を付与しません。');
    expect(screen.getAllByRole('listitem')[3].firstElementChild?.textContent).toBe('4アイデンティティベースのポリシー✓ 許可あり');
  });

  it('同じアカウントで結果が許可でないときは、許可を与えているとは書かず、該当する Allow 文があることだけを書く', () => {
    const { rerender } = render(<IamResult {...iam({ scp: 'ou-read-only', action: 's3:PutObject', identity: 'all', bucketPolicy: 'allow-principal' })} />);
    const [, , resource, identity] = screen.getAllByRole('listitem');
    expect(resource).toHaveTextContent('✓ 許可あり');
    expect(resource).toHaveTextContent('このポリシーに該当する Allow 文があります。');
    expect(identity).toHaveTextContent('✓ 許可あり');
    expect(identity).toHaveTextContent('このポリシーに該当する Allow 文があります。');
    expect(screen.queryByText('許可を与えています。')).toBeNull();
    rerender(<IamResult {...iam({ scp: 'full', action: 's3:PutObject', identity: 'all' })} />);
    expect(screen.getAllByRole('listitem')[3]).toHaveTextContent('許可を与えています。');
    expect(screen.queryByText('このポリシーに該当する Allow 文があります。')).toBeNull();
    // 別のアカウントでは、足りないのがリソースの側だけのとき、片方の評価が許可していることを、そのまま書く
    rerender(<IamResult {...iam({ crossAccount: true })} />);
    expect(screen.getByText('拒否されます', { exact: false })).toBeVisible();
    expect(screen.getAllByRole('listitem')[2]).toHaveTextContent('許可を与えています。');
    expect(screen.queryByText('このポリシーに該当する Allow 文があります。')).toBeNull();
  });

  it.each([
    ['権限の境界', { boundary: 'read' }],
    ['SCP', { scp: 'ou-read-only' }],
  ] as const)('別のアカウントで、プリンシパルの側の%sが拒否を決めるときも、アイデンティティベースの段に許可を与えているとは書かない', (_, switches) => {
    render(<IamResult {...iam({ crossAccount: true, action: 's3:PutObject', identity: 'read-write', bucketPolicy: 'allow-principal', ...switches })} />);
    const stage = (side: string, name: string) => within(screen.getByRole('heading', { name: side }).closest('section')!)
      .getAllByRole('listitem').find((item) => item.firstElementChild?.textContent?.includes(name));
    const identity = stage('プリンシパルのアカウントの評価', 'アイデンティティベースのポリシー');
    expect(identity).toHaveTextContent('✓ 許可あり');
    expect(identity).toHaveTextContent('このポリシーに該当する Allow 文があります。');
    expect(identity).not.toHaveTextContent('許可を与えています。');
    // リソースの側には上限の段がないので、その側の許可をそのまま書く
    expect(stage('リソースのアカウントの評価', 'リソースベースのポリシー')).toHaveTextContent('許可を与えています。');
  });

  it('別アカウントの段を 2 つに分け、通し番号を付ける', () => {
    render(<IamResult {...iam({ crossAccount: true })} />);
    expect(screen.getByText('別のアカウントのリソースなので、両方の評価が許可して初めて通ります。')).toBeVisible();
    const principal = screen.getByRole('heading', { name: 'プリンシパルのアカウントの評価' }).closest('section')!;
    const resource = screen.getByRole('heading', { name: 'リソースのアカウントの評価' }).closest('section')!;
    expect(within(principal).getAllByRole('listitem')).toHaveLength(4);
    expect(within(resource).getAllByRole('listitem').map((item) => item.firstElementChild?.textContent)).toEqual([
      '5明示的な拒否✓ 拒否なし', '6リソースベースのポリシー－ ポリシーなし',
    ]);
  });

  it('リソースベースのポリシーの許可は、Principal がルートユーザーの ARN のときだけアカウント全体への委任と書く', () => {
    const delegated = buildPresetConfig({ crossAccount: true });
    delegated.resourcePolicy = [{ effect: 'Allow', actions: ['s3:GetObject'], resources: [`${BUCKET}/*`],
      principal: { arn: `arn:aws:iam::${ACCOUNT}:root` } }];
    const { rerender } = render(<IamResult {...evaluate(delegated)} />);
    const resourceStage = () => within(screen.getByRole('heading', { name: 'リソースのアカウントの評価' }).closest('section')!)
      .getAllByRole('listitem')[1];
    expect(resourceStage()).toHaveTextContent('Principal 要素でルートユーザーの ARN を指定しているため、アカウント全体への委任になります。');
    rerender(<IamResult {...iam({ crossAccount: true, bucketPolicy: 'allow-principal' })} />);
    expect(resourceStage()).toHaveTextContent('許可を与えています。');
    expect(resourceStage()).not.toHaveTextContent('委任');
  });

  it.each([
    ['management', 'full', '－ 対象外（管理アカウント）'],
    ['member', 'full', '✓ Allow あり'],
    ['none', 'none', '－ ポリシーなし'],
  ] as const)('ルートユーザーには所属 %s でも同じ説明と 2 段を出す', (membership, scp, state) => {
    render(<IamResult {...iam({ principal: 'root', membership, scp })} />);
    expect(screen.getByText('ルートユーザーの場合、このシミュレーターは「明示的な拒否」と「SCP」の段だけを表示します。')).toBeVisible();
    expect(screen.getAllByRole('listitem').map((item) => item.firstElementChild?.textContent)).toEqual([
      '1明示的な拒否✓ 拒否なし', `2SCP${state}`,
    ]);
  });

  it('各段が結果にどう効くかを表示し、結果が変わると段を描き直す', () => {
    const { container, rerender } = render(<IamResult {...iam({ action: 's3:PutObject', boundary: 'read', bucketPolicy: 'allow-principal' })} />);
    expect(screen.getAllByText('同じアカウントのリソースベースのポリシーが、この IAM ユーザーの ARN を直接指定して許可しているので、ここに許可がなくても、このリクエストは許可されます。')).toHaveLength(2);
    const before = screen.getAllByRole('listitem')[0];
    rerender(<IamResult {...iam({ action: 's3:PutObject', boundary: 'read' })} />);
    expect(screen.getAllByRole('listitem')[0]).not.toBe(before);
    const boundary = screen.getAllByRole('listitem')[4];
    expect(boundary).toHaveStyle({ animationDelay: '480ms' });
    expect(boundary).toHaveClass('iam-stage-blocked');
    expect(boundary).toHaveTextContent('－ 該当する Allow なしここに該当する Allow がないので、拒否になります。');
    expect(screen.getAllByRole('listitem')[3]).toHaveTextContent(
      '－ 許可なしここにも、リソースベースのポリシーにも、このリクエストに当てはまる許可がないので、拒否になります。');
    rerender(<IamResult {...iam({ tls: false, bucketPolicy: 'deny-insecure' })} />);
    const deny = screen.getAllByRole('listitem')[0];
    expect(deny).toHaveClass('iam-stage-blocked');
    expect(deny).toHaveTextContent('✕ 拒否あり');
    expect(deny).toHaveTextContent(`当てはまった文: Deny s3:*（Resource: ${BUCKET}/*、Principal: *、Condition: aws:SecureTransport が false に一致）`);
    expect(deny).not.toHaveTextContent('→');
    expect(deny).toHaveTextContent('ここで拒否に決まります。ほかのポリシーの許可は結果を変えません。');
    expect(container).not.toHaveTextContent(/評価が終わ|この先は見ません/);
  });

  it('名指しの許可で回避した段は、結果が許可のときだけ「許可されます」と書き、ロールの実行には出さない', () => {
    const { rerender } = render(<IamResult {...iam({ action: 's3:PutObject', scp: 'ou-read-only', bucketPolicy: 'allow-principal' })} />);
    expect(screen.getByText('拒否されます', { exact: false })).toBeVisible();
    expect(screen.getByText('同じアカウントのリソースベースのポリシーが、この IAM ユーザーの ARN を直接指定して許可しているので、ここに許可がないことは拒否の理由になりません。')).toBeVisible();
    expect(screen.queryByText(/このリクエストは許可されます/)).toBeNull();
    rerender(<IamResult {...iam({ principal: 'role', action: 's3:PutObject', bucketPolicy: 'allow-principal' })} />);
    expect(screen.queryByText(/この IAM ユーザーの ARN を直接指定して/)).toBeNull();
  });

  it('折りたたんだポリシーのうち、当てはまった文だけに札を付ける', async () => {
    const user = userEvent.setup();
    render(<IamResult {...iam({ bucketPolicy: 'allow-principal-deny-insecure' })} />);
    const summary = screen.getByText('ポリシーを見る');
    const details = summary.closest('details')!;
    expect(details).not.toHaveAttribute('open');
    await user.click(summary);
    expect(details).toHaveAttribute('open');
    const inside = within(details);
    const resource = within(inside.getByRole('heading', { name: 'リソースベースのポリシー' }).closest('section')!);
    expect(resource.getAllByText('当てはまった文')).toHaveLength(1);
    expect(resource.getByText('Allow').closest('.iam-statement')).toHaveTextContent('当てはまった文');
    expect(resource.getByText('Deny').closest('.iam-statement')).not.toHaveTextContent('当てはまった文');
    expect(resource.getByText('*', { selector: 'dd' })).toBeVisible();
    expect(resource.getByText('aws:SecureTransport が false に一致')).toBeVisible();
  });
});

describe('自由に試す', () => {
  it('既定の結果を表示して読み上げ、適用されない項目を無効にする', async () => {
    const user = userEvent.setup();
    const { container } = render(<IamExplore />);
    expect(screen.getByRole('heading', { name: '自由に試す' })).toBeVisible();
    expect(screen.getByText(`IAM ユーザー hana（アカウント ${ACCOUNT}） ／ s3:GetObject（TLS あり） ／ ${RESOURCE}（アカウント ${ACCOUNT}）`)).toBeVisible();
    expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('許可されます');
    await user.selectOptions(screen.getByLabelText('プリンシパル'), 'root');
    for (const label of ['リソースのアカウント', 'アイデンティティベースのポリシー', '権限の境界', 'バケットポリシー']) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByLabelText('SCP')).toBeEnabled();
    await user.selectOptions(screen.getByLabelText('組織での立場'), 'none');
    expect(screen.getByLabelText('SCP')).toBeDisabled();
  });

  it('アクションを選ぶと、そのアクションで評価し直す', async () => {
    const user = userEvent.setup();
    const { container } = render(<IamExplore />);
    const action = screen.getByLabelText('アクション');
    expect(action).toHaveValue('s3:GetObject');
    await user.selectOptions(action, 's3:PutObject');
    expect(action).toHaveValue('s3:PutObject');
    expect(screen.getByText(`IAM ユーザー hana（アカウント ${ACCOUNT}） ／ s3:PutObject（TLS あり） ／ ${RESOURCE}（アカウント ${ACCOUNT}）`)).toBeVisible();
    expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('拒否されます（暗黙の拒否）');
  });

  it('選べない欄には評価に使った値を表示し、選べるようになったら元の選択に戻す', async () => {
    const user = userEvent.setup();
    render(<IamExplore />);
    const chosen = [
      ['リソースのアカウント', 'true', 'false'],
      ['SCP', 'deny-delete', 'none'],
      ['アイデンティティベースのポリシー', 'all', 'none'],
      ['権限の境界', 'read', 'none'],
      ['バケットポリシー', 'allow-principal', 'none'],
    ] as const;
    for (const [label, value] of chosen) await user.selectOptions(screen.getByLabelText(label), value);

    await user.selectOptions(screen.getByLabelText('プリンシパル'), 'root');
    await user.selectOptions(screen.getByLabelText('組織での立場'), 'none');
    for (const [label, , used] of chosen) {
      expect(screen.getByLabelText(label)).toBeDisabled();
      expect(screen.getByLabelText(label)).toHaveValue(used);
    }

    await user.selectOptions(screen.getByLabelText('プリンシパル'), 'user');
    await user.selectOptions(screen.getByLabelText('組織での立場'), 'member');
    for (const [label, value] of chosen) expect(screen.getByLabelText(label)).toHaveValue(value);
  });

  it('同じアカウントで組織への Allow を選ぶと入力のエラーを表示する', async () => {
    const user = userEvent.setup();
    render(<IamExplore />);
    await user.selectOptions(screen.getByLabelText('バケットポリシー'), 'allow-org');
    expect(screen.getByRole('alert')).toHaveTextContent('同じアカウントの Allow では、ルートユーザーの ARN（アカウント全体）や * を Principal に指定できません。');
    expect(screen.queryByText('ポリシーを見る')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('リソースのアカウント'), 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('ポリシーを見る')).toBeVisible();
  });
});
