import { Link } from 'react-router';
import { NOT_COVERED_LINKS, READING, run, type Config } from '../../../../scripts/lib/sims/trace.mjs';
import type { SimIndexEntry, SimScenario } from '../../content/types';
import { SimFlow } from '../SimFlow';
import { TraceResult, summarizeTrace, traceSettings, withStopLabel } from './TraceResult';
import './TraceSimulator.css';

export { TraceExplore } from './TraceExplore';

export function TraceLimitations({ lines }: { lines: string[] }) {
  return (
    <ul>
      {lines.map((line) => {
        const link = Object.hasOwn(NOT_COVERED_LINKS, line) ? NOT_COVERED_LINKS[line] : undefined;
        return (
          <li key={line}>
            {line}{link && <> <Link to={`/lessons/${link.lessonRef}`}>{link.label}</Link></>}
          </li>
        );
      })}
    </ul>
  );
}

// 段の並べ方と表示の決まり（エンジンの READING）。AWS の動きを述べる規則とは分けて出す
export function TraceReading() {
  return <ul>{READING.map((line) => <li key={line}>{line}</li>)}</ul>;
}

function runTrace(config: Config) {
  const result = run(config);
  return result.ok ? { ...result, output: withStopLabel(config, result.output) } : result;
}

export function TraceScenario({ entry, scenario }: { entry: SimIndexEntry; scenario: SimScenario }) {
  return (
    <SimFlow entry={entry} scenario={scenario as SimScenario<Config>} run={runTrace}
      settings={traceSettings} summarize={summarizeTrace} Result={TraceResult}
      limitations={<TraceLimitations lines={entry.notCovered} />} reading={<TraceReading />} />
  );
}
