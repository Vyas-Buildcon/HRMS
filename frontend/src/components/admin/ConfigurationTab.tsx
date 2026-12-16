import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { employeeService } from '../../services/employeeService';
import { leaveService, LeaveSettings, LeaveType } from '../../services/leaveService';
import { Employee } from '../../types/employee';
import { LeaveSettingsPanel } from '../../pages/LeavePage';
import { AttendancePolicy } from '../attendance/AttendanceWorkflow';
import { btn, card, errMsg, inputCls, MsgState, okMsg, PRIMARY, SECONDARY, Tabs } from '../common/ui';

type Section = 'leave' | 'attendance' | 'assets' | 'tickets';
interface Categories {
  assetTypes: Record<string, number>;
  ticketCategories: Record<string, string>;
}
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'leave', label: 'Leave types & days' },
  { id: 'attendance', label: 'Attendance rules' },
  { id: 'assets', label: 'Asset types' },
  { id: 'tickets', label: 'Help desk categories' },
];
const TEAMS: [string, string][] = [['HR', 'HR'], ['FINANCE', 'Finance'], ['ACCOUNTS', 'Accounts'], ['IT_ADMIN', 'IT / Admin']];

/** Day-to-day rules and lists that every admin role may change. */
export const ConfigurationTab: React.FC<{
  categories: Categories;
  canEdit: boolean;
  save: (body: Partial<Categories>) => void;
  setMsg: (m: MsgState) => void;
}> = ({ categories, canEdit, save, setMsg }) => {
  const [section, setSection] = useState<Section>('leave');
  const flash = (text: string, ok = true) => setMsg(ok ? okMsg(text) : { ok: false, text: [text] });
  return (
    <div className="space-y-4">
      <Tabs tabs={SECTIONS} value={section} onChange={(s) => { setSection(s); setMsg(null); }} />
      {section === 'leave' && <LeaveRules canEdit={canEdit} flash={flash} setMsg={setMsg} />}
      {section === 'attendance' && <div className="max-w-xl"><AttendancePolicy canEdit={canEdit} flash={flash} /></div>}
      {section === 'assets' && (
        <CategoryList
          key="assets"
          canEdit={canEdit}
          setMsg={setMsg}
          items={categories.assetTypes}
          newValue="5"
          note="Employees choose from this list when they request an asset. The useful life is used for depreciation. Existing assets keep their type."
          valueLabel="Useful life (years)"
          field={(value, onChange, disabled) => (
            <input type="number" min={0.5} step={0.5} className={inputCls} aria-label="Useful life in years" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} />
          )}
          onSave={(list) => save({ assetTypes: Object.fromEntries(list.map(([code, v]) => [code, Number(v)])) })}
        />
      )}
      {section === 'tickets' && (
        <CategoryList
          key="tickets"
          canEdit={canEdit}
          setMsg={setMsg}
          items={categories.ticketCategories}
          newValue="HR"
          locked={(value) => value === 'ICC'}
          note="Each ticket goes to the team of its category. POSH and grievance complaints always go to the Internal Complaints Committee and cannot be changed."
          valueLabel="Handled by"
          field={(value, onChange, disabled) =>
            value === 'ICC' ? (
              <p className="text-xs text-slate-500 py-2.5">Internal Complaints Committee</p>
            ) : (
              <select className={inputCls} aria-label="Handled by" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
                {TEAMS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            )
          }
          onSave={(list) => save({ ticketCategories: Object.fromEntries(list) })}
        />
      )}
    </div>
  );
};

const LeaveRules: React.FC<{ canEdit: boolean; flash: (t: string, ok?: boolean) => void; setMsg: (m: MsgState) => void }> = ({ canEdit, flash, setMsg }) => {
  const [data, setData] = useState<{ types: LeaveType[]; settings: LeaveSettings } | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const load = () => leaveService.getTypes().then(setData).catch((e) => setMsg(errMsg(e)));
  useEffect(() => {
    load();
    if (canEdit) employeeService.getEmployees().then((r) => setEmployees(r.employees)).catch(() => undefined);
  }, [canEdit]);
  if (!data) return null;
  return <LeaveSettingsPanel types={data.types} settings={data.settings} employees={employees} canEdit={canEdit} onSaved={load} flash={flash} />;
};

interface Row {
  id: number;
  code: string;
  value: string;
}

const CategoryList: React.FC<{
  items: Record<string, string | number>;
  note: string;
  valueLabel: string;
  newValue: string;
  canEdit: boolean;
  locked?: (value: string) => boolean;
  field: (value: string, onChange: (v: string) => void, disabled: boolean) => React.ReactNode;
  onSave: (list: [string, string][]) => void;
  setMsg: (m: MsgState) => void;
}> = ({ items, note, valueLabel, newValue, canEdit, locked, field, onSave, setMsg }) => {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => setRows(Object.entries(items).map(([code, value], id) => ({ id, code: code.replace(/_/g, ' '), value: String(value) }))), [items]);
  const change = (id: number, patch: Partial<Row>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const submit = () => {
    const names = rows.map((r) => r.code.trim().toUpperCase());
    if (names.some((n) => !n)) return setMsg({ ok: false, text: ['Give every category a name, or remove the empty row.'] });
    if (new Set(names).size !== names.length) return setMsg({ ok: false, text: ['Two categories have the same name.'] });
    onSave(rows.map((r, i) => [names[i], r.value]));
  };

  return (
    <div className={`${card} max-w-2xl`}>
      <p className="text-xs text-slate-500">{note}</p>
      <div className="grid grid-cols-[1fr_1fr_2.5rem] gap-2 items-center">
        <span className="text-xs font-semibold text-slate-700">Name</span>
        <span className="text-xs font-semibold text-slate-700">{valueLabel}</span>
        <span />
        {rows.map((r) => {
          const fixed = !canEdit || !!locked?.(r.value);
          return (
            <React.Fragment key={r.id}>
              <input className={inputCls} aria-label="Category name" maxLength={30} disabled={fixed} value={r.code} onChange={(e) => change(r.id, { code: e.target.value })} />
              {field(r.value, (value) => change(r.id, { value }), fixed)}
              {fixed ? (
                <span />
              ) : (
                <button type="button" aria-label={`Remove ${r.code || 'empty row'}`} onClick={() => setRows(rows.filter((x) => x.id !== r.id))} className="text-slate-400 hover:text-rose-600 cursor-pointer flex justify-center">
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </React.Fragment>
          );
        })}
      </div>
      {canEdit && (
        <div className="flex justify-between">
          <button type="button" className={btn(SECONDARY)} onClick={() => setRows([...rows, { id: Math.max(-1, ...rows.map((r) => r.id)) + 1, code: '', value: newValue }])}>
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
          <button type="button" className={btn(PRIMARY)} onClick={submit}>Save</button>
        </div>
      )}
    </div>
  );
};
