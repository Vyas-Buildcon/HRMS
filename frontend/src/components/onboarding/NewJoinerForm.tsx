/**
 * New joiner form: the one format used to bring a person into the HRMS (Recruitment > Convert to
 * employee). It creates the login on the personal e-mail, puts the employee in the onboarding queue
 * and e-mails the onboarding invite (POST /onboarding/employees, or the convert route that wraps it).
 * PAN, Aadhaar, bank and the rest are filled in by the new joiner during self-onboarding.
 */
import React, { useEffect, useState } from 'react';
import { employeeService } from '../../services/employeeService';
import { attendanceService } from '../../services/attendanceService';
import { Department, Designation, SALUTATIONS } from '../../types/employee';
import { Shift } from '../../types/attendance';
import { Briefcase, Building, Plus, UserPlus, X } from 'lucide-react';

export interface NewJoinerData {
  salutation: string;
  firstName: string;
  lastName: string;
  personalEmail: string;
  phone: string;
  employeeCode: string;
  joiningDate: string;
  employmentType: 'FULL_TIME' | 'INTERN' | 'PART_TIME' | 'CONTRACT';
  department: string;
  designation: string;
  shift: string;
  location: string;
  basicDa: number;
  hra: number;
  annualSalary: number;
  reportingManagerId?: string;
}

export const emptyJoiner = (): NewJoinerData => ({
  salutation: '',
  firstName: '',
  lastName: '',
  personalEmail: '',
  phone: '',
  employeeCode: '',
  joiningDate: new Date().toISOString().split('T')[0],
  employmentType: 'FULL_TIME',
  department: '',
  designation: '',
  shift: 'Standard General (09:00 - 18:00)',
  location: '',
  basicDa: 0,
  hra: 0,
  annualSalary: 0,
});

