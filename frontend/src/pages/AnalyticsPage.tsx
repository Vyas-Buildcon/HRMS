import React, { useEffect, useMemo, useState } from 'react';
import { Users, Clock, PieChart, UserPlus, UserMinus, Loader2 } from 'lucide-react';
import { employeeService } from '../services/employeeService';
import { modulesService } from '../services/modulesService';
import { Employee } from '../types/employee';
import { LeaveRequest } from '../types/modules';

const BAR_COLORS = ['bg-indigo-600', 'bg-purple-600', 'bg-blue-600', 'bg-emerald-600', 'bg-amber-600', 'bg-rose-600', 'bg-cyan-600', 'bg-slate-600'];
const EXITED = ['TERMINATED', 'EXITED', 'INACTIVE'];

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);
const titleCase = (s: string) =>
  s
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

const countBy = <T,>(items: T[], key: (item: T) => string) => {
  const map = new Map<string, number>();
  items.forEach((i) => {
    const k = key(i);
    map.set(k, (map.get(k) || 0) + 1);
  });
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
};

const EmptyNote: React.FC<{ text: string }> = ({ text }) => (
  <p className="text-xs text-slate-400 italic py-4 text-center">{text}</p>
);

export const AnalyticsPage: React.FC = () => {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([employeeService.getEmployees(), modulesService.getLeaveRequests({ status: 'APPROVED' })]).then(
      ([empRes, leaveRes]) => {
        if (cancelled) return;
        if (empRes.status === 'fulfilled') setEmployees(empRes.value.employees || []);
        else setError('Could not load employee data.');
        if (leaveRes.status === 'fulfilled') setLeaves(leaveRes.value.requests || []);
        setLoading(false);
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const stats = useMemo(() => {
    const year = new Date().getFullYear();
    const now = Date.now();
    const current = employees.filter((e) => !EXITED.includes(e.status as string));
    const exited = employees.filter((e) => EXITED.includes(e.status as string));
    const probation = current.filter((e) => e.status === 'PROBATION').length;
    const onNotice = current.filter((e) => e.status === 'NOTICE').length;

    const tenures = current
      .map((e) => (e.joiningDate ? (now - new Date(e.joiningDate).getTime()) / (365.25 * 24 * 3600 * 1000) : NaN))
      .filter((t) => !Number.isNaN(t) && t >= 0);
    const avgTenure = tenures.length ? tenures.reduce((a, b) => a + b, 0) / tenures.length : null;

    const joinersYtd = employees.filter((e) => e.joiningDate && new Date(e.joiningDate).getFullYear() === year).length;

    const totalCtc = current.reduce((sum, e) => sum + (e.annualSalary || 0), 0);
    const departments = countBy(current, (e) => e.department || 'Unassigned').map(([dept, count]) => {
      const ctc = current.filter((e) => (e.department || 'Unassigned') === dept).reduce((s, e) => s + (e.annualSalary || 0), 0);
      return { dept, count, share: pct(count, current.length), ctcShare: totalCtc ? pct(ctc, totalCtc) : null };
    });

    const yearLeaves = leaves.filter((l) => new Date(l.startDate).getFullYear() === year);
    const leaveDaysByType = new Map<string, number>();
    yearLeaves.forEach((l) => leaveDaysByType.set(l.leaveType, (leaveDaysByType.get(l.leaveType) || 0) + (l.daysCount || 0)));
    const totalLeaveDays = [...leaveDaysByType.values()].reduce((a, b) => a + b, 0);
    const leaveTypes = [...leaveDaysByType.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([type, days]) => ({ type, days, share: pct(days, totalLeaveDays) }));

    return {
      year,
      current,
      exited: exited.length,
      probation,
      onNotice,
      avgTenure,
      joinersYtd,
      departments,
      leaveTypes,
      totalLeaveDays,
      statuses: countBy(current, (e) => (e.status as string) || 'UNKNOWN'),
      jobTypes: countBy(current, (e) => (e.employmentType as string) || 'UNSPECIFIED'),
      genders: countBy(current, (e) => (e.gender ? e.gender.toUpperCase() : 'UNDISCLOSED')),
    };
  }, [employees, leaves]);

  const headcount = stats.current.length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-primary text-white p-6 rounded-2xl border border-accent/30 shadow-xs">
        <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2.5">
          <PieChart className="w-6 h-6 text-accent" />
          <span>Executive Workforce Analytics & Insights</span>
        </h1>
        <p className="text-xs text-slate-200 mt-1">Headcount, tenure, department, leave and diversity metrics from live employee records.</p>
      </div>

      {loading ? (
        <div className="bg-white p-10 rounded-2xl border border-slate-200 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading workforce data…
        </div>
      ) : error ? (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 p-4 rounded-2xl text-sm">{error}</div>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-2">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-bold uppercase tracking-wider">Active Headcount</span>
                <Users className="w-4 h-4 text-indigo-600" />
              </div>
              <span className="text-3xl font-black text-slate-900 font-mono block">{headcount}</span>
              <p className="text-[11px] text-slate-500">
                {headcount - stats.probation} Confirmed · {stats.probation} Probation
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-2">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-bold uppercase tracking-wider">Separations</span>
                <UserMinus className="w-4 h-4 text-rose-600" />
              </div>
              <span className="text-3xl font-black text-slate-900 font-mono block">{stats.exited}</span>
              <p className="text-[11px] text-slate-500">
                Exited employees · {stats.onNotice} currently on notice
              </p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-2">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-bold uppercase tracking-wider">Avg Employee Tenure</span>
                <Clock className="w-4 h-4 text-purple-600" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-black text-slate-900 font-mono">{stats.avgTenure === null ? '—' : stats.avgTenure.toFixed(1)}</span>
                <span className="text-xs font-semibold text-slate-500">Years</span>
              </div>
              <p className="text-[11px] text-slate-500">Based on joining dates of current staff</p>
            </div>

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-2">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-bold uppercase tracking-wider">New Joiners</span>
                <UserPlus className="w-4 h-4 text-emerald-600" />
              </div>
              <span className="text-3xl font-black text-slate-900 font-mono block">{stats.joinersYtd}</span>
              <p className="text-[11px] text-slate-500">Joined in {stats.year}</p>
            </div>
          </div>

          {/* Department & Leave */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Department Headcount & CTC Share</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Distribution across departments</p>
                </div>
                <span className="text-xs font-mono text-slate-400 font-bold">{headcount} Personnel</span>
              </div>
              {stats.departments.length === 0 ? (
                <EmptyNote text="No employee records yet." />
              ) : (
                <div className="space-y-4 pt-2">
                  {stats.departments.map((d, i) => (
                    <div key={d.dept} className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="font-bold text-slate-800">{d.dept}</span>
                        <div className="flex items-center gap-3 font-mono text-slate-600">
                          <span>
                            {d.count} staff ({d.share}%)
                          </span>
                          {d.ctcShare !== null && (
                            <span className="text-[10px] bg-slate-100 px-1.5 py-0.5 rounded text-slate-500">CTC Share: {d.ctcShare}%</span>
                          )}
                        </div>
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full rounded-full ${BAR_COLORS[i % BAR_COLORS.length]} transition-all duration-500`} style={{ width: `${d.share}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">Leave Consumption by Type</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Approved leave days taken this year</p>
                </div>
                <span className="text-xs font-mono text-slate-400 font-bold">{stats.totalLeaveDays} days</span>
              </div>
              {stats.leaveTypes.length === 0 ? (
                <EmptyNote text={`No approved leave in ${stats.year} yet.`} />
              ) : (
                <div className="space-y-4 pt-2">
                  {stats.leaveTypes.map((l, i) => (
                    <div key={l.type} className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="font-bold text-slate-800">{titleCase(l.type)}</span>
                        <span className="font-mono text-slate-600">
                          {l.days} days ({l.share}%)
                        </span>
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full rounded-full ${BAR_COLORS[(i + 2) % BAR_COLORS.length]} transition-all duration-500`} style={{ width: `${l.share}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Status, Job Type, Gender */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              { title: 'Employment Status', rows: stats.statuses },
              { title: 'Job Type Distribution', rows: stats.jobTypes },
              { title: 'Gender Ratio', rows: stats.genders },
            ].map((card) => (
              <div key={card.title} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">{card.title}</h3>
                {card.rows.length === 0 ? (
                  <EmptyNote text="No data." />
                ) : (
                  <div className="space-y-3 pt-1">
                    {card.rows.map(([label, count]) => (
                      <div key={label} className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                        <span className="text-xs font-bold text-slate-800">{titleCase(label)}</span>
                        <span className="text-sm font-mono font-bold text-slate-900">
                          {count} ({pct(count, headcount)}%)
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
