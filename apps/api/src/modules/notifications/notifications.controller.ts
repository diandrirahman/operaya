import { Controller, Get, Param, Patch, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import type { AuthenticatedPrincipal } from "../../shared/request-context";
import { getRequestMetadata } from "../../shared/request-context";
import { CurrentUser } from "../../shared/security/current-user.decorator";
import { NotificationsService } from "./notifications.service";

@ApiTags("notifications")
@ApiBearerAuth()
@Controller("notifications")
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.notifications.list(principal);
  }

  @Patch(":id/read")
  read(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Req() request: Request
  ) {
    return this.notifications.read(principal, id, getRequestMetadata(request));
  }
}
