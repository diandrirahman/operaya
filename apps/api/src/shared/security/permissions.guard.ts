import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { AuthenticatedRequest } from "../request-context";
import {
  ANY_PERMISSIONS_KEY,
  PERMISSIONS_KEY
} from "./permissions.decorator";

export const MFA_REQUIRED_PERMISSIONS = new Set([
  "tenant.manage",
  "user.manage",
  "role.manage",
  "work.manage",
  "work.execute",
  "work.approve",
  "workflow.manage",
  "audit.read"
]);

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()]
    );
    const anyRequired = this.reflector.getAllAndOverride<string[]>(
      ANY_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()]
    );
    if (!required?.length && !anyRequired?.length) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const granted = new Set(request.user.permissions);
    if (
      required?.length &&
      !required.every((permission) => granted.has(permission))
    ) {
      throw new ForbiddenException("Insufficient permissions");
    }
    if (
      anyRequired?.length &&
      !anyRequired.some((permission) => granted.has(permission))
    ) {
      throw new ForbiddenException("Insufficient permissions");
    }
    const evaluatedPermissions = [...(required ?? []), ...(anyRequired ?? [])];
    if (
      evaluatedPermissions.some(
        (permission) =>
          granted.has(permission) && MFA_REQUIRED_PERMISSIONS.has(permission)
      ) &&
      !request.user.mfaVerified
    ) {
      throw new ForbiddenException("MFA verification is required");
    }

    return true;
  }
}
