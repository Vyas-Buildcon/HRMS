/**
 * Gate pass on the Leaves page: every employee gets a few hours a month (2 by default, set in the
 * attendance policy) to leave early, all at once or split over several days. No approval is needed;
 * the reporting manager gets a notification and an e-mail. Unused hours do not carry over.
 * The server (POST /attendance/requests, kind GATE_PASS) enforces every rule shown here.
 */
import React, { useEffect, useState } from 'react';
import { request } from '../../services/api';
import { apiErrorMessages } from '../../utils/access';
import { DoorOpen, X } from 'lucide-react';

interface GatePass {
  _id: string;
  kind: string;
  date: string;
  reason: string;
  minutes?: number;
  leaveFrom?: string | null;
  shiftEnd?: string | null;
  status: string;
  approverName?: string;
  canCancel?: boolean;
}

const DEFAULT_MINUTES = 120;
const inputCls = 'w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-primary/25';
const btn = (tone: string) => `px-3 py-1.5 rounded-lg font-semibold text-xs cursor-pointer disabled:opacity-50 ${tone}`;
const hoursText = (minutes: number) => `${minutes / 60} hour${minutes === 60 ? '' : 's'}`;
const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const thisMonth = () => localDate().slice(0, 7);
const monthEnd = () => {
  const d = new Date();
  return localDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
};
const monthName = () => new Date().toLocaleString('en-IN', { month: 'long', year: 'numeric' });

export const GatePassPanel: React.FC<{ readOnly: boolean; flash: (text: string, ok?: boolean) => void }> = ({ readOnly, flash }) => {
  const [allowance, setAllowance] = useState(DEFAULT_MINUTES);
  const [passes, setPasses] = useState<GatePass[]>([]);
  const [form, setForm] = useState<{ date: string; hours: string; reason: string } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = () => {
    request<{ requests: GatePass[] }>('/attendance/requests?scope=mine')
      .then((r) => setPasses(r.requests.filter((x) => x.kind === 'GATE_PASS' && x.date.startsWith(thisMonth()))))
      .catch(() => {});
  };
  useEffect(() => {
    request<{ settings: { gatePassHours?: number } }>('/attendance/settings')
      .then((r) => setAllowance(Math.round(Number(r.settings.gatePassHours ?? DEFAULT_MINUTES / 60) * 60)))
      .catch(() => {});
    load();
  }, []);

  if (allowance <= 0) return null; // switched off in the attendance policy

  const used = passes.filter((p) => p.status === 'APPROVED').reduce((sum, p) => sum + (p.minutes ?? DEFAULT_MINUTES), 0);
  const left = Math.max(0, allowance - used);
  const options = Array.from({ length: Math.floor(left / 30) }, (_, i) => (i + 1) / 2);
  const usedPct = Math.min(100, Math.round((used / allowance) * 100));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setErrors([]);
    try {
      await request('/attendance/requests', { method: 'POST', body: JSON.stringify({ kind: 'GATE_PASS', date: form.date, hours: Number(form.hours), reason: form.reason }) });
      setForm(null);
      flash('Gate pass taken. Your manager has been informed.');
      load();
    } catch (err: any) {
      setErrors(apiErrorMessages(err));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (p: GatePass) => {
    if (!window.confirm(`Cancel your gate pass for ${p.date}? You can then use the hours on another day this month.`)) return;
    try {
      await request(`/attendance/requests/${p._id}/cancel`, { method: 'POST' });
      flash('Gate pass cancelled. Your manager has been informed.');
      load();
    } catch (err: any) {
      flash(apiErrorMessages(err).join(' '), false);
    }
  };

  return (
    <section className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="p-2 rounded-lg bg-sky-50 text-sky-700 shrink-0"><DoorOpen className="w-5 h-5" /></div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900">Gate pass · {monthName()}</p>
            <p className="text-[11px] text-slate-500">
              {hoursText(allowance)} a month to leave early, all at once or split over several days. No approval needed; your manager is informed. Unused hours don't carry over.
            </p>
          </div>
        </div>
        <div className="text-right shrink-0">
          <p className="text-2xl font-black font-mono text-slate-900">{left / 60}<span className="text-xs font-semibold text-slate-500"> of {allowance / 60} h left</span></p>
          {!readOnly && (
            <button
              disabled={left <= 0}
              onClick={() => { setErrors([]); setForm({ date: localDate(), hours: String(left / 60), reason: '' }); }}
              className={btn('bg-primary hover:bg-primary-hover text-white mt-1')}
            >
              {left > 0 ? 'Use gate pass' : 'All used this month'}
            </button>
          )}
        </div>
      </div>
      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden="true">
        <div className="h-full bg-sky-500" style={{ width: `${usedPct}%` }} />
      </div>
      {passes.length > 0 && (
        <ul className="divide-y divide-slate-100 text-xs">
          {passes.map((p) => (
            <li key={p._id} className="py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-slate-900">{p.date}</span>
                <span className="text-slate-600"> · {hoursText(p.minutes ?? DEFAULT_MINUTES)} early{p.leaveFrom ? ` · can leave from ${p.leaveFrom}` : ''}</span>
                <span className={`ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded ${p.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                  {p.status === 'APPROVED' ? 'Taken' : 'Cancelled'}
                </span>
                <p className="text-[11px] text-slate-400">{p.reason}{p.approverName ? ` · informed: ${p.approverName}` : ''}</p>
              </div>
              {p.canCancel && !readOnly && <button onClick={() => cancel(p)} className={btn('bg-white border border-slate-300 text-slate-700')}>Cancel</button>}
            </li>
          ))}
        </ul>
      )}

      {form && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form onSubmit={submit} className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">Use gate pass</h3>
              <button type="button" onClick={() => setForm(null)} aria-label="Close" className="text-slate-400 hover:text-slate-600 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            {errors.length > 0 && <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">{errors.join(' ')}</div>}
            <label className="block text-xs font-semibold text-slate-700">
              Date
              <input type="date" required min={localDate()} max={monthEnd()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={`${inputCls} mt-1`} />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Leave early by
              <select required value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} className={`${inputCls} mt-1`}>
                {options.map((h) => <option key={h} value={String(h)}>{hoursText(h * 60)}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Reason
              <textarea required rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={`${inputCls} mt-1`} placeholder="e.g. Bank work, doctor's appointment" />
            </label>
            <p className="text-[11px] text-slate-500">{hoursText(left)} left this month. Your manager gets a notification and an email.</p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setForm(null)} className={btn('bg-slate-100 text-slate-700')}>Cancel</button>
              <button type="submit" disabled={busy} className={btn('bg-slate-900 hover:bg-primary-hover text-white')}>{busy ? 'Saving...' : 'Take gate pass'}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};
