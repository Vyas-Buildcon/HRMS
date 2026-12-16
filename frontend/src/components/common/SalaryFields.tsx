import React from 'react';

export interface SalaryInput {
  /** Yearly Basic + DA; '' until HR types a figure */
  basicDa: number | '';
  /** Yearly HRA; '' until HR types a figure */
  hra: number | '';
}

export const emptySalary: SalaryInput = { basicDa: '', hra: '' };

const fieldCls =
  'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/25';

/** Basic + DA and HRA inputs with the Gross CTC added up automatically (all yearly). The server does the same sum. */
export const SalaryFields: React.FC<{ value: SalaryInput; onChange: (v: SalaryInput) => void }> = ({ value, onChange }) => {
  const gross = Number(value.basicDa || 0) + Number(value.hra || 0);
  const input = (key: keyof SalaryInput, label: string, placeholder: string) => (
    <label className="block text-xs font-semibold text-slate-700">
      {label}
      <input
        type="number"
        required
        min="0"
        step="any"
        value={value[key]}
        onChange={(e) => onChange({ ...value, [key]: e.target.value === '' ? '' : Number(e.target.value) })}
        className={fieldCls}
        placeholder={placeholder}
      />
    </label>
  );
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {input('basicDa', 'Basic + DA (₹ per year) *', '800000')}
      {input('hra', 'HRA (₹ per year) *', '400000')}
      <label className="block text-xs font-semibold text-slate-700">
        Gross CTC (₹ per year)
        <input
          type="text"
          readOnly
          value={gross.toLocaleString('en-IN')}
          title="Basic + DA plus HRA, added automatically"
          className={`${fieldCls} bg-slate-100 font-bold cursor-not-allowed`}
        />
      </label>
    </div>
  );
};
