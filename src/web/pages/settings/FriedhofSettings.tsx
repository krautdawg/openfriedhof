import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ADMIN_ROLE } from '../../../shared/access.ts';
import type { Me } from '../../../shared/auth.ts';
import { REGIMES, REST_WORDS } from '../../../shared/friedhof/common.ts';
import type { FriedhofSettings } from '../../../shared/friedhof/settings.ts';
import { versionOf } from '../../../shared/version.ts';
import { AgentFactorHint } from '../../components/SecondFactor.tsx';
import { InlineEdit } from '../../components/InlineEdit.tsx';
import { api, ApiError } from '../../lib/api.ts';
import { useFormat } from '../../lib/format.ts';
import { useTitle } from '../../lib/useTitle.ts';
import { useText } from '../../lang/index.ts';
import { Choice } from '../friedhof/shared/Parts.tsx';
import { SETTINGS_KEY } from '../friedhof/shared/Status.tsx';

const PATH = '/friedhof/settings';
const load = () => api<FriedhofSettings>(PATH);
const words = (err: unknown) => (err instanceof ApiError ? (err.problem.detail ?? err.problem.title) : String(err));

/** What belongs to the cemetery office and not to one statute: data protection law, the word for the rest period, weekly mail, religion. */
export function FriedhofSettingsPage({ me }: { me: Me }) {
  const tx = useText();
  useTitle(tx('settings.friedhof.title'));
  const f = useFormat();
  const qc = useQueryClient();
  const { data: s } = useQuery({ queryKey: SETTINGS_KEY, queryFn: load });
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  const mayWrite = me.permissions.settings === 'write';

  async function save(body: Partial<FriedhofSettings>) {
    try {
      qc.setQueryData(SETTINGS_KEY, await api<FriedhofSettings>(PATH, { method: 'PATCH', body, ifMatch: versionOf(new Date(s!.updatedAt!)) }));
      setNote({ ok: true, text: tx('settings.friedhof.saved') });
    } catch (err) {
      setNote({ ok: false, text: words(err) });
      // Someone else saved meanwhile: show their state, the user repeats the change.
      await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
    }
  }

  if (!s) return <div className="skeleton" style={{ width: 280 }} />;
  const toggle = (key: 'digestMail' | 'religionEnabled', label: string, hint: string) => (
    <div className="field">
      <label className="check"><input type="checkbox" checked={s[key]} aria-describedby={`${key}-hint`} onChange={(e) => void save({ [key]: e.target.checked })} /> {label}</label>
      <span id={`${key}-hint`} className="hint">{hint}</span>
    </div>
  );
  return (
    <section aria-labelledby="fh">
      <h2 id="fh" style={{ marginBottom: 'var(--s-4)' }}>{tx('settings.friedhof.title')}</h2>
      <div aria-live="polite">{note && <p className={`alert ${note.ok ? 'alert-ok' : 'alert-error'}`} style={{ marginBottom: 'var(--s-4)' }}>{note.text}</p>}</div>
      <fieldset className="form plain-set" disabled={!mayWrite}>
        <div className="field" style={{ maxWidth: '26rem' }}>
          <label htmlFor="fh-regime">{tx('settings.friedhof.regime')}</label>
          <select id="fh-regime" className="select" value={s.regime} aria-describedby="fh-regime-hint" onChange={(e) => void save({ regime: e.target.value as FriedhofSettings['regime'] })}>
            {REGIMES.map((r) => <option key={r} value={r}>{tx(`settings.friedhof.regime.${r}`)}</option>)}
          </select>
          <span id="fh-regime-hint" className="hint">{tx('settings.friedhof.regimeHint')}</span>
        </div>
        <div className="field">
          <span className="label">{tx('settings.friedhof.authority')}</span>
          {mayWrite ? <InlineEdit label={tx('settings.friedhof.authority')} field="authority" value={s.authority} onSave={(v) => save({ authority: v })} /> : <span>{s.authority ?? '—'}</span>}
          <span className="hint">{tx('settings.friedhof.authorityHint')}</span>
        </div>
        <Choice legend={tx('settings.friedhof.restWord')} options={REST_WORDS.map((w) => ({ value: w, label: w }))} value={s.restWord} onChange={(restWord) => void save({ restWord })} />
        {toggle('digestMail', tx('settings.friedhof.digest'), `${tx('settings.friedhof.digestHint')} ${s.lastDigestAt ? tx('settings.friedhof.digestLast', { day: f.date(s.lastDigestAt) }) : tx('settings.friedhof.digestNone')}`)}
        {toggle('religionEnabled', tx('settings.friedhof.religion'), tx('settings.friedhof.religionHint'))}
      </fieldset>
    </section>
  );
}

/** Whether agents and API keys may read graves and people at all: off until the management has read what that means. */
export function AgentSwitch({ me }: { me: Me }) {
  const tx = useText();
  const f = useFormat();
  const qc = useQueryClient();
  const { data: s } = useQuery({ queryKey: SETTINGS_KEY, queryFn: load, enabled: (me.permissions.graves ?? 'none') !== 'none' });
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!s) return null;
  const on = !!s.agentsEnabledAt;

  async function change() {
    setBusy(true);
    setError(undefined);
    try {
      qc.setQueryData(SETTINGS_KEY, await api<FriedhofSettings>('/friedhof/agents', { method: 'PUT', body: { enabled: !on, understood: true } }));
      setUnderstood(false);
    } catch (err) {
      setError(words(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="ag-switch">
      <h3 id="ag-switch">{tx('settings.agents.title')}</h3>
      <p className="ag-lead" role="status"><strong>{on ? tx('settings.agents.on', { day: f.date(s.agentsEnabledAt!) }) : tx('settings.agents.off')}</strong></p>
      <p className="ag-lead">{tx('settings.agents.what')}</p>
      <p className="ag-lead">{tx('settings.agents.may')}</p>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      {!me.roles.includes(ADMIN_ROLE) ? <p className="muted">{tx('settings.agents.adminOnly')}</p> : (
        <>
          {!on && <AgentFactorHint me={me} />}
          {!on && <label className="check" style={{ marginTop: 'var(--s-3)' }}><input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} /> {tx('settings.agents.understood')}</label>}
          <div className="actions-row"><button type="button" className="btn" disabled={busy || (!on && !understood)} aria-busy={busy || undefined} onClick={() => void change()}>{tx(on ? 'settings.agents.turnOff' : 'settings.agents.turnOn')}</button></div>
        </>
      )}
    </section>
  );
}
