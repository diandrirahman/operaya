import { Controller, Get, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../shared/security/current-user.decorator";
import { RequirePermissions } from "../../shared/security/permissions.decorator";
import type { AuthenticatedPrincipal } from "../../shared/request-context";
import { AuditService } from "./audit.service";

@ApiTags("audit")
@ApiBearerAuth()
@Controller("audit-logs")
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermissions("audit.read")
  list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query("limit") limit?: string
  ) {
    return this.auditService.list(principal, limit ? Number(limit) : 50);
  }
}
