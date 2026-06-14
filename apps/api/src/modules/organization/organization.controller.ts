import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import type { AuthenticatedPrincipal } from "../../shared/request-context";
import { getRequestMetadata } from "../../shared/request-context";
import { CurrentUser } from "../../shared/security/current-user.decorator";
import { RequirePermissions } from "../../shared/security/permissions.decorator";
import { CreateRoleDto } from "./dto/create-role.dto";
import { UpdateMembershipDto } from "./dto/update-membership.dto";
import { UpdateRoleDto } from "./dto/update-role.dto";
import { UpdateTenantDto } from "./dto/update-tenant.dto";
import { OrganizationService } from "./organization.service";

@ApiTags("organization")
@ApiBearerAuth()
@Controller()
export class OrganizationController {
  constructor(private readonly organization: OrganizationService) {}

  @Get("tenant")
  getTenant(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.organization.getTenant(principal);
  }

  @Patch("tenant")
  @RequirePermissions("tenant.manage")
  updateTenant(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: UpdateTenantDto,
    @Req() request: Request
  ) {
    return this.organization.updateTenant(
      principal,
      dto,
      getRequestMetadata(request)
    );
  }

  @Get("memberships")
  @RequirePermissions("user.manage")
  listMemberships(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.organization.listMemberships(principal);
  }

  @Patch("memberships/:id")
  @RequirePermissions("user.manage")
  updateMembership(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") membershipId: string,
    @Body() dto: UpdateMembershipDto,
    @Req() request: Request
  ) {
    return this.organization.updateMembership(
      principal,
      membershipId,
      dto,
      getRequestMetadata(request)
    );
  }

  @Get("roles")
  @RequirePermissions("role.manage")
  listRoles(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.organization.listRoles(principal);
  }

  @Post("roles")
  @RequirePermissions("role.manage")
  createRole(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateRoleDto,
    @Req() request: Request
  ) {
    return this.organization.createRole(
      principal,
      dto,
      getRequestMetadata(request)
    );
  }

  @Patch("roles/:id")
  @RequirePermissions("role.manage")
  updateRole(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") roleId: string,
    @Body() dto: UpdateRoleDto,
    @Req() request: Request
  ) {
    return this.organization.updateRole(
      principal,
      roleId,
      dto,
      getRequestMetadata(request)
    );
  }

  @Delete("roles/:id")
  @RequirePermissions("role.manage")
  deleteRole(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") roleId: string,
    @Req() request: Request
  ) {
    return this.organization.deleteRole(
      principal,
      roleId,
      getRequestMetadata(request)
    );
  }

  @Get("permissions")
  @RequirePermissions("role.manage")
  listPermissions() {
    return this.organization.listPermissions();
  }
}
