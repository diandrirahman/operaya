import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import type { AuthenticatedPrincipal } from "../../shared/request-context";
import { getRequestMetadata } from "../../shared/request-context";
import { CurrentUser } from "../../shared/security/current-user.decorator";
import { RequirePermissions } from "../../shared/security/permissions.decorator";
import { Public } from "../../shared/security/public.decorator";
import { AcceptInvitationDto } from "./dto/accept-invitation.dto";
import { CreateInvitationDto } from "./dto/create-invitation.dto";
import { InspectInvitationDto } from "./dto/inspect-invitation.dto";
import { InvitationsService } from "./invitations.service";

@ApiTags("invitations")
@Controller("invitations")
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get()
  @ApiBearerAuth()
  @RequirePermissions("user.manage")
  list(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.invitations.list(principal);
  }

  @Post()
  @ApiBearerAuth()
  @RequirePermissions("user.manage")
  create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateInvitationDto,
    @Req() request: Request
  ) {
    return this.invitations.create(
      principal,
      dto,
      getRequestMetadata(request)
    );
  }

  @Post(":id/resend")
  @ApiBearerAuth()
  @RequirePermissions("user.manage")
  resend(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") invitationId: string,
    @Req() request: Request
  ) {
    return this.invitations.resend(
      principal,
      invitationId,
      getRequestMetadata(request)
    );
  }

  @Delete(":id")
  @ApiBearerAuth()
  @RequirePermissions("user.manage")
  revoke(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") invitationId: string,
    @Req() request: Request
  ) {
    return this.invitations.revoke(
      principal,
      invitationId,
      getRequestMetadata(request)
    );
  }

  @Public()
  @Get("inspect")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  inspect(@Query() dto: InspectInvitationDto, @Req() request: Request) {
    return this.invitations.inspect(dto.token, getRequestMetadata(request));
  }

  @Public()
  @Post("accept")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  accept(@Body() dto: AcceptInvitationDto, @Req() request: Request) {
    return this.invitations.accept(dto, getRequestMetadata(request));
  }
}
