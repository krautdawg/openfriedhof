import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useRef, useState } from 'react';
import type { z } from 'zod';
import type { graveFile, GraveDetail } from '../../../../shared/friedhof/graves.ts';
import { useText } from '../../../lang/index.ts';
import { api, uploadFile } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useSave, Waiting } from './form.tsx';

type GraveFile = z.infer<typeof graveFile>;

/** Papers and photos of the grave; the server leaves out what this person may not see. */
export function Files({ grave: g, mayWrite }: { grave: GraveDetail; mayWrite: boolean }) {
  const tx = useText();
  const f = useFormat();
  const { busy, run, alert } = useSave();
  const [deleting, setDeleting] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const q = useQuery({ queryKey: ['graves', g.id, 'files'], queryFn: () => api<GraveFile[]>(`/graves/${g.id}/files`) });
  const address = (x: GraveFile) => `/api/v1/graves/${g.id}/files/${x.id}?inline=true`;

  async function add(files: File[]) {
    // One after another; what arrived before a refusal stays and shows up.
    await run(async () => { for (const x of files) await uploadFile(`/graves/${g.id}/files`, x, {}); });
    if (input.current) input.current.value = '';
    await q.refetch();
  }
  async function remove(id: string) {
    if (deleting !== id) return setDeleting(id);
    await run(() => api(`/graves/${g.id}/files/${id}`, { method: 'DELETE' }));
    setDeleting(undefined);
    await q.refetch();
  }

  return (
    <section aria-labelledby="grave-files">
      <h2 id="grave-files">{tx('graves.files.title')}</h2>
      {alert}
      {!q.data ? <Waiting q={q} /> : q.data.length === 0 ? <p className="muted">{tx('graves.files.empty')}</p> : (
        <ul className="rows grave-files">
          {q.data.map((x) => (
            <li key={x.id}>
              {x.mimeType.startsWith('image/') ? <img src={address(x)} alt="" loading="lazy" width={72} height={72} /> : <span className="file-icon"><FileText size={28} aria-hidden /></span>}
              <div>
                <a href={address(x)} target="_blank" rel="noreferrer">{x.name}</a>
                <small>{tx(`graves.files.purpose.${x.purpose}`)}, {f.date(x.createdAt)}, {f.bytes(x.sizeBytes)}</small>
              </div>
              {mayWrite && x.purpose === 'grave' && <button className="btn btn-danger" disabled={busy} aria-label={deleting === x.id ? undefined : tx('graves.files.delete', { name: x.name })} onClick={() => void remove(x.id)}>{tx(deleting === x.id ? 'graves.files.deleteNow' : 'graves.delete')}</button>}
            </li>
          ))}
        </ul>
      )}
      {mayWrite && (
        <div className="grave-upload">
          <input ref={input} type="file" multiple hidden accept="application/pdf,image/jpeg,image/png,image/webp" aria-label={tx('graves.files.add')} onChange={(e) => void add(Array.from(e.target.files ?? []))} />
          <button className="btn" disabled={busy} onClick={() => input.current?.click()}>{tx('graves.files.add')}</button>
          <span className="muted">{tx('graves.files.hint')}</span>
        </div>
      )}
    </section>
  );
}
