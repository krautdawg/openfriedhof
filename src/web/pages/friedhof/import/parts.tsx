import type { ImportProblem } from '../../../../shared/friedhof/common.ts';
import { useText, type TextKey } from '../../../lang/index.ts';
import { ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useRestWord } from '../shared/Status.tsx';

/** What the server said: the reason if it has one, and the title before it. */
export const problemOf = (e: unknown) => (e instanceof ApiError ? [e.problem.title, e.problem.errors?.[0]?.message ?? e.problem.detail].filter(Boolean).join(' ') : String(e));

export function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  const tx = useText();
  return <div className="alert alert-error" role="alert"><p>{tx('import.failed')} {problemOf(error)}</p><button className="btn" onClick={retry}>{tx('import.retry')}</button></div>;
}

/** The sentence for a problem code; `text` is the value it is about. */
export function useProblemText() {
  const tx = useText();
  const f = useFormat();
  const rest = useRestWord();
  return (p: Pick<ImportProblem, 'code' | 'text'>) => tx(`import.problem.${p.code}` as TextKey, { rest, text: p.text.replace(/\d{4}-\d\d-\d\d/g, (d) => f.day(d)) });
}
