import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { MembershipStatus, Prisma } from "@prisma/client";
import type {
  AuthenticatedPrincipal,
  RequestMetadata
} from "../../shared/request-context";
import { PrismaService } from "../../shared/prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { CreateRoleDto } from "./dto/create-role.dto";
import { UpdateMembershipDto } from "./dto/update-membership.dto";
import { UpdateRoleDto } from "./dto/update-role.dto";
import { UpdateTenantDto } from "./dto/update-tenant.dto";

@Injectable()
export class OrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService
  ) {}

  getTenant(principal: AuthenticatedPrincipal) {
    return this.prisma.tenant.findUniqueOrThrow({
      where: { id: principal.tenantId }
    });
  }

  async updateTenant(
    principal: AuthenticatedPrincipal,
    dto: UpdateTenantDto,
    metadata: RequestMetadata
  ) {
    const before = await this.getTenant(principal);
    return this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.update({
        where: { id: principal.tenantId },
        data: dto
      });
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "tenant.updated",
          entityType: "Tenant",
          entityId: tenant.id,
          before: this.tenantSnapshot(before),
          after: this.tenantSnapshot(tenant),
          ...metadata
        },
        tx
      );
      return tenant;
    });
  }

  listMemberships(principal: AuthenticatedPrincipal) {
    return this.prisma.membership.findMany({
      where: { tenantId: principal.tenantId },
      include: {
        user: { select: { id: true, email: true, fullName: true, isActive: true } },
        roles: { include: { role: true } }
      },
      orderBy: { createdAt: "asc" }
    });
  }

  async updateMembership(
    principal: AuthenticatedPrincipal,
    membershipId: string,
    dto: UpdateMembershipDto,
    metadata: RequestMetadata
  ) {
    const before = await this.prisma.membership.findFirst({
      where: { id: membershipId, tenantId: principal.tenantId },
      include: { roles: { include: { role: true } } }
    });
    if (!before) throw new NotFoundException("Membership not found");
    const roleIds = dto.roleIds ? [...new Set(dto.roleIds)] : undefined;
    if (roleIds) {
      if (membershipId === principal.membershipId) {
        throw new BadRequestException("You cannot change your own roles");
      }
      const roles = await this.assertTenantRoles(principal.tenantId, roleIds);
      await this.assertCanAssignRoles(principal, roles);
    }
    if (
      membershipId === principal.membershipId &&
      dto.status &&
      dto.status !== MembershipStatus.ACTIVE
    ) {
      throw new BadRequestException("You cannot suspend your own membership");
    }

    let updated;
    try {
      updated = await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.membership.findFirst({
            where: { id: membershipId, tenantId: principal.tenantId },
            include: { roles: { include: { role: true } } }
          });
          if (!current) throw new NotFoundException("Membership not found");
          await this.assertOwnerContinuity(
            current,
            roleIds,
            dto.status,
            tx
          );
          if (roleIds) {
            await tx.membershipRole.deleteMany({ where: { membershipId } });
            await tx.membershipRole.createMany({
              data: roleIds.map((roleId) => ({ membershipId, roleId }))
            });
          }
          const membership = await tx.membership.update({
            where: { id: membershipId },
            data: {
              status: dto.status,
              employeeNo: dto.employeeNo,
              department: dto.department,
              position: dto.position
            },
            include: { user: true, roles: { include: { role: true } } }
          });
          if (
            roleIds ||
            (dto.status && dto.status !== MembershipStatus.ACTIVE)
          ) {
            await tx.session.updateMany({
              where: { membershipId, revokedAt: null },
              data: { revokedAt: new Date() }
            });
          }
          await this.audit.record(
            {
              tenantId: principal.tenantId,
              actorId: principal.userId,
              action: "membership.updated",
              entityType: "Membership",
              entityId: membershipId,
              before: {
                status: current.status,
                roleIds: current.roles.map((role) => role.roleId)
              },
              after: {
                status: membership.status,
                roleIds: membership.roles.map((role) => role.roleId)
              },
              ...metadata
            },
            tx
          );
          return membership;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      ) {
        throw new ConflictException(
          "Membership changed concurrently; retry the operation"
        );
      }
      throw error;
    }
    return {
      ...updated,
      user: {
        id: updated.user.id,
        email: updated.user.email,
        fullName: updated.user.fullName,
        isActive: updated.user.isActive,
        createdAt: updated.user.createdAt,
        updatedAt: updated.user.updatedAt
      }
    };
  }

  listRoles(principal: AuthenticatedPrincipal) {
    return this.prisma.role.findMany({
      where: { tenantId: principal.tenantId },
      include: {
        permissions: { include: { permission: true } },
        _count: { select: { memberships: true } }
      },
      orderBy: { name: "asc" }
    });
  }

  listPermissions() {
    return this.prisma.permission.findMany({ orderBy: { code: "asc" } });
  }

  async createRole(
    principal: AuthenticatedPrincipal,
    dto: CreateRoleDto,
    metadata: RequestMetadata
  ) {
    const deniedPermissions = dto.permissionCodes.filter(
      (permission) => !principal.permissions.includes(permission)
    );
    if (deniedPermissions.length) {
      throw new ForbiddenException(
        "A role cannot grant permissions you do not currently hold"
      );
    }
    const permissions = await this.prisma.permission.findMany({
      where: { code: { in: dto.permissionCodes } }
    });
    if (permissions.length !== new Set(dto.permissionCodes).size) {
      throw new BadRequestException("One or more permission codes are invalid");
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const role = await tx.role.create({
          data: {
            tenantId: principal.tenantId,
            code: dto.code,
            name: dto.name,
            description: dto.description,
            permissions: {
              create: permissions.map((permission) => ({
                permissionId: permission.id
              }))
            }
          },
          include: { permissions: { include: { permission: true } } }
        });
        await this.audit.record(
          {
            tenantId: principal.tenantId,
            actorId: principal.userId,
            action: "role.created",
            entityType: "Role",
            entityId: role.id,
            after: { code: role.code, permissionCodes: dto.permissionCodes },
            ...metadata
          },
          tx
        );
        return role;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("Role code already exists");
      }
      throw error;
    }
  }

  async updateRole(
    principal: AuthenticatedPrincipal,
    roleId: string,
    dto: UpdateRoleDto,
    metadata: RequestMetadata
  ) {
    const current = await this.getMutableRole(principal.tenantId, roleId);
    const permissionCodes = dto.permissionCodes
      ? [...new Set(dto.permissionCodes)]
      : undefined;
    const permissions = permissionCodes
      ? await this.validateGrantedPermissions(principal, permissionCodes)
      : undefined;

    const role = await this.prisma.$transaction(async (tx) => {
      if (permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId } });
        await tx.rolePermission.createMany({
          data: permissions.map((permission) => ({
            roleId,
            permissionId: permission.id
          }))
        });
      }
      const updated = await tx.role.update({
        where: { id: roleId },
        data: {
          name: dto.name,
          description: dto.description,
          isActive: dto.isActive
        },
        include: {
          permissions: { include: { permission: true } },
          _count: { select: { memberships: true } }
        }
      });
      if (permissions || dto.isActive === false) {
        await tx.session.updateMany({
          where: {
            revokedAt: null,
            membership: { roles: { some: { roleId } } }
          },
          data: { revokedAt: new Date() }
        });
      }
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "role.updated",
          entityType: "Role",
          entityId: roleId,
          before: {
            name: current.name,
            description: current.description,
            isActive: current.isActive,
            permissionCodes: current.permissions.map(
              ({ permission }) => permission.code
            )
          },
          after: {
            name: updated.name,
            description: updated.description,
            isActive: updated.isActive,
            permissionCodes: updated.permissions.map(
              ({ permission }) => permission.code
            )
          },
          ...metadata
        },
        tx
      );
      return updated;
    });
    return role;
  }

  async deleteRole(
    principal: AuthenticatedPrincipal,
    roleId: string,
    metadata: RequestMetadata
  ) {
    const current = await this.getMutableRole(principal.tenantId, roleId);
    const membershipCount = await this.prisma.membershipRole.count({
      where: { roleId }
    });
    if (membershipCount) {
      throw new ConflictException(
        "Role is still assigned to one or more members"
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.role.delete({ where: { id: roleId } });
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "role.deleted",
          entityType: "Role",
          entityId: roleId,
          before: {
            code: current.code,
            name: current.name,
            permissionCodes: current.permissions.map(
              ({ permission }) => permission.code
            )
          },
          ...metadata
        },
        tx
      );
    });
    return { deleted: true };
  }

  async validateAssignableRoles(
    principal: AuthenticatedPrincipal,
    requestedRoleIds: string[]
  ) {
    const roleIds = [...new Set(requestedRoleIds)];
    const roles = await this.assertTenantRoles(principal.tenantId, roleIds);
    if (roles.length) await this.assertCanAssignRoles(principal, roles);
    return { roleIds, roles };
  }

  private async assertTenantRoles(tenantId: string, roleIds: string[]) {
    const roles = await this.prisma.role.findMany({
      where: { tenantId, id: { in: roleIds }, isActive: true },
      include: {
        permissions: { include: { permission: true } }
      }
    });
    if (roles.length !== roleIds.length) {
      throw new BadRequestException("One or more roles are invalid");
    }
    return roles;
  }

  private async getMutableRole(tenantId: string, roleId: string) {
    const role = await this.prisma.role.findFirst({
      where: { id: roleId, tenantId },
      include: { permissions: { include: { permission: true } } }
    });
    if (!role) throw new NotFoundException("Role not found");
    if (role.isSystem) {
      throw new BadRequestException("System roles cannot be changed");
    }
    return role;
  }

  private async validateGrantedPermissions(
    principal: AuthenticatedPrincipal,
    permissionCodes: string[]
  ) {
    const deniedPermissions = permissionCodes.filter(
      (permission) => !principal.permissions.includes(permission)
    );
    if (deniedPermissions.length) {
      throw new ForbiddenException(
        "A role cannot grant permissions you do not currently hold"
      );
    }
    const permissions = await this.prisma.permission.findMany({
      where: { code: { in: permissionCodes } }
    });
    if (permissions.length !== permissionCodes.length) {
      throw new BadRequestException("One or more permission codes are invalid");
    }
    return permissions;
  }

  private async assertCanAssignRoles(
    principal: AuthenticatedPrincipal,
    roles: Array<{
      isSystem: boolean;
      permissions: Array<{ permission: { code: string } }>;
    }>
  ) {
    if (!principal.permissions.includes("role.manage")) {
      throw new ForbiddenException("Role management permission is required");
    }
    if (!roles.length) return;
    const requestedPermissions = new Set(
      roles.flatMap((role) =>
        role.permissions.map((permission) => permission.permission.code)
      )
    );
    if (
      [...requestedPermissions].some(
        (permission) => !principal.permissions.includes(permission)
      )
    ) {
      throw new ForbiddenException(
        "You cannot assign a role with permissions you do not hold"
      );
    }
    if (!roles.some((role) => role.isSystem)) return;
    if (!principal.permissions.includes("tenant.manage")) {
      throw new ForbiddenException("Only an owner can assign a system role");
    }
    const ownsSystemRole = await this.prisma.membershipRole.count({
      where: {
        membershipId: principal.membershipId,
        role: { tenantId: principal.tenantId, isSystem: true }
      }
    });
    if (!ownsSystemRole) {
      throw new ForbiddenException("Only an owner can assign a system role");
    }
  }

  private async assertOwnerContinuity(
    membership: {
      tenantId: string;
      status: MembershipStatus;
      roles: Array<{ roleId: string; role: { code: string; isSystem: boolean } }>;
    },
    nextRoleIds?: string[],
    nextStatus?: MembershipStatus,
    database?: Prisma.TransactionClient
  ) {
    const ownerRole = membership.roles.find(
      ({ role }) => role.isSystem && role.code === "owner"
    );
    if (!ownerRole || membership.status !== MembershipStatus.ACTIVE) return;
    const removesOwner =
      (nextRoleIds && !nextRoleIds.includes(ownerRole.roleId)) ||
      (nextStatus && nextStatus !== MembershipStatus.ACTIVE);
    if (!removesOwner) return;
    if (!database) {
      throw new Error("Owner continuity must be checked in a transaction");
    }
    const ownerCount = await database.membership.count({
      where: {
        tenantId: membership.tenantId,
        status: MembershipStatus.ACTIVE,
        roles: {
          some: {
            role: { code: "owner", isSystem: true }
          }
        }
      }
    });
    if (ownerCount <= 1) {
      throw new BadRequestException(
        "The tenant must retain at least one active owner"
      );
    }
  }

  private tenantSnapshot(tenant: {
    name: string;
    legalName: string | null;
    timezone: string;
    locale: string;
  }): Prisma.InputJsonValue {
    return {
      name: tenant.name,
      legalName: tenant.legalName,
      timezone: tenant.timezone,
      locale: tenant.locale
    };
  }
}
