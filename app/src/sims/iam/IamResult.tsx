import type {
  Condition, Config, Matched, Missing, Output, Policy, PolicyPrincipal, ResourceStatement, ScpLevel, Stage, Statement,
} from '../../../../scripts/lib/sims/iam.mjs';
import type { SettingRow } from '../SimFlow';
import { withWordBreaks } from '../../components/word-breaks';

const SCP_LEVELS: Record<ScpLevel, string> = { root: 'ルート', ou: 'OU', account: 'アカウント' };
const POLICIES: Record<Policy, string> = {
  'scp-root': `SCP（${SCP_LEVELS.root}）`,
  'scp-ou': `SCP（${SCP_LEVELS.ou}）`,
  'scp-account': `SCP（${SCP_LEVELS.account}）`,
  identity: 'アイデンティティベースのポリシー',
  boundary: '権限の境界',
  'resource-policy': 'リソースベースのポリシー',
};
const MISSING: Record<Missing, string> = {
  scp: 'SCP に、この操作を許可する Allow がない階層があります',
  'no-allow': 'アイデンティティベースのポリシーにもリソースベースのポリシーにも、このリクエストに当てはまる許可がありません',
  boundary: '権限の境界に、このリクエストに該当する Allow がありません',
  'identity-side': 'プリンシパルの側のアイデンティティベースのポリシーに許可がありません',
  'resource-side': 'リソースの側のリソースベースのポリシーに許可がありません',
};
const STAGES: Record<Stage['stage'], string> = {
  deny: '明示的な拒否', scp: 'SCP', resource: POLICIES['resource-policy'],
  identity: POLICIES.identity, boundary: POLICIES.boundary,
};
const STATES: Record<Stage['state'], readonly [mark: string, label: string]> = {
  deny: ['✕', '拒否あり'],
  clear: ['✓', '拒否なし'],
  allow: ['✓', '許可あり'],
  'no-allow': ['－', '許可なし'],
  none: ['－', 'ポリシーなし'],
  exempt: ['－', '対象外（管理アカウント）'],
};
// SCP と権限の境界は上限を定めるだけで、権限を付与しない。「許可あり」「許可なし」ではなく、当てはまる Allow があるかどうかを書く
const CEILING_STATES: Record<'scp' | 'boundary', Partial<Record<Stage['state'], readonly [mark: string, label: string]>>> = {
  scp: { allow: ['✓', 'Allow あり'], 'no-allow': ['－', '該当する Allow がない階層あり'] },
  boundary: { allow: ['✓', 'Allow あり'], 'no-allow': ['－', '該当する Allow なし'] },
};
const CEILING_BLOCKS = {
  scp: '該当する Allow がない階層があるので、拒否になります。', boundary: 'ここに該当する Allow がないので、拒否になります。',
} as const;
const CEILING_PASSES = { scp: 'SCP 自体は権限を付与しません。', boundary: '境界自体は権限を付与しません。' } as const;
const IMPACTS: Record<Stage['impact'], string> = {
  'decides-deny': 'ここで拒否に決まります。ほかのポリシーの許可は結果を変えません。',
  grants: '許可を与えています。',
  passes: '',
  blocks: 'ここに許可がないので、拒否になります。',
  bypassed: '同じアカウントのリソースベースのポリシーが、この IAM ユーザーの ARN を直接指定して許可しているので、ここに許可がなくても、このリクエストは許可されます。',
  unused: '',
};
// bypassed は IAM ユーザーの ARN への名指しの許可のときだけ出る。ほかの段（SCP など）で拒否された結果では「許可されます」と言わない
const BYPASSED_NOT_ALLOWED = '同じアカウントのリソースベースのポリシーが、この IAM ユーザーの ARN を直接指定して許可しているので、ここに許可がないことは拒否の理由になりません。';
// 結果が許可でないとき、同じアカウントの評価と、同じ側の SCP か権限の境界が拒否を決める別のアカウントの評価では、ポリシーに Allow があることだけを書く（許可されたとは読ませない）
const GRANTS_NOT_ALLOWED = 'このポリシーに該当する Allow 文があります。';
// 同じアカウントのアイデンティティベースの段の「許可なし」は、リソースベースのポリシーにも許可がないときだけ拒否に効く
const SAME_ACCOUNT_IDENTITY_BLOCKS = 'ここにも、リソースベースのポリシーにも、このリクエストに当てはまる許可がないので、拒否になります。';
// Principal にルートユーザーの ARN を書いた Allow は、アカウント全体への委任
const DELEGATES = 'Principal 要素でルートユーザーの ARN を指定しているため、アカウント全体への委任になります。';
const SIDES = {
  principal: 'プリンシパルのアカウントの評価', resource: 'リソースのアカウントの評価',
} as const;

type PolicyStatement = Statement | ResourceStatement;
type PolicyStatements = Record<Policy, PolicyStatement[] | null>;
type NumberedStage = { stage: Stage; number: number };

