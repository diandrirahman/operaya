export type Tenant = {
  id: string;
  slug: string;
  name: string;
  legalName: string | null;
  timezone: string;
  locale: string;
};

export type Role = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isActive: boolean;
  _count: { memberships: number };
  permissions: { permission: { code: string } }[];
};

export type Membership = {
  id: string;
  status: "INVITED" | "ACTIVE" | "SUSPENDED";
  employeeNo: string | null;
  department: string | null;
  position: string | null;
  user: { id: string; email: string; fullName: string; isActive: boolean };
  roles: { role: Role }[];
};

export type Invitation = {
  id: string;
  email: string;
  fullName: string;
  employeeNo: string | null;
  department: string | null;
  position: string | null;
  expiresAt: string;
  createdAt: string;
  status: "PENDING" | "EXPIRED" | "REVOKED" | "ACCEPTED";
  revokeReason: string | null;
  roles: { id: string; name: string }[];
};

export type AuditLog = {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actor: { fullName: string; email: string } | null;
};

export type Permission = {
  id: string;
  code: string;
  description: string;
};

export type MfaSetup = {
  secret: string;
  qrCodeDataUrl: string;
};

export type SecurityStatus = {
  mfaEnabled: boolean;
  recoveryCodesRemaining: number;
  trustedDevices: number;
};

export type WorkspaceTab =
  | "overview"
  | "work"
  | "members"
  | "roles"
  | "audit"
  | "security";
