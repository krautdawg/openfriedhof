import { useQuery } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Me } from '../../../../shared/auth.ts';
import type { Cemetery } from '../../../../shared/friedhof/graves.ts';
import { Field } from '../../../components/Field.tsx';
import { PageHead } from '../../../components/PageHead.tsx';
import { useText } from '../../../lang/index.ts';
import { api } from '../../../lib/api.ts';
import { useTitle } from '../../../lib/useTitle.ts';
import '../burials/burials.css';
import { mayWrite } from '../burials/parts.tsx';

/** /register: burial register and grave directory of a cemetery, as PDF and CSV. */
export function Registers({ me }: { me: Me }) {
  const tx = useText();
  useTitle(tx('burials.registers.title'));
  const allowed = mayWrite(me);
  const { data, isError, refetch } = useQuery({ queryKey: ['cemeteries'], queryFn: () => api<Cemetery[]>('/cemeteries'), enabled: allowed });
  const [chosen, setChosen] = useState('');
  const [period, setPeriod] = useState({ from: '', to: '' });
  const id = chosen || data?.[0]?.id;
  const query = new URLSearchParams(Object.entries(period).filter(([, v]) => v)).toString();
  const files = (name: string, qs = '') => (
    <div className="actions-row">
      {(['pdf', 'csv'] as const).map((kind) => <a key={kind} className="btn" href={`/api/v1/cemeteries/${id}/${name}.${kind}${qs && `?${qs}`}`} download aria-label={`${tx(name === 'register' ? 'burials.reg.register' : 'burials.reg.directory')}: ${tx(`burials.reg.${kind}`)}`}><FileDown size={20} aria-hidden />{tx(`burials.reg.${kind}`)}</a>)}
    </div>
  );
  return (
    <div className="page burial">
      <PageHead title={tx('burials.registers.title')} intro={tx(allowed ? 'burials.reg.intro' : 'burials.reg.noRight')} />
      {isError && <p className="alert alert-error" role="alert">{tx('burials.reg.error')} <button type="button" className="linklike" onClick={() => void refetch()}>{tx('burials.retry')}</button></p>}
      {data?.length === 0 && <><p className="lead-in">{tx('burials.reg.noCemetery')}</p><Link className="btn" to="/friedhoefe">{tx('burials.reg.addCemetery')}</Link></>}
      {id && (
        <>
          {data!.length > 1 && <label className="field narrow-field"><span className="label">{tx('burials.reg.cemetery')}</span><select className="select" value={id} onChange={(e) => setChosen(e.target.value)}>{data!.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
          <section className="section paper" aria-label={tx('burials.reg.register')}>
            <div><h2>{tx('burials.reg.register')}</h2><p className="lead-in">{tx('burials.reg.registerText')}</p></div>
            <div className="form">
              <div className="form-row"><Field label={tx('burials.reg.from')} type="date" value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} /><Field label={tx('burials.reg.to')} type="date" value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} /></div>
              <p className="hint">{tx('burials.reg.period')}</p>
              {files('register', query)}
            </div>
          </section>
          <section className="section paper" aria-label={tx('burials.reg.directory')}>
            <div><h2>{tx('burials.reg.directory')}</h2><p className="lead-in">{tx('burials.reg.directoryText')}</p></div>
            {files('grave-directory')}
          </section>
          <p className="lead-in section">{tx('burials.reg.german')}</p>
        </>
      )}
    </div>
  );
}