function impactText(stage: Stage, policies: PolicyStatements, allowed: boolean, ceilingBlocks: boolean) {
  if (stage.impact === 'passes' && (stage.stage === 'scp' || stage.stage === 'boundary')) return CEILING_PASSES[stage.stage];
  if (stage.impact === 'blocks' && (stage.stage === 'scp' || stage.stage === 'boundary')) return CEILING_BLOCKS[stage.stage];
  if (stage.impact === 'bypassed' && !allowed) return BYPASSED_NOT_ALLOWED;
  if (stage.impact === 'blocks' && stage.stage === 'identity' && !stage.side) return SAME_ACCOUNT_IDENTITY_BLOCKS;
  if (stage.impact === 'grants' && stage.stage === 'resource' && stage.matched.some(({ policy, index }) => {
    const principal = (policies[policy]?.[index] as ResourceStatement | undefined)?.principal;
    return typeof principal === 'object' && principal.arn.endsWith(':root');
  })) return DELEGATES;
  if (stage.impact === 'grants' && !allowed && (!stage.side || ceilingBlocks)) return GRANTS_NOT_ALLOWED;
  return IMPACTS[stage.impact];
}

function principalText(principal: PolicyPrincipal) {
  return principal === '*' ? principal : principal.arn;
}

function conditionText({ key, value }: Condition) {
  return `${key} が ${value} に一致`;
}

function statementText({ effect, actions, resources, principal, condition }: PolicyStatement, scp = false) {
  const details = [];
  if (!scp) details.push(`Resource: ${resources.join('、')}`);
  if (principal) details.push(`Principal: ${principalText(principal)}`);
  if (condition) details.push(`Condition: ${conditionText(condition)}`);
  const summary = `${effect} ${actions.join('、')}`;
  return details.length ? `${summary}（${details.join('、')}）` : summary;
}

function policyText(statements: PolicyStatement[] | null) {
  return statements?.map((statement) => statementText(statement)).join(' ／ ') || 'なし';
}

export function iamSettings({ principal, org, request, resource, scps, identityPolicy, boundary, resourcePolicy }: Config): SettingRow[] {
  const actor = principal.kind === 'root' ? 'ルートユーザー'
    : `${principal.kind === 'user' ? 'IAM ユーザー' : 'ロール'} ${principal.name}`;
  const membership = org.membership === 'none' ? '組織に入っていない'
    : `${org.membership === 'member' ? 'メンバーアカウント' : '管理アカウント'}（${org.id}）`;
  const scpText = scps?.map(({ at, statements }) =>
    `${SCP_LEVELS[at]}: ${statements.map((statement) => statementText(statement, true)).join('; ')}`).join(' ／ ');
  return [
    { key: 'op', label: '操作', value: 'ポリシーの評価' },
    { key: 'principal', label: 'プリンシパル', value: `${actor}（アカウント ${principal.account}）` },
    { key: 'org', label: '組織での立場', value: membership },
    { key: 'request', label: 'リクエスト', value: `${request.action}（TLS ${request.tls ? 'あり' : 'なし'}）` },
    { key: 'resource', label: 'リソース', value: `${resource.arn}（アカウント ${resource.account}）` },
    { key: 'scps', label: 'SCP', value: scpText || 'なし' },
    { key: 'identityPolicy', label: POLICIES.identity, value: policyText(identityPolicy) },
    { key: 'boundary', label: POLICIES.boundary, value: policyText(boundary) },
    { key: 'resourcePolicy', label: POLICIES['resource-policy'], value: policyText(resourcePolicy) },
  ];
}

export function summarizeIam(output: Output): string {
  if (output.decision === 'allow') return '許可されます';
  if (output.decision === 'explicit-deny') {
    return `拒否されます（明示的な拒否）。${output.denyIn.map((policy) => POLICIES[policy]).join('、')}に、当てはまる Deny があります`;
  }
  return `拒否されます（暗黙の拒否）。${output.missing.map((missing) => MISSING[missing]).join('。')}`;
}

function getPolicies(config: Config): PolicyStatements {
  return {
    'scp-root': config.scps?.find(({ at }) => at === 'root')?.statements ?? null,
    'scp-ou': config.scps?.find(({ at }) => at === 'ou')?.statements ?? null,
    'scp-account': config.scps?.find(({ at }) => at === 'account')?.statements ?? null,
    identity: config.identityPolicy,
    boundary: config.boundary,
    'resource-policy': config.resourcePolicy,
  };
}

function matchedText({ policy, index }: Matched, policies: PolicyStatements) {
  const statement = policies[policy]?.[index];
  if (!statement) return [];
  const scp = policy.startsWith('scp-');
  return [`${scp ? `${POLICIES[policy]}: ` : ''}${statementText(statement, scp)}`];
}

