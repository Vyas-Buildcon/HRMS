export type Role =
  | 'SUPER_ADMIN'
  | 'ADMIN_1'
  | 'ADMIN_2'
  | 'FINANCE'
  | 'HR'
  | 'ACCOUNTS'
  | 'AUDITORS'
  | 'ADMIN'
  | 'MANAGER'
  | 'EMPLOYEE';

export interface EmployeeProfile {
  _id: string;
  userId: string;
  organizationId: string;
  employeeCode: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  gender: string;
  dob: string;
  bloodGroup: string;
  personalEmail?: string;
  workEmail?: string;
  phone: string;
  department: string;
  subdepartment?: string;
  designation: string;
  reportingManagerId?: string;
  joiningDate: string;
  employmentType: 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';
  status: 'ACTIVE' | 'PROBATION' | 'NOTICE' | 'TERMINATED' | 'ON_LEAVE';
  shift: string;
  location: string;
}

export interface User {
  mustChangePassword?: boolean;
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  organizationId: string;
  employeeId?: string;
  onboardingCompleted: boolean;
  onboardingStep: number;
  orgSetupCompleted: boolean;
  orgSetupStep: number;
  orgLogoUrl?: string;
  permissions: string[];
  /** Chosen as director in System Settings > Workflows: approves leave and recruitment budgets. */
  isDirector?: boolean;
  /** Super Admin, or an Admin with the same control over security, integrations, roles and backup. */
  fullAccess?: boolean;
  employee?: EmployeeProfile;
}

export interface AuthResponse {
  accessToken: string;
  tokenType: string;
  user: User;
}

export interface Organization {
  _id: string;
  name: string;
  code: string;
  domain: string;
  address: {
    street: string;
    city: string;
    state: string;
    country: string;
    zipCode: string;
  };
  contactEmail: string;
  phone: string;
  taxIdentificationNumber: string;
}
