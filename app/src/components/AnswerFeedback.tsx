// 採点後の表示: 正誤、選択肢ごとの理由、解説、要点、出典、関連レッスン、誤答理由、外部リンク
import { Fragment } from 'react';
import { Link } from 'react-router';
import { placeOptionMarks, placeQuestionMarks } from '../../../scripts/lib/question-marks.mjs';
import { useStudy } from '../state/study';
import { FactMarks, MarkButton, MarkedText } from './FactMarks';
import { sentenceMarkNames } from './fact-marks.mjs';
import type { CatalogIndex, LessonMeta, Question, ServiceEntry } from '../content/types';
import { catalogPath, makeServiceLinker, questionCatalogLinks, resolveFactLinks } from '../domain/catalog';
import { relatedLessons } from '../domain/progress';
import type { MissReason } from '../domain/events';
import { LETTERS, correctIds, lettersFor } from '../domain/grading';
import { MISS_REASONS, MISS_REASON_LABELS } from '../domain/labels';
import { askText, chatGptUrl, claudeUrl, reportUrl } from '../domain/links';
import { QuestionBadges } from './QuestionView';
import { withWordBreaks } from './word-breaks';

/** サービス図鑑へのリンクを作るための、台帳と図鑑の一覧 */
export interface CatalogContext {
  registry: readonly ServiceEntry[];
  index: CatalogIndex;
}

interface Props {
  q: Question;
  order: string[];
  selected: string[];
  correct: boolean;
  /** 誤答理由の記録（未指定なら表示しない） */
  missReason?: MissReason | null;
  onMissReason?: (r: MissReason) => void;
  flagged?: boolean;
  onToggleFlag?: () => void;
  /** 現在のコンテンツのレッスン一覧（関連レッスンの表示に使う） */
  lessons?: readonly LessonMeta[];
  /** サービス図鑑へのリンクの元（未指定、または台帳が空なら欄を出さない） */
  catalog?: CatalogContext;
  showStem?: boolean;
  position?: string;
  unanswered?: boolean;
}

export function Paragraphs({ text, marks = [], offset = 0 }: {
  text: string;
  marks?: NonNullable<Question['factLinks']>['marks'];
  offset?: number;
}) {
  const { paragraphs } = placeQuestionMarks(text, marks);
  const names = sentenceMarkNames(marks.map(({ start, end }) => text.slice(start, end)));
  return paragraphs.map((parts, i) => (
    <p key={i}>
      {parts.map(({ text, index }, j) => index === undefined ? withWordBreaks(text) : (
        <Fragment key={j}>
          <MarkedText index={offset + index}>{withWordBreaks(text)}</MarkedText>
          <MarkButton index={offset + index} name={`「${names[index]}」`} />
        </Fragment>
      ))}
    </p>
  ));
}

