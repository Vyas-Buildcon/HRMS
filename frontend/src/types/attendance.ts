export type AttendanceStatus =
  | 'PRESENT'
  | 'LATE'
  | 'HALF_DAY'
  | 'ABSENT'
  | 'ON_LEAVE'
  | 'WORK_FROM_HOME';

export interface AttendanceRecord {
  _id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  date: string;
  shiftName: string;
  shiftExpectedHours: number;
  checkInTime?: string;
  checkOutTime?: string;
  totalMinutesWorked: number;
  breakMinutes: number;
  effectiveWorkingHours: number;
  overtimeMinutes: number;
  overtimeHours: number;
  isNightShift?: boolean;
  /** Extra salary days earned for this shift: 0, 0.5, 1 or 1.5 */
  extraDayCredit?: number;
  extraPayTier?: 'NONE' | 'HALF_DAY' | 'FULL_DAY' | 'ONE_AND_HALF_DAY';
  status: AttendanceStatus;
  /** Late beyond the month's allowed late marks: the day counts as a half day. */
  lateHalfDay?: boolean;
  /** Gate pass hours (a monthly allowance to leave early) were used on this day. */
  gatePass?: boolean;
  isRegularized?: boolean;
  regularizationReason?: string;
  regularizedBy?: string;
  location?: string;
  ipAddress?: string;
  notes?: string;
}

export interface AttendanceStats {
  totalRecords: number;
  todayPresent: number;
  todayCheckedInNow: number;
  todayLate: number;
  totalOvertimeHours: number;
  totalExtraDayCredit: number;
  totalWorkedHours: number;
}

export interface Shift {
  _id: string;
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  expectedHours: number;
  breakMinutes: number;
  gracePeriodMinutes: number;
  isNightShift: boolean;
  departments: string[];
  isActive: boolean;
  status?: 'ACTIVE' | 'ENDED';
  endedAt?: string;
  endedBy?: string;
  endReason?: string;
  assignedEmployeeIds?: string[];
  assignedEmployees?: string[];
  createdAt: string;
  /** FIXED, or ROTATIONAL: cycles through rotationShiftIds every rotateEveryDays days */
  type?: 'FIXED' | 'ROTATIONAL';
  rotationShiftIds?: string[];
  rotateEveryDays?: number;
  rotationStart?: string;
}