export const NewJoinerFormModal: React.FC<{
  title: string;
  subtitle?: string;
  banner?: React.ReactNode;
  initial?: Partial<NewJoinerData>;
  submitLabel?: string;
  /** Employee code may be left blank: the server gives the next RVG number. */
  codeOptional?: boolean;
  onClose: () => void;
  /** Save the joiner; throw to show the error in the form. */
  onSubmit: (data: NewJoinerData) => Promise<void>;
}> = ({ title, subtitle, banner, initial, submitLabel = 'Submit', codeOptional = false, onClose, onSubmit }) => {
  // Add Joiner Modal State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [addFormError, setAddFormError] = useState<string | null>(null);
  const [addFormData, setAddFormData] = useState<NewJoinerData>({ ...emptyJoiner(), ...initial });

  const [departments, setDepartments] = useState<Department[]>([]);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);

  // Modal State for Quick Add Department
  const [isDeptModalOpen, setIsDeptModalOpen] = useState(false);
  const [isDeptSubmitting, setIsDeptSubmitting] = useState(false);
  const [deptFormError, setDeptFormError] = useState<string | null>(null);
  const [deptFormData, setDeptFormData] = useState({ name: '', code: '' });

  // Modal State for Quick Add Designation
  const [isDesigModalOpen, setIsDesigModalOpen] = useState(false);
  const [isDesigSubmitting, setIsDesigSubmitting] = useState(false);
  const [desigFormError, setDesigFormError] = useState<string | null>(null);
  const [desigFormData, setDesigFormData] = useState({ title: '', code: '', level: 'L2' });

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeptFormError(null);
    setIsDeptSubmitting(true);
    try {
      const code = deptFormData.code.trim().toUpperCase() || deptFormData.name.trim().slice(0, 4).toUpperCase();
      const res = await employeeService.createDepartment({
        name: deptFormData.name.trim(),
        code,
      });
      if (res.success && res.department) {
        setDepartments((prev) => [...prev, res.department]);
        setAddFormData((prev) => ({ ...prev, department: res.department.name }));
        setIsDeptModalOpen(false);
        setDeptFormData({ name: '', code: '' });
      }
    } catch (err: any) {
      setDeptFormError(err.message || 'Failed to create department');
    } finally {
      setIsDeptSubmitting(false);
    }
  };

  const handleCreateQuickDesignation = async (e: React.FormEvent) => {
    e.preventDefault();
    setDesigFormError(null);
    setIsDesigSubmitting(true);
    try {
      const code = desigFormData.code.trim().toUpperCase() || desigFormData.title.trim().slice(0, 4).toUpperCase();
      const res = await employeeService.createDesignation({
        title: desigFormData.title.trim(),
        code,
        level: desigFormData.level,
        department: addFormData.department,
      });
      if (res.success && res.designation) {
        setDesignations((prev) => [...prev, res.designation]);
        setAddFormData((prev) => ({ ...prev, designation: res.designation.title }));
        setIsDesigModalOpen(false);
        setDesigFormData({ title: '', code: '', level: 'L2' });
      }
    } catch (err: any) {
      setDesigFormError(err.message || 'Failed to create designation');
    } finally {
      setIsDesigSubmitting(false);
    }
  };

  useEffect(() => {
    Promise.all([
      employeeService.getDepartments().catch(() => ({ departments: [] as Department[] })),
      employeeService.getDesignations().catch(() => ({ designations: [] as Designation[] })),
      attendanceService.getShifts().catch(() => ({ shifts: [] as Shift[] })),
    ]).then(([deptRes, desigRes, shiftRes]) => {
      if (deptRes?.departments) setDepartments(deptRes.departments);
      if (desigRes?.designations) setDesignations(desigRes.designations);
      if (shiftRes?.shifts) setShifts(shiftRes.shifts.filter((s) => s.status !== 'ENDED' && s.isActive !== false));
    });
  }, []);

  const handleCreateQueueJoiner = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddFormError(null);
    setIsSubmitting(true);
    try {
      await onSubmit(addFormData);
    } catch (err: any) {
      setAddFormError(err.message || 'Could not save the employee');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{title}</h3>
                  {subtitle && <p className="text-[11px] text-slate-500">{subtitle}</p>}
                </div>
              </div>
              <button
                onClick={() => onClose()}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateQueueJoiner} className="p-6 space-y-4">
              {banner}
              {addFormError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-xs text-rose-700 rounded-lg">
                  {addFormError}
                </div>
              )}

              <div className="grid grid-cols-[5.5rem_1fr_1fr] gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Salutation</label>
                  <select
                    value={addFormData.salutation}
                    onChange={(e) => setAddFormData({ ...addFormData, salutation: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-xs bg-white"
                  >
                    <option value="">—</option>
                    {SALUTATIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">First Name *</label>
                  <input
                    type="text"
                    required
                    value={addFormData.firstName}
                    onChange={(e) => setAddFormData({ ...addFormData, firstName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary/25"
                    placeholder="Ananya"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Last Name *</label>
                  <input
                    type="text"
                    required
                    value={addFormData.lastName}
                    onChange={(e) => setAddFormData({ ...addFormData, lastName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary/25"
                    placeholder="Sharma"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Personal Email Address * (login)</label>
                  <input
                    type="email"
                    required
                    value={addFormData.personalEmail}
                    onChange={(e) => setAddFormData({ ...addFormData, personalEmail: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary/25"
                    placeholder="ananya.sharma@gmail.com"
                  />
                </div>
                <p className="text-[11px] text-slate-500 -mt-1">The onboarding link goes here and this is the login. The employee adds their work email later in My Profile; from then on all emails go to the work email.</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Phone Number</label>
                  <input
                    type="tel"
                    value={addFormData.phone}
                    onChange={(e) => setAddFormData({ ...addFormData, phone: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    placeholder="+91 98765 43210"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Employee ID / Code{codeOptional ? '' : ' *'}</label>
                  <input
                    type="text"
                    required={!codeOptional}
                    value={addFormData.employeeCode}
                    onChange={(e) => setAddFormData({ ...addFormData, employeeCode: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono uppercase"
                    placeholder={codeOptional ? 'Blank = next RVG number' : 'e.g. RVG-003'}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-700">Department *</label>
                    <button
                      type="button"
                      onClick={() => setIsDeptModalOpen(true)}
                      className="text-[11px] font-bold text-emerald-600 hover:text-emerald-800 flex items-center gap-0.5 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Dept
                    </button>
                  </div>
                  <select
                    value={addFormData.department}
                    onChange={(e) => setAddFormData({ ...addFormData, department: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary/25"
                  >
                    {departments.map((d) => (
                      <option key={d._id} value={d.name}>
                        {d.name}
                      </option>
                    ))}
                    {!departments.some((d) => d.name === addFormData.department) && (
                      <option value={addFormData.department}>{addFormData.department}</option>
                    )}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-700">Designation *</label>
                    <button
                      type="button"
                      onClick={() => setIsDesigModalOpen(true)}
                      className="text-[11px] font-bold text-emerald-600 hover:text-emerald-800 flex items-center gap-0.5 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Designation
                    </button>
                  </div>
                  <select
                    value={addFormData.designation}
                    onChange={(e) => setAddFormData({ ...addFormData, designation: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary/25 bg-white"
                  >
                    {designations.map((d) => (
                      <option key={d._id} value={d.title}>
                        {d.title} ({d.level})
                      </option>
                    ))}
                    {!designations.some((d) => d.title === addFormData.designation) && (
                      <option value={addFormData.designation}>{addFormData.designation}</option>
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Work Shift *</label>
                  <select
                    value={addFormData.shift}
                    onChange={(e) => setAddFormData({ ...addFormData, shift: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium bg-white"
                  >
                    {shifts.map((s) => (
                      <option key={s._id} value={`${s.name} (${s.startTime} - ${s.endTime})`}>
                        {s.name} ({s.startTime} - {s.endTime})
                      </option>
                    ))}
                    {!shifts.some(
                      (s) => `${s.name} (${s.startTime} - ${s.endTime})` === addFormData.shift || s.name === addFormData.shift
                    ) && <option value={addFormData.shift}>{addFormData.shift}</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Work Location *</label>
                  <input
                    type="text"
                    required
                    value={addFormData.location}
                    onChange={(e) => setAddFormData({ ...addFormData, location: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Date of Joining *</label>
                  <input
                    type="date"
                    required
                    value={addFormData.joiningDate}
                    onChange={(e) => setAddFormData({ ...addFormData, joiningDate: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Job Type *</label>
                  <select
                    value={addFormData.employmentType}
                    onChange={(e) => setAddFormData({ ...addFormData, employmentType: e.target.value as any })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium"
                  >
                    <option value="FULL_TIME">Full time</option>
                    <option value="INTERN">Internship</option>
                    <option value="PART_TIME">Part time</option>
                    <option value="CONTRACT">Contract</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Basic + DA (₹ per year) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="1000"
                    value={addFormData.basicDa || ''}
                    onChange={(e) => setAddFormData({ ...addFormData, basicDa: Number(e.target.value), annualSalary: Number(e.target.value) + Number(addFormData.hra || 0) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/25"
                    placeholder="600000"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">HRA (₹ per year) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="1000"
                    value={addFormData.hra || ''}
                    onChange={(e) => setAddFormData({ ...addFormData, hra: Number(e.target.value), annualSalary: Number(addFormData.basicDa || 0) + Number(e.target.value) })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/25"
                    placeholder="300000"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Annual CTC (₹ INR)</label>
                  <input
                    type="text"
                    readOnly
                    tabIndex={-1}
                    value={'₹ ' + (Number(addFormData.basicDa || 0) + Number(addFormData.hra || 0)).toLocaleString('en-IN')}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono font-bold tabular-nums text-slate-800"
                  />
                  <p className="mt-1 text-[10px] text-slate-500">Basic + DA plus HRA, worked out automatically.</p>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => onClose()}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-primary-hover rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving...' : submitLabel}
                </button>
              </div>
            </form>
          </div>
        </div>

      {/* Modal: Quick Add Department */}
      {isDeptModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <Building className="w-4 h-4 text-emerald-600" />
                <h3 className="text-xs font-bold text-slate-900">Create New Department</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsDeptModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateDepartment} className="p-5 space-y-3">
              {deptFormError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-xs text-rose-700 rounded-lg">
                  {deptFormError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700">Department Name *</label>
                <input
                  type="text"
                  required
                  value={deptFormData.name}
                  onChange={(e) => setDeptFormData({ ...deptFormData, name: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary/25"
                  placeholder="e.g. Quality Assurance"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Department Code (Short ID)</label>
                <input
                  type="text"
                  value={deptFormData.code}
                  onChange={(e) => setDeptFormData({ ...deptFormData, code: e.target.value.toUpperCase() })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono uppercase focus:outline-none focus:ring-1 focus:ring-primary/25"
                  placeholder="e.g. QA (auto-generated if empty)"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsDeptModalOpen(false)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDeptSubmitting}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-slate-900 hover:bg-primary-hover rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isDeptSubmitting ? 'Creating...' : 'Create Department'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Quick Add Designation */}
      {isDesigModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-emerald-600" />
                <h3 className="text-xs font-bold text-slate-900">Create New Designation</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsDesigModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateQuickDesignation} className="p-5 space-y-3">
              {desigFormError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-lg">
                  {desigFormError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Designation Title *</label>
                <input
                  type="text"
                  required
                  value={desigFormData.title}
                  onChange={(e) => setDesigFormData({ ...desigFormData, title: e.target.value })}
                  placeholder="e.g. Lead AI Engineer"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary/25"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Role Code</label>
                  <input
                    type="text"
                    value={desigFormData.code}
                    onChange={(e) => setDesigFormData({ ...desigFormData, code: e.target.value })}
                    placeholder="LAIE"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono uppercase focus:outline-none focus:ring-1 focus:ring-primary/25"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Level / Band</label>
                  <select
                    value={desigFormData.level}
                    onChange={(e) => setDesigFormData({ ...desigFormData, level: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white font-mono"
                  >
                    <option value="L1">L1 - Entry</option>
                    <option value="L2">L2 - Associate</option>
                    <option value="L3">L3 - Senior</option>
                    <option value="L4">L4 - Lead</option>
                    <option value="L5">L5 - Director</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsDesigModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDesigSubmitting}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isDesigSubmitting ? 'Creating...' : 'Create Designation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