export function AnswerFeedback({
  q,
  order,
  selected,
  correct,
  missReason,
  onMissReason,
  flagged,
  onToggleFlag,
  lessons: allLessons,
  catalog,
  showStem = true,
  position,
  unanswered,
}: Props) {
  const { settings } = useStudy();
  const links = settings.factMarks ? q.factLinks : undefined;
  const options = placeOptionMarks(order, links?.options);
  const marks = [...options.marks, ...(links?.marks ?? [])];
  const byId = new Map(q.options.map((o) => [o.id, o]));
  const right = correctIds(q);
  const ask = askText(q, order, selected);
  const lessons = allLessons ? relatedLessons(q, allLessons) : [];
  const catalogLinks = catalog ? questionCatalogLinks(q.services, catalog.registry, makeServiceLinker(catalog.registry)) : [];
  // 理由と解説に印を出しているときは、同じ事実へのリンクを重ねない
  const factLinks = catalog && !marks.length ? resolveFactLinks(q.factRefs, catalog.index) : [];
  const feedback = (
    <div className="feedback">
      <div className="question-head">
        {position && <strong>{position}</strong>}
        <QuestionBadges q={q} showQualifier />
      </div>
      <div className={`result-banner ${correct ? 'ok' : 'ng'}`} role="status">
        <span aria-hidden="true">{correct ? '◯' : '×'}</span>
        <span>{correct ? '正解' : unanswered ? '未回答' : '不正解'}</span>
        <span className="small" style={{ fontWeight: 400 }}>
          正解: {lettersFor(order, right)}
          {!correct && !unanswered && ` ／ あなたの回答: ${lettersFor(order, selected) || '—'}`}
        </span>
      </div>

      {showStem && <p className="stem">{withWordBreaks(q.stem)}</p>}

      <h3>選択肢ごとの理由</h3>
      <div className="options">
        {order.map((id, i) => {
          const o = byId.get(id);
          if (!o) return null;
          const index = options.indices.get(id);
          const picked = selected.includes(id);
          const cls = o.correct ? 'is-correct' : picked ? 'is-picked-wrong' : '';
          return (
            <div key={id} className={`option-review ${cls}`}>
              <div className="option-line">
                <strong>{LETTERS[i]}.</strong>
                <span>{withWordBreaks(o.text)}</span>
              </div>
              <div className="meta-row">
                {o.correct && <span className="badge ok">正解</span>}
                {picked && <span className={`badge ${o.correct ? 'ok' : 'ng'}`}>あなたの回答</span>}
              </div>
              <div className="rationale">
                {index === undefined ? withWordBreaks(o.rationale) : (
                  <>
                    <MarkedText index={index}>{withWordBreaks(o.rationale)}</MarkedText>
                    <MarkButton index={index} name={`選択肢 ${LETTERS[i]}`} />
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {!correct && onMissReason && (
        <fieldset className="card">
          <legend>間違えた理由（1つ選ぶと記録されます）</legend>
          <div className="chips">
            {MISS_REASONS.map((r) => (
              <label key={r} className="chip">
                <input type="radio" name={`miss-${q.id}`} value={r} checked={missReason === r} onChange={() => onMissReason(r)} />
                {MISS_REASON_LABELS[r]}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <h3>解説</h3>
      <div className="explanation">
        <Paragraphs text={q.explanation} marks={links?.marks} offset={options.marks.length} />
      </div>

      <h3>要点</h3>
      <ul>
        {q.keyPoints.map((k, i) => (
          <li key={i}>{withWordBreaks(k)}</li>
        ))}
      </ul>

      <h3>出典</h3>
      <ul>
        {q.references.map((r) => (
          <li key={r.url}>
            <a href={r.url} target="_blank" rel="noopener noreferrer">
              {withWordBreaks(r.title)}
            </a>
          </li>
        ))}
      </ul>

      {lessons.length > 0 && (
        <>
          <h3>関連レッスン</h3>
          <ul>
            {lessons.map((l) => (
              <li key={l.id}>
                <Link to={`/lessons/${l.id}`}>{withWordBreaks(l.title)}</Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {(catalogLinks.length > 0 || factLinks.length > 0) && (
        <>
          <h3>サービス図鑑</h3>
          <ul>
            {catalogLinks.map((l) => (
              <li key={l.id}>
                <Link to={catalogPath(l.id)}>{withWordBreaks(l.name)}</Link>
              </li>
            ))}
            {factLinks.map((l) => (
              <li key={l.id}>
                <Link to={catalogPath(l.entryId, l.slug)}>{withWordBreaks(l.title)}</Link>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="btn-row">
        {onToggleFlag && (
          <button type="button" className="btn small" aria-pressed={!!flagged} onClick={onToggleFlag}>
            {flagged ? '⚑ フラグを外す' : '⚐ 見直しフラグを付ける'}
          </button>
        )}
        <a className="btn small" href={chatGptUrl(ask)} target="_blank" rel="noopener noreferrer">
          ChatGPT に聞く
        </a>
        <a className="btn small" href={claudeUrl(ask)} target="_blank" rel="noopener noreferrer">
          Claude に聞く
        </a>
        <a className="btn small" href={reportUrl(q)} target="_blank" rel="noopener noreferrer">
          誤りを報告
        </a>
      </div>
      <p className="small muted">問題 ID: {withWordBreaks(q.id)}</p>
    </div>
  );
  return q.factLinks ? <FactMarks key={q.id} marks={marks}>{feedback}</FactMarks> : feedback;
}