function StageList({ stages, policies, allowed }: { stages: NumberedStage[]; policies: PolicyStatements; allowed: boolean }) {
  // 別のアカウントでは、stages は片方の側の段だけ
  const ceilingBlocks = stages.some(({ stage }) => stage.impact === 'blocks' && (stage.stage === 'scp' || stage.stage === 'boundary'));
  return (
    <ol className="iam-stage-list" role="list" start={stages[0]?.number}>
      {stages.map(({ stage, number }) => {
        const [mark, state] = ((stage.stage === 'scp' || stage.stage === 'boundary') && CEILING_STATES[stage.stage][stage.state])
          || STATES[stage.state];
        const impact = impactText(stage, policies, allowed, ceilingBlocks);
        const matched = stage.matched.flatMap((match) => matchedText(match, policies)).join(' ／ ');
        const missingScps = stage.stage === 'scp' && stage.state === 'no-allow'
          ? (Object.keys(policies) as Policy[])
            .filter((policy) => policy.startsWith('scp-') && policies[policy] !== null
              && !stage.matched.some((match) => match.policy === policy))
            .map((policy) => POLICIES[policy]).join('、')
          : '';
        const className = ['iam-stage'];
        if (stage.impact === 'decides-deny' || stage.impact === 'blocks') className.push('iam-stage-blocked');
        if (stage.state === 'none' && stage.impact === 'unused') className.push('iam-stage-muted');
        return (
          <li key={number} className={className.join(' ')} style={{ animationDelay: `${(number - 1) * 120}ms` }}>
            <p className="iam-stage-heading">
              <span className="iam-stage-number">{number}</span>
              <strong>{STAGES[stage.stage]}</strong>
              <strong className={`iam-state-${stage.state}`}><span aria-hidden="true">{mark} </span>{state}</strong>
            </p>
            {matched && <p>当てはまった文: {withWordBreaks(matched)}</p>}
            {missingScps && <p>この操作を許可する Allow がない階層: {withWordBreaks(missingScps)}</p>}
            {impact && <p>{withWordBreaks(impact)}</p>}
          </li>
        );
      })}
    </ol>
  );
}

function StatementCard({ statement, matched }: { statement: PolicyStatement; matched: boolean }) {
  const { effect, actions, resources, principal, condition } = statement;
  return (
    <div className="iam-statement">
      {matched && <span className="iam-match-badge">当てはまった文</span>}
      <dl>
        <div><dt>Effect</dt><dd>{effect}</dd></div>
        <div><dt>Action</dt><dd>{withWordBreaks(actions.join('、'))}</dd></div>
        <div><dt>Resource</dt><dd>{withWordBreaks(resources.join('、'))}</dd></div>
        {principal && <div><dt>Principal</dt><dd>{withWordBreaks(principalText(principal))}</dd></div>}
        {condition && <div><dt>Condition</dt><dd>{withWordBreaks(conditionText(condition))}</dd></div>}
      </dl>
    </div>
  );
}

function PolicyDetails({ policies, stages }: { policies: PolicyStatements; stages: Stage[] }) {
  const matches = new Set(stages.flatMap(({ matched }) => matched.map(({ policy, index }) => `${policy}:${index}`)));
  return (
    <details className="iam-policies">
      <summary>ポリシーを見る</summary>
      {(Object.keys(policies) as Policy[]).map((policy) => {
        const statements = policies[policy];
        return (
          <section key={policy} className="iam-policy">
            <h3>{POLICIES[policy]}</h3>
            {statements?.length ? statements.map((statement, index) => (
              <StatementCard key={index} statement={statement} matched={matches.has(`${policy}:${index}`)} />
            )) : <p>なし</p>}
          </section>
        );
      })}
    </details>
  );
}

export function IamResult({ config, output }: { config: Config; output: Output }) {
  const policies = getPolicies(config);
  const stages = output.stages.map((stage, index) => ({ stage, number: index + 1 }));
  const hasSides = output.stages.some(({ side }) => side);
  return (
    <div className="iam-result">
      <p className="iam-summary"><strong>{summarizeIam(output)}</strong></p>
      {config.principal.kind === 'root' && <p>ルートユーザーの場合、このシミュレーターは「明示的な拒否」と「SCP」の段だけを表示します。</p>}
      {hasSides && <p>別のアカウントのリソースなので、両方の評価が許可して初めて通ります。</p>}
      <div className="iam-stage-groups" key={JSON.stringify([config, output])}>
        {hasSides ? Object.entries(SIDES).map(([side, title]) => (
          <section key={side}>
            <h3>{title}</h3>
            <StageList stages={stages.filter(({ stage }) => stage.side === side)} policies={policies} allowed={output.allowed} />
          </section>
        )) : <StageList stages={stages} policies={policies} allowed={output.allowed} />}
      </div>
      <PolicyDetails policies={policies} stages={output.stages} />
    </div>
  );
}
