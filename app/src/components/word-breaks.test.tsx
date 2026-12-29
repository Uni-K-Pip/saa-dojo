import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeContentFiles, makeQuestion } from '../test/fixtures';
import { renderApp, resetDb, useFakeContent } from '../test/render';
import { Paragraphs } from './AnswerFeedback';
import { ArtifactView } from './ArtifactView';
import { FactMarks } from './FactMarks';
import { Markdown } from './Markdown';
import { QuestionView } from './QuestionView';
import { splitLongWords } from './word-breaks';

const arn = 'arn:aws:iam::111122223333:root';
const action = 'ec2:DisableEbsEncryptionByDefault';
const metric = 'ApproximateNumberOfMessagesVisible';

describe('長い語の折り返し候補', () => {
  it.each([
    'arn:|aws:|iam::|111122223333:|root',
    'arn:|aws:|iam::|444455556666:|role/|example-|cross-|account-|role',
    'com.|amazonaws.|global.|cloudfront.|origin-|facing',
    'token.|actions.|githubusercontent.|com:|sub',
    'On|Demand|Percentage|Above|Base|Capacity',
    'Provisioned|Throughput|Exceeded|Exception',
    'Approximate|Number|Of|Messages|Visible',
    'ec2:|Disable|Ebs|Encryption|By|Default',
    'Abort|Incomplete|Multipart|Upload',
    'ABC|Def_|HTTP|Request|Header',
    'https://|example.|com/|path',
    'logs.|us-|east-1.|amazonaws.|com',
    'arn:|aws:|s3:::|example-|bucket/*',
    'kinesis:|Put|Records', // 18 字
    'Long|Identifier|EndingX',
  ])('%s', (expected) => {
    const word = expected.replaceAll('|', '');
    const parts = splitLongWords(word);
    expect(parts).toEqual(expected.split('|'));
    expect(parts.join('')).toBe(word);
  });

  it('17 字以下の語、区切れない語、空白と日本語はそのまま残す', () => {
    const unchanged = 'kinesis:PutRecord、CloudFront と AWS_IAM\n01234567890123456789';
    expect(splitLongWords(unchanged)).toEqual([unchanged]);
    const sentence = `${unchanged}で${arn}、\n${action}を使う。`;
    const parts = splitLongWords(sentence);
    expect(parts.join('')).toBe(sentence);
    expect(parts[0]).toBe(`${unchanged}でarn:`);
    expect(parts).toContain('root、\nec2:');
  });
});

