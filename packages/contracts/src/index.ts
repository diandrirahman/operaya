export type HealthResponse = {
  status: "ok" | "error";
  service: string;
  timestamp: string;
};

export type TenantContext = {
  tenantId: string;
  membershipId: string;
  permissions: string[];
};

export type AuthResponse = {
  accessToken: string;
  expiresIn: number;
  user: {
    id: string;
    email: string;
    fullName: string;
  };
  tenant: {
    id: string;
    slug: string;
    name: string;
  };
  membershipId: string;
  permissions: string[];
  mfaVerified: boolean;
};

export type LoginResponse =
  | AuthResponse
  | { mfaRequired: true; challengeToken: string };
