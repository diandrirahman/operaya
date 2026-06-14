import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException
} from "@nestjs/common";
import { MembershipStatus, Prisma } from "@prisma/client";
import { argon2id, hash } from "argon2";
import { createHash, randomBytes } from "crypto";
import type {
  AuthenticatedPrincipal,
  RequestMetadata
} from "../../shared/request-context";
import { OutboxService } from "../../shared/outbox/outbox.service";
import { OUTBOX_EVENT } from "../../shared/outbox/outbox.types";
import { PrismaService } from "../../shared/prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { OrganizationService } from "../organization/organization.service";
import { AcceptInvitationDto } from "./dto/accept-invitation.dto";
import { CreateInvitationDto } from "./dto/create-invitation.dto";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const INVALID_INVITATION = "Invitation is invalid or no longer available";

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly organization: OrganizationService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService
  ) {}

  async list(principal: AuthenticatedPrincipal) {
    const invitations = await this.prisma.invitation.findMany({
      where: { tenantId: principal.tenantId },
      include: {
        roles: { include: { role: true } }
      },
      orderBy: { createdAt: "desc" },
      take: 100
    });
    return invitations.map((invitation) => this.toAdminView(invitation));
  }

  async create(
    principal: AuthenticatedPrincipal,
    dto: CreateInvitationDto,
    metadata: RequestMetadata
  ) {
    const email = this.normalizeEmail(dto.email);
    const { roleIds } = await this.organization.validateAssignableRoles(
      principal,
      dto.roleIds
    );
    const token = this.createToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);

    let invitation;
    try {
      invitation = await this.prisma.$transaction(
        async (tx) => {
          await this.assertNoMembership(tx, principal.tenantId, email);
          await this.closeExpiredInvitation(tx, principal.tenantId, email);
          const active = await tx.invitation.findFirst({
            where: {
              tenantId: principal.tenantId,
              email,
              active: true
            }
          });
          if (active) {
            throw new ConflictException(
              "An active invitation already exists for this email"
            );
          }
          const created = await tx.invitation.create({
            data: {
              tenantId: principal.tenantId,
              invitedById: principal.userId,
              email,
              fullName: dto.fullName.trim(),
              employeeNo: dto.employeeNo,
              department: dto.department,
              position: dto.position,
              tokenHash: this.hashToken(token),
              expiresAt,
              roles: {
                create: roleIds.map((roleId) => ({ roleId }))
              }
            },
            include: {
              tenant: true,
              roles: { include: { role: true } }
            }
          });
          await this.audit.record(
            {
              tenantId: principal.tenantId,
              actorId: principal.userId,
              action: "invitation.created",
              entityType: "Invitation",
              entityId: created.id,
              after: { email, expiresAt: expiresAt.toISOString(), roleIds },
              ...metadata
            },
            tx
          );
          await this.enqueueDelivery(created, token, tx);
          return created;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );
    } catch (error) {
      this.rethrowConflict(error);
    }

    return this.toAdminView(invitation);
  }

  async resend(
    principal: AuthenticatedPrincipal,
    invitationId: string,
    metadata: RequestMetadata
  ) {
    const source = await this.prisma.invitation.findFirst({
      where: { id: invitationId, tenantId: principal.tenantId },
      include: { roles: { include: { role: true } } }
    });
    if (!source) throw new NotFoundException("Invitation not found");
    if (source.acceptedAt) {
      throw new ConflictException("Accepted invitations cannot be resent");
    }
    await this.assertNoMembership(this.prisma, source.tenantId, source.email);
    const { roleIds } = await this.organization.validateAssignableRoles(
      principal,
      source.roles.map(({ roleId }) => roleId)
    );
    const token = this.createToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);

    let invitation;
    try {
      invitation = await this.prisma.$transaction(
        async (tx) => {
          await this.assertNoMembership(tx, source.tenantId, source.email);
          const revokedAt = new Date();
          const activeInvitation = await tx.invitation.findFirst({
            where: {
              tenantId: source.tenantId,
              email: source.email,
              active: true,
              acceptedAt: null
            }
          });
          await tx.invitation.updateMany({
            where: {
              tenantId: source.tenantId,
              email: source.email,
              active: true,
              acceptedAt: null
            },
            data: {
              active: null,
              revokedAt,
              revokeReason: "RESENT"
            }
          });
          await this.audit.record(
            {
              tenantId: source.tenantId,
              actorId: principal.userId,
              action: "invitation.revoked",
              entityType: "Invitation",
              entityId: activeInvitation?.id ?? source.id,
              after: { reason: "RESENT" },
              ...metadata
            },
            tx
          );
          const created = await tx.invitation.create({
            data: {
              tenantId: source.tenantId,
              invitedById: principal.userId,
              email: source.email,
              fullName: source.fullName,
              employeeNo: source.employeeNo,
              department: source.department,
              position: source.position,
              tokenHash: this.hashToken(token),
              expiresAt,
              roles: {
                create: roleIds.map((roleId) => ({ roleId }))
              }
            },
            include: {
              tenant: true,
              roles: { include: { role: true } }
            }
          });
          await this.audit.record(
            {
              tenantId: source.tenantId,
              actorId: principal.userId,
              action: "invitation.resent",
              entityType: "Invitation",
              entityId: created.id,
              after: {
                replacedInvitationId: source.id,
                expiresAt: expiresAt.toISOString()
              },
              ...metadata
            },
            tx
          );
          await this.enqueueDelivery(created, token, tx);
          return created;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );
    } catch (error) {
      this.rethrowConflict(error);
    }

    return this.toAdminView(invitation);
  }

  async revoke(
    principal: AuthenticatedPrincipal,
    invitationId: string,
    metadata: RequestMetadata
  ) {
    const invitation = await this.prisma.invitation.findFirst({
      where: { id: invitationId, tenantId: principal.tenantId }
    });
    if (!invitation) throw new NotFoundException("Invitation not found");
    if (invitation.acceptedAt) {
      throw new ConflictException("Accepted invitations cannot be revoked");
    }
    if (!invitation.active) return { revoked: true };

    await this.prisma.$transaction(async (tx) => {
      const revokedAt = new Date();
      const claimed = await tx.invitation.updateMany({
        where: {
          id: invitation.id,
          tenantId: principal.tenantId,
          active: true,
          acceptedAt: null
        },
        data: {
          active: null,
          revokedAt,
          revokeReason: "ADMIN_REVOKED"
        }
      });
      if (claimed.count !== 1) return;
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "invitation.revoked",
          entityType: "Invitation",
          entityId: invitation.id,
          after: { reason: "ADMIN_REVOKED" },
          ...metadata
        },
        tx
      );
    });
    return { revoked: true };
  }

  async inspect(token: string, metadata: RequestMetadata) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: this.hashToken(token) },
      include: {
        tenant: { select: { id: true, slug: true, name: true } },
        roles: { include: { role: true } }
      }
    });
    await this.expireIfNeeded(invitation, metadata);
    if (!this.isUsable(invitation)) return { valid: false };

    await this.audit.record({
      tenantId: invitation.tenantId,
      action: "invitation.inspected",
      entityType: "Invitation",
      entityId: invitation.id,
      ...metadata
    });
    return {
      valid: true,
      tenant: {
        slug: invitation.tenant.slug,
        name: invitation.tenant.name
      },
      fullName: invitation.fullName,
      maskedEmail: this.maskEmail(invitation.email),
      roles: invitation.roles.map(({ role }) => role.name),
      expiresAt: invitation.expiresAt
    };
  }

  async accept(dto: AcceptInvitationDto, metadata: RequestMetadata) {
    const email = this.normalizeEmail(dto.email);
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: this.hashToken(dto.token) },
      include: {
        tenant: true,
        roles: { include: { role: true } }
      }
    });
    await this.expireIfNeeded(invitation, metadata);
    if (
      !this.isUsable(invitation) ||
      invitation.email !== email ||
      invitation.tenant.slug !== dto.tenantSlug.toLowerCase() ||
      invitation.roles.some(({ role }) => !role.isActive)
    ) {
      throw new UnauthorizedException(INVALID_INVITATION);
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email }
    });
    if (existingUser && !existingUser.isActive) {
      throw new UnauthorizedException(INVALID_INVITATION);
    }
    const passwordHash = existingUser
      ? undefined
      : await hash(dto.password, { type: argon2id });

    try {
      const result = await this.prisma.$transaction(
        async (tx) => {
          const claimed = await tx.invitation.updateMany({
            where: {
              id: invitation.id,
              tenantId: invitation.tenantId,
              email,
              active: true,
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: new Date() }
            },
            data: { active: null, acceptedAt: new Date() }
          });
          if (claimed.count !== 1) {
            throw new UnauthorizedException(INVALID_INVITATION);
          }

          const user =
            (await tx.user.findUnique({ where: { email } })) ??
            (await tx.user.create({
              data: {
                email,
                fullName: invitation.fullName,
                passwordHash: passwordHash!
              }
            }));
          if (!user.isActive) {
            throw new UnauthorizedException(INVALID_INVITATION);
          }
          await this.assertNoMembership(tx, invitation.tenantId, email);
          const membership = await tx.membership.create({
            data: {
              tenantId: invitation.tenantId,
              userId: user.id,
              employeeNo: invitation.employeeNo,
              department: invitation.department,
              position: invitation.position,
              status: MembershipStatus.ACTIVE,
              roles: {
                create: invitation.roles.map(({ roleId }) => ({ roleId }))
              }
            }
          });
          await this.audit.record(
            {
              tenantId: invitation.tenantId,
              actorId: user.id,
              action: "invitation.accepted",
              entityType: "Invitation",
              entityId: invitation.id,
              after: { membershipId: membership.id },
              ...metadata
            },
            tx
          );
          await this.audit.record(
            {
              tenantId: invitation.tenantId,
              actorId: user.id,
              action: "membership.created",
              entityType: "Membership",
              entityId: membership.id,
              after: { invitationId: invitation.id },
              ...metadata
            },
            tx
          );
          return { tenantSlug: invitation.tenant.slug };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );
      return { accepted: true, ...result };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      if (
        error instanceof ConflictException ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002")
      ) {
        throw new ConflictException("Invitation cannot be accepted");
      }
      throw error;
    }
  }

  private enqueueDelivery(
    invitation: {
      id: string;
      tenantId: string;
      email: string;
      fullName: string;
      expiresAt: Date;
      tenant: { name: string };
    },
    token: string,
    database: Prisma.TransactionClient
  ) {
    return this.outbox.enqueue(
      {
        tenantId: invitation.tenantId,
        type: OUTBOX_EVENT.INVITATION_EMAIL,
        payload: {
          invitationId: invitation.id,
          email: invitation.email,
          fullName: invitation.fullName,
          tenantName: invitation.tenant.name,
          token,
          expiresAt: invitation.expiresAt.toISOString()
        },
        idempotencyKey: `invitation-email:${invitation.id}:${this.hashToken(token)}`
      },
      database
    );
  }

  private async expireIfNeeded(
    invitation: {
      id: string;
      tenantId: string;
      active: boolean | null;
      expiresAt: Date;
    } | null,
    metadata: RequestMetadata
  ) {
    if (
      !invitation?.active ||
      invitation.expiresAt > new Date()
    ) {
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      const expired = await tx.invitation.updateMany({
        where: {
          id: invitation.id,
          active: true,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { lte: new Date() }
        },
        data: {
          active: null,
          revokeReason: "EXPIRED"
        }
      });
      if (expired.count !== 1) return;
      await this.audit.record(
        {
          tenantId: invitation.tenantId,
          action: "invitation.expired",
          entityType: "Invitation",
          entityId: invitation.id,
          ...metadata
        },
        tx
      );
    });
  }

  private async assertNoMembership(
    database: PrismaService | Prisma.TransactionClient,
    tenantId: string,
    email: string
  ) {
    const count = await database.membership.count({
      where: { tenantId, user: { email } }
    });
    if (count) {
      throw new ConflictException("User is already a member of this tenant");
    }
  }

  private closeExpiredInvitation(
    tx: Prisma.TransactionClient,
    tenantId: string,
    email: string
  ) {
    return tx.invitation.updateMany({
      where: {
        tenantId,
        email,
        active: true,
        expiresAt: { lte: new Date() }
      },
      data: {
        active: null,
        revokeReason: "EXPIRED"
      }
    });
  }

  private isUsable<T extends {
    active: boolean | null;
    acceptedAt: Date | null;
    revokedAt: Date | null;
    expiresAt: Date;
  }>(invitation: T | null): invitation is T {
    return Boolean(
      invitation?.active &&
        !invitation.acceptedAt &&
        !invitation.revokedAt &&
        invitation.expiresAt > new Date()
    );
  }

  private toAdminView(invitation: {
    id: string;
    email: string;
    fullName: string;
    employeeNo: string | null;
    department: string | null;
    position: string | null;
    expiresAt: Date;
    acceptedAt: Date | null;
    revokedAt: Date | null;
    revokeReason: string | null;
    active: boolean | null;
    createdAt: Date;
    roles: Array<{ role: { id: string; name: string } }>;
  }) {
    const status = invitation.acceptedAt
      ? "ACCEPTED"
      : invitation.revokedAt
        ? "REVOKED"
        : invitation.expiresAt <= new Date()
          ? "EXPIRED"
          : invitation.active
            ? "PENDING"
            : "REVOKED";
    return {
      id: invitation.id,
      email: invitation.email,
      fullName: invitation.fullName,
      employeeNo: invitation.employeeNo,
      department: invitation.department,
      position: invitation.position,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt,
      status,
      revokeReason: invitation.revokeReason,
      roles: invitation.roles.map(({ role }) => role)
    };
  }

  private createToken() {
    return randomBytes(32).toString("base64url");
  }

  private hashToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  private maskEmail(email: string) {
    const [local, domain] = email.split("@");
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}${"*".repeat(Math.max(3, local.length - visible.length))}@${domain}`;
  }

  private rethrowConflict(error: unknown): never {
    if (error instanceof ConflictException) throw error;
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new ConflictException(
        "An active invitation already exists for this email"
      );
    }
    throw error;
  }
}
