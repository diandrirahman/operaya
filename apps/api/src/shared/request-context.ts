import type { Request } from "express";

export type AuthenticatedPrincipal = {
  userId: string;
  tenantId: string;
  membershipId: string;
  sessionId: string;
  email: string;
  permissions: string[];
  mfaVerified: boolean;
};

export type AuthenticatedRequest = Request & {
  user: AuthenticatedPrincipal;
};

export type RequestMetadata = {
  ipAddress?: string;
  userAgent?: string;
};

export function getRequestMetadata(request: Request): RequestMetadata {
  return {
    ipAddress: request.ip,
    userAgent: request.get("user-agent")
  };
}
