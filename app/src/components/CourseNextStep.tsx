import { Suspense, use, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { CourseItem, CourseUnit } from '../content/course-types';
import { loadCourse, loadDocs, loadLabIndex, loadLessons, loadPatternIndex, loadSimIndex } from '../content/loader';
import type { DocEntry, LabMeta, LessonMeta, PatternMeta, ReviewStatus, SimIndexEntry } from '../content/types';
import { appendEvent } from '../db/repo';
import { nextStep } from '../domain/course';
import { mockKindLabel } from '../domain/labels';
import { useStudy } from '../state/study';
import { useSaveAction } from '../state/useSaveAction';
import { SaveError } from './SaveError';
import { withWordBreaks } from './word-breaks';

export function unitTitle(unit: CourseUnit): string {
  return `U${unit.id.slice(1)} ${unit.title}`;
}

export function courseItemDetails(
  item: CourseItem, unitId: string, lessons: LessonMeta[], docs: DocEntry[],
  labs: LabMeta[] = [], patterns: PatternMeta[] = [], sims: SimIndexEntry[] = [],
): {
  label: string; title: string; to: string; action: string; minutes?: number; status?: LabMeta['status'];
  /** レッスン・早見表・ガイドの検証状態（一覧には修正待ちだけを出す） */
  review?: ReviewStatus;
} {
  switch (item.kind) {
    case 'lesson': {
      const lesson = lessons.find((l) => l.id === item.ref);
      return { label: 'レッスン', title: lesson?.title ?? item.ref, to: `/lessons/${item.ref}`, action: 'レッスンを読む', minutes: lesson?.estimatedMinutes, review: lesson?.status };
    }
    case 'doc': {
      const doc = docs.find((d) => d.id === item.ref);
      const label = (doc?.kind === 'guide' || item.ref.startsWith('guide-')) ? 'ガイド' : '早見表';
      return { label, title: doc?.title ?? item.ref, to: `/docs/${item.ref}`, action: `${label}を読む`, review: doc?.status };
    }
    case 'lab': {
      const lab = labs.find((l) => l.id === item.ref);
      return { label: 'ミニラボ', title: lab?.title ?? item.ref, to: `/labs/${item.ref}`, action: 'ミニラボを読む', minutes: lab?.estimatedMinutes, status: lab?.status };
    }
    case 'pattern': {
      const pattern = patterns.find((p) => p.id === item.ref);
      return { label: '設計パターン', title: pattern?.title ?? item.ref, to: `/patterns/${item.ref}`, action: '設計パターンを読む', status: pattern?.status };
    }
    case 'sim': {
      const entry = sims.find(({ scenarios }) => scenarios.some(({ id }) => id === item.ref));
      const scenario = entry?.scenarios.find(({ id }) => id === item.ref);
      // 索引になくても、シナリオ ID の接頭辞を使って詳細画面の「見つかりません」へ案内する。
      const simId = entry?.id ?? item.ref.split('-')[1];
      return {
        label: 'シミュレーター', title: scenario?.title ?? item.ref, to: `/sims/${simId}/${item.ref}`,
        action: 'シミュレーターへ', status: scenario?.status,
      };
    }
    case 'practice':
      return { label: 'ユニット演習', title: 'ユニット演習', to: `/course/${unitId}`, action: 'ユニット演習へ' };
    case 'drill':
      return { label: '判断軸ドリル', title: '判断軸ドリル', to: '/drill', action: '判断軸ドリルへ' };
    case 'analysis':
      return { label: '弱点分析', title: '弱点分析', to: '/analysis', action: '弱点分析へ' };
    case 'mock':
      return { label: '模擬試験', title: mockKindLabel(item.mock), to: '/mock', action: '模擬試験へ' };
  }
}

function MarkDone({ unitId, itemKey, onSaved }: { unitId: string; itemKey: string; onSaved: () => void }) {
  const { busy, error, run } = useSaveAction('進み具合を記録できませんでした。もう一度お試しください。');
  const mark = () => run(async () => {
    await appendEvent({ type: 'course-check', unitId, itemKey, done: true });
    onSaved();
  });
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={mark}>済みにする</button>
      <SaveError text={error} />
    </>
  );
}

function NextStepCard({ showCourseLink }: { showCourseLink: boolean }) {
  const study = useStudy();
  const course = use(loadCourse());
  const next = course && nextStep(course, study);
  const heading = useRef<HTMLHeadingElement>(null);
  const [completed, setCompleted] = useState<CourseItem | null>(null);
  useEffect(() => {
    if (completed && completed !== next?.item) {
      heading.current?.focus();
      setCompleted(null);
    }
  }, [completed, next?.item]);
  if (!course) return null;

  const itemKey = next?.item.kind === 'doc' ? `doc:${next.item.ref}` : next?.item.kind === 'analysis' ? 'analysis' : null;
  const lessons = next?.item.kind === 'lesson' ? use(loadLessons()) : [];
  const docs = next?.item.kind === 'doc' ? use(loadDocs()) : [];
  const labs = next?.item.kind === 'lab' ? use(loadLabIndex()) : [];
  const patterns = next?.item.kind === 'pattern' ? use(loadPatternIndex()) : [];
  const sims = next?.item.kind === 'sim' ? use(loadSimIndex()) : [];
  const details = next && courseItemDetails(next.item, next.unit.id, lessons, docs, labs, patterns, sims);

  return (
    <section className="card course-text" aria-labelledby="course-next-h">
      <h2 id="course-next-h" ref={heading} tabIndex={-1}>次にやること</h2>
      {next && details ? (
        <p><strong>{withWordBreaks(unitTitle(next.unit))}</strong><br />{withWordBreaks(details.title)}</p>
      ) : <p>コースの項目はすべて済みです。</p>}
      <div className="btn-row">
        {details && <Link className="btn primary" to={details.to}>{details.action}</Link>}
        {next && itemKey && (
          <MarkDone key={`${next.unit.id}:${itemKey}`} unitId={next.unit.id} itemKey={itemKey} onSaved={() => setCompleted(next.item)} />
        )}
        {showCourseLink && <Link className="btn" to="/course">コースを見る</Link>}
      </div>
    </section>
  );
}

export function CourseNextStep({ showCourseLink = true }: { showCourseLink?: boolean }) {
  return <Suspense fallback={null}><NextStepCard showCourseLink={showCourseLink} /></Suspense>;
}
