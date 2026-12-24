// 表の狭い列で、言葉のまとまりの中では折らない。折ってよい所は、まとまりの間（空白はそのまま渡す）
import { Fragment } from 'react';

export function Keep({ parts }: { parts: string[] }) {
  return parts.map((p, i) =>
    p === ' ' ? (
      ' '
    ) : (
      <Fragment key={i}>
        <span className="keep">{p}</span>
        <wbr />
      </Fragment>
    ),
  );
}