describe('画面に出すときの折り返し', () => {
  it('見出し、文、コード、リンクの文字だけを分け、表と pre は変えない', () => {
    const href = 'https://example.com/long-link-target';
    const md = [
      `## ${metric}`,
      `- ${arn} と \`${action}\` と [${metric}](${href})`,
      `| ${metric} | 値 |\n|---|---|\n| **${arn}** | \`${action}\` |`,
      `~~~\n${action}\n~~~`,
    ].join('\n\n');
    const { container } = render(<Markdown>{md}</Markdown>);
    expect(screen.getByRole('heading', { name: metric }).querySelector('wbr')).toBeTruthy();
    const li = screen.getByRole('listitem');
    expect(li.textContent).toBe(`${arn} と ${action} と ${metric}`);
    expect(li.querySelector(':scope > wbr')).toBeTruthy();
    expect(li.querySelector('code wbr')).toBeTruthy();
    const link = screen.getByRole('link', { name: metric });
    expect(link).toHaveAttribute('href', href);
    expect(link.querySelector('wbr')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('table').querySelector('wbr')).toBeNull();
    expect(container.querySelector('pre code')?.textContent).toBe(action + '\n');
    expect(container.querySelector('pre wbr')).toBeNull();
  });

  it('長い問題 ID を丸ごと差し替え、差し替えない場合はコードの文字を保つ', () => {
    const id = 'saa-basics-abcdef-001';
    const renderQuestionRef = vi.fn((value: string) => <button>{value} を解く</button>);
    const md = '`' + id + '`';
    const { rerender, container } = render(<Markdown renderQuestionRef={renderQuestionRef}>{md}</Markdown>);
    expect(renderQuestionRef).toHaveBeenCalledWith(id);
    expect(screen.getByRole('button')).toHaveTextContent(id + ' を解く');
    rerender(<Markdown renderQuestionRef={() => null}>{md}</Markdown>);
    expect(container.querySelector('code')?.textContent).toBe(id);
  });

  it.each(['Markdown', '問題の解説'])('%s で長い語の前後にある印の位置と読み上げ名を保つ', (kind) => {
    const before = `${action}です。`;
    const sentence = `${metric}を確認します。`;
    const text = before + sentence + '次の文です。';
    const marks = [{ start: before.length, end: before.length + sentence.length, facts: ['sqs.example'] }];
    const { container } = render(kind === 'Markdown'
      ? <Markdown marks={marks}>{text}</Markdown>
      : <FactMarks marks={marks}><Paragraphs text={text} marks={marks} /></FactMarks>);
    const p = container.querySelector('p')!;
    expect(p.textContent).toBe(text);
    expect(p.querySelector(':scope > wbr')).toBeTruthy();
    const join = screen.getByRole('button', { name: `「…${sentence.slice(-12)}」のくわしい説明（1 件）` }).parentElement!;
    expect(join.previousElementSibling?.textContent).toBe(sentence);
    expect(join.previousElementSibling?.querySelector('wbr')).toBeTruthy();
    expect(join.nextSibling?.textContent).toBe('次の文です。');
  });

  it('その場の確認で選択肢の名前と正誤を保ち、理由にも候補を入れる', () => {
    const md = [
      '> **その場の確認**', `> ${metric}はどれですか？`, '>',
      `> - [x] ${action}`, '> - [ ] その他', '>', `> ${arn}です。`,
    ].join('\n');
    const onCheckAnswer = vi.fn();
    const { container } = render(<Markdown onCheckAnswer={onCheckAnswer}>{md}</Markdown>);
    const button = screen.getByRole('button', { name: action });
    expect(button.querySelector('wbr')).toBeTruthy();
    fireEvent.click(button);
    expect(onCheckAnswer).toHaveBeenCalledWith(expect.objectContaining({ choice: 1, correct: true }));
    expect(container.querySelector('.inline-check-reason wbr')).toBeTruthy();
  });

  it('問題文と選択肢の文字、読み上げ名、選択する ID を保つ', () => {
    const q = makeQuestion({ id: 'saa-1.1-ex-001', stem: metric });
    q.options[0].text = action;
    const onSelect = vi.fn();
    const { container } = render(
      <QuestionView q={q} order={['a', 'b']} selected={[]} onSelect={onSelect} confidence={null} onConfidence={vi.fn()} />,
    );
    expect(container.querySelector('.stem')?.textContent).toBe(metric);
    expect(container.querySelector('.stem wbr')).toBeTruthy();
    expect(container.querySelector('.option-text wbr')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('.option-text')?.textContent).toBe('A. ' + action);
    fireEvent.click(screen.getByRole('radio', { name: 'A.' + action }));
    expect(onSelect).toHaveBeenCalledWith(['a']);
  });

  it('埋め込みの実物の行にある ARN にも候補を入れる', () => {
    const text = `"AWS": "${arn}"`;
    const { container } = render(<ArtifactView item={{
      id: 'ar-test', title: '信頼ポリシー', kind: 'bucket-policy', kindLabel: 'ポリシー', format: 'json',
      status: 'verified', lines: [{ indent: 2, text, starts: [], marks: [] }], notes: [],
    }} />);
    expect(container.querySelector('.ar-text')?.textContent).toBe(text);
    expect(container.querySelectorAll('.ar-text wbr')).toHaveLength(4);
  });

  it('図鑑の見出しは札と分けてひとまとまりにし、開いた本文にも候補を入れる', async () => {
    await resetDb();
    useFakeContent(makeContentFiles([], {
      services: [{ id: 'sqs', name: 'Amazon SQS', aliases: [], category: '統合', source: 'inScope' }],
      'catalog:sqs': {
        id: 'sqs', tier: 1, status: 'verified', summary: 'キュー', seeAlso: [],
        facts: [{
          id: 'sqs.metric', title: metric, text: metric + 'を監視します。', kind: 'feature',
          depth: 'core', status: 'pending', sources: [], checkedAt: '2026-12-01',
        }],
      },
    }));
    const { container } = renderApp('/services/sqs?f=metric');
    await screen.findByRole('heading', { name: 'Amazon SQS' });
    const fact = container.querySelector('details[open]')!;
    const title = fact.querySelector('summary > span:first-child')!;
    expect(title.textContent).toBe(metric);
    expect(title.querySelector('wbr')).toBeTruthy();
    expect(fact.querySelector('p wbr')).toBeTruthy();
  });
});
