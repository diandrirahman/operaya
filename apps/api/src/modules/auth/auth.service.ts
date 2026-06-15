import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { MembershipStatus, Prisma } from "@prisma/client";
import { argon2id, hash, verify } from "argon2";
import { createHash, randomBytes, randomUUID } from "crypto";
import { generateSecret, generateURI, verify as verifyOtp } from "otplib";
import * as QRCode from "qrcode";
import { AuditService } from "../audit/audit.service";
import type {
  AuthenticatedPrincipal,
  RequestMetadata
} from "../../shared/request-context";
import { PrismaService } from "../../shared/prisma/prisma.service";
import { OutboxService } from "../../shared/outbox/outbox.service";
import { OUTBOX_EVENT } from "../../shared/outbox/outbox.types";
import { SecretCryptoService } from "../../shared/security/secret-crypto.service";
import { MFA_REQUIRED_PERMISSIONS } from "../../shared/security/permissions.guard";
import { LoginDto } from "./dto/login.dto";
import { OnboardTenantDto } from "./dto/onboard-tenant.dto";

type RefreshPayload = {
  sub: string;
  sid: string;
  familyId: string;
  type: "refresh";
};

type MfaChallengePayload = {
  sub: string;
  tenantId: string;
  membershipId: string;
  type: "mfa";
};

type DatabaseClient = PrismaService | Prisma.TransactionClient;

const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_DAYS = 30;
const TRUSTED_DEVICE_DAYS = 30;
const RECOVERY_CODE_COUNT = 8;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly secretCrypto: SecretCryptoService
  ) {}

  async onboard(dto: OnboardTenantDto, metadata: RequestMetadata) {
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.ownerEmail.toLowerCase() }
    });
    if (
      existingUser &&
      !(await verify(existingUser.passwordHash, dto.password))
    ) {
      throw new ConflictException(
        "Owner email already exists and the password does not match"
      );
    }
    const passwordHash = await hash(dto.password, { type: argon2id });

    try {
      return await this.prisma.$transaction(async (tx) => {
        const user =
          existingUser ??
          (await tx.user.create({
            data: {
              email: dto.ownerEmail.toLowerCase(),
              fullName: dto.ownerName,
              passwordHash
            }
          }));
        const tenant = await tx.tenant.create({
          data: {
            slug: dto.slug.toLowerCase(),
            name: dto.name,
            legalName: dto.legalName
          }
        });
        const permissions = await tx.permission.findMany();
        const role = await tx.role.create({
          data: {
            tenantId: tenant.id,
            code: "owner",
            name: "Owner",
            description: "Full tenant administration access",
            isSystem: true,
            permissions: {
              create: permissions.map((permission) => ({
                permissionId: permission.id
              }))
            }
          }
        });
        const membership = await tx.membership.create({
          data: {
            tenantId: tenant.id,
            userId: user.id,
            status: MembershipStatus.ACTIVE,
            roles: { create: { roleId: role.id } }
          }
        });
        await tx.workflowTemplate.create({
          data: {
            tenantId: tenant.id,
            code: "request-umum",
            name: "Request Umum",
            description: "Alur standar untuk request tanpa template khusus",
            slaHours: 72,
            steps: ["Pengajuan", "Review", "Persetujuan", "Pelaksanaan"]
          }
        });
        await this.audit.record(
          {
            tenantId: tenant.id,
            actorId: user.id,
            action: "tenant.onboarded",
            entityType: "Tenant",
            entityId: tenant.id,
            after: { slug: tenant.slug, name: tenant.name },
            ...metadata
          },
          tx
        );
        return this.createSession(
          user,
          tenant,
          membership.id,
          metadata,
          randomUUID(),
          tx,
          false
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("Tenant slug or owner membership already exists");
      }
      throw error;
    }
  }

  async login(
    dto: LoginDto,
    metadata: RequestMetadata,
    trustedDeviceToken?: string
  ) {
    const membership = await this.prisma.membership.findFirst({
      where: {
        tenant: { slug: dto.tenantSlug.toLowerCase(), status: "ACTIVE" },
        user: { email: dto.email.toLowerCase(), isActive: true },
        status: MembershipStatus.ACTIVE
      },
      include: { user: true, tenant: true }
    });

    if (!membership || !(await verify(membership.user.passwordHash, dto.password))) {
      throw new UnauthorizedException("Invalid credentials");
    }

    if (
      membership.user.mfaEnabled &&
      trustedDeviceToken
    ) {
      const trustedSession = await this.prisma.$transaction(async (tx) => {
        if (
          !(await this.useTrustedDevice(
            trustedDeviceToken,
            membership.userId,
            membership.tenantId,
            tx
          ))
        ) {
          return null;
        }
        await this.audit.record(
          {
            tenantId: membership.tenantId,
            actorId: membership.userId,
            action: "auth.trusted_device_used",
            entityType: "User",
            entityId: membership.userId,
            ...metadata
          },
          tx
        );
        return this.createSession(
          membership.user,
          membership.tenant,
          membership.id,
          metadata,
          randomUUID(),
          tx,
          true
        );
      });
      if (trustedSession) return trustedSession;
    }

    if (membership.user.mfaEnabled) {
      return {
        mfaRequired: true as const,
        challengeToken: await this.jwtService.signAsync(
          {
            sub: membership.userId,
            tenantId: membership.tenantId,
            membershipId: membership.id,
            type: "mfa"
          },
          {
            secret: this.config.getOrThrow<string>("JWT_ACCESS_SECRET"),
            expiresIn: "5m"
          }
        )
      };
    }

    return this.prisma.$transaction(async (tx) => {
      await this.audit.record(
        {
          tenantId: membership.tenantId,
          actorId: membership.userId,
          action: "auth.login",
          entityType: "User",
          entityId: membership.userId,
          ...metadata
        },
        tx
      );
      return this.createSession(
        membership.user,
        membership.tenant,
        membership.id,
        metadata,
        randomUUID(),
        tx,
        false
      );
    });
  }

  async verifyMfa(
    challengeToken: string,
    code: string,
    metadata: RequestMetadata,
    trustDevice = false
  ) {
    let payload: MfaChallengePayload;
    try {
      payload = await this.jwtService.verifyAsync<MfaChallengePayload>(
        challengeToken,
        { secret: this.config.getOrThrow<string>("JWT_ACCESS_SECRET") }
      );
      if (payload.type !== "mfa") throw new Error("Invalid challenge type");
    } catch {
      throw new UnauthorizedException("MFA challenge is invalid or expired");
    }

    const membership = await this.prisma.membership.findFirst({
      where: {
        id: payload.membershipId,
        tenantId: payload.tenantId,
        userId: payload.sub,
        status: MembershipStatus.ACTIVE,
        tenant: { status: "ACTIVE" },
        user: { isActive: true, mfaEnabled: true }
      },
      include: { user: true, tenant: true }
    });
    if (!membership?.user.mfaSecret) {
      throw new UnauthorizedException("MFA is not available");
    }
    if (!/^\d{6}$/.test(code)) {
      return this.prisma.$transaction(async (tx) => {
        const normalizedCode = this.normalizeRecoveryCode(code);
        const claimed = await tx.mfaRecoveryCode.updateMany({
          where: {
            userId: membership.userId,
            codeHash: this.hashOpaqueToken(normalizedCode),
            usedAt: null
          },
          data: { usedAt: new Date() }
        });
        if (claimed.count !== 1) {
          throw new UnauthorizedException("Recovery code is invalid or used");
        }
        await tx.trustedDevice.updateMany({
          where: { userId: membership.userId, revokedAt: null },
          data: { revokedAt: new Date() }
        });
        const trustedDeviceToken = trustDevice
          ? await this.createTrustedDevice(
              membership.userId,
              membership.tenantId,
              metadata.userAgent,
              tx
            )
          : undefined;
        await this.audit.record(
          {
            tenantId: membership.tenantId,
            actorId: membership.userId,
            action: "auth.mfa_recovery_used",
            entityType: "User",
            entityId: membership.userId,
            after: { trustedDevice: Boolean(trustedDeviceToken) },
            ...metadata
          },
          tx
        );
        const session = await this.createSession(
          membership.user,
          membership.tenant,
          membership.id,
          metadata,
          randomUUID(),
          tx,
          true
        );
        return { ...session, trustedDeviceToken };
      });
    }

    const timeStep = await this.assertValidTotp(
      membership.user.mfaSecret,
      code,
      membership.user.mfaLastUsedStep
    );
    return this.prisma.$transaction(async (tx) => {
      const consumed = await tx.user.updateMany({
        where: {
          id: membership.userId,
          mfaEnabled: true,
          OR: [
            { mfaLastUsedStep: null },
            { mfaLastUsedStep: { lt: timeStep } }
          ]
        },
        data: { mfaLastUsedStep: timeStep }
      });
      if (consumed.count !== 1) {
        throw new UnauthorizedException("MFA code has already been used");
      }
      const trustedDeviceToken = trustDevice
        ? await this.createTrustedDevice(
            membership.userId,
            membership.tenantId,
            metadata.userAgent,
            tx
          )
        : undefined;
      await this.audit.record(
        {
          tenantId: membership.tenantId,
          actorId: membership.userId,
          action: "auth.mfa_verified",
          entityType: "User",
          entityId: membership.userId,
          after: { trustedDevice: Boolean(trustedDeviceToken) },
          ...metadata
        },
        tx
      );
      const session = await this.createSession(
        membership.user,
        membership.tenant,
        membership.id,
        metadata,
        randomUUID(),
        tx,
        true
      );
      return { ...session, trustedDeviceToken };
    });
  }

  async forgotPassword(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: {
        memberships: {
          where: { status: MembershipStatus.ACTIVE },
          select: { tenantId: true }
        }
      }
    });
    if (!user?.isActive) return;

    const token = randomBytes(32).toString("base64url");
    const tokenHash = this.hashResetToken(token);
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() }
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 30 * 60 * 1000)
        }
      });
      await this.outbox.enqueue(
        {
          type: OUTBOX_EVENT.PASSWORD_RESET_EMAIL,
          payload: { userId: user.id, email: user.email, token },
          idempotencyKey: `password-reset:${tokenHash}`
        },
        tx
      );
      for (const membership of user.memberships) {
        await this.audit.record(
          {
            tenantId: membership.tenantId,
            actorId: user.id,
            action: "auth.password_reset_requested",
            entityType: "User",
            entityId: user.id
          },
          tx
        );
      }
    });
  }

  async resetPassword(
    token: string,
    password: string,
    metadata: RequestMetadata
  ) {
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.hashResetToken(token) },
      include: {
        user: {
          include: {
            memberships: {
              where: { status: MembershipStatus.ACTIVE },
              take: 1
            }
          }
        }
      }
    });
    if (!record || record.usedAt || record.expiresAt <= new Date()) {
      throw new UnauthorizedException("Reset token is invalid or expired");
    }

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() }
      });
      if (claimed.count !== 1) {
        throw new UnauthorizedException("Reset token is invalid or expired");
      }
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash: await hash(password, { type: argon2id }) }
      });
      await tx.session.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      await tx.trustedDevice.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      await tx.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: new Date() }
      });
      const membership = record.user.memberships[0];
      if (membership) {
        await this.audit.record(
          {
            tenantId: membership.tenantId,
            actorId: record.userId,
            action: "auth.password_reset",
            entityType: "User",
            entityId: record.userId,
            ...metadata
          },
          tx
        );
      }
    });
  }

  async setupMfa(
    principal: AuthenticatedPrincipal,
    metadata: RequestMetadata = {}
  ) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: principal.userId }
    });
    if (user.mfaEnabled) {
      throw new BadRequestException(
        "Disable the current MFA configuration before starting a new setup"
      );
    }
    const secret = generateSecret();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          mfaSecret: this.secretCrypto.encrypt(secret),
          mfaEnabled: false,
          mfaLastUsedStep: null
        }
      });
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "auth.mfa_setup_started",
          entityType: "User",
          entityId: principal.userId,
          ...metadata
        },
        tx
      );
    });
    const uri = generateURI({
      issuer: "Operaya",
      label: user.email,
      secret
    });
    return { secret, qrCodeDataUrl: await QRCode.toDataURL(uri) };
  }

  async confirmMfa(
    principal: AuthenticatedPrincipal,
    code: string,
    metadata: RequestMetadata
  ) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: principal.userId }
    });
    if (!user.mfaSecret) throw new UnauthorizedException("MFA setup not started");
    await this.assertValidTotp(user.mfaSecret, code);
    const recoveryCodes = this.generateRecoveryCodes();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: true }
      });
      await tx.mfaRecoveryCode.deleteMany({
        where: { userId: principal.userId }
      });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((recoveryCode) => ({
          userId: principal.userId,
          codeHash: this.hashOpaqueToken(recoveryCode)
        }))
      });
      await tx.trustedDevice.updateMany({
        where: { userId: principal.userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      await tx.session.updateMany({
        where: {
          userId: principal.userId,
          id: { not: principal.sessionId },
          revokedAt: null
        },
        data: { revokedAt: new Date() }
      });
      await tx.session.updateMany({
        where: {
          id: principal.sessionId,
          userId: principal.userId,
          revokedAt: null
        },
        data: { mfaVerifiedAt: new Date() }
      });
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "auth.mfa_enabled",
          entityType: "User",
          entityId: principal.userId,
          ...metadata
        },
        tx
      );
    });
    return { mfaEnabled: true, recoveryCodes };
  }

  async disableMfa(
    principal: AuthenticatedPrincipal,
    code: string,
    metadata: RequestMetadata
  ) {
    if (
      principal.permissions.some((permission) =>
        MFA_REQUIRED_PERMISSIONS.has(permission)
      )
    ) {
      throw new ForbiddenException(
        "Remove privileged roles before disabling MFA"
      );
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: principal.userId }
    });
    if (!user.mfaSecret || !user.mfaEnabled) {
      throw new UnauthorizedException("MFA is not enabled");
    }
    await this.assertValidTotp(user.mfaSecret, code);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: false, mfaSecret: null }
      });
      await tx.session.updateMany({
        where: {
          userId: principal.userId,
          id: { not: principal.sessionId },
          revokedAt: null
        },
        data: { revokedAt: new Date() }
      });
      await tx.session.updateMany({
        where: { id: principal.sessionId, revokedAt: null },
        data: { mfaVerifiedAt: null }
      });
      await tx.mfaRecoveryCode.deleteMany({
        where: { userId: principal.userId }
      });
      await tx.trustedDevice.updateMany({
        where: { userId: principal.userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "auth.mfa_disabled",
          entityType: "User",
          entityId: principal.userId,
          ...metadata
        },
        tx
      );
    });
    return { mfaEnabled: false };
  }

  async securityStatus(principal: AuthenticatedPrincipal) {
    const now = new Date();
    const [user, recoveryCodesRemaining, trustedDevices] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: principal.userId },
        select: { mfaEnabled: true }
      }),
      this.prisma.mfaRecoveryCode.count({
        where: { userId: principal.userId, usedAt: null }
      }),
      this.prisma.trustedDevice.count({
        where: {
          userId: principal.userId,
          tenantId: principal.tenantId,
          revokedAt: null,
          expiresAt: { gt: now }
        }
      })
    ]);
    return { ...user, recoveryCodesRemaining, trustedDevices };
  }

  async regenerateRecoveryCodes(
    principal: AuthenticatedPrincipal,
    code: string,
    metadata: RequestMetadata
  ) {
    if (!principal.mfaVerified) {
      throw new ForbiddenException("MFA verification is required");
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: principal.userId }
    });
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new UnauthorizedException("MFA is not enabled");
    }
    await this.assertValidTotp(user.mfaSecret, code);
    const recoveryCodes = this.generateRecoveryCodes();
    await this.prisma.$transaction(async (tx) => {
      await tx.mfaRecoveryCode.deleteMany({
        where: { userId: principal.userId }
      });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((recoveryCode) => ({
          userId: principal.userId,
          codeHash: this.hashOpaqueToken(recoveryCode)
        }))
      });
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "auth.mfa_recovery_regenerated",
          entityType: "User",
          entityId: principal.userId,
          ...metadata
        },
        tx
      );
    });
    return { recoveryCodes };
  }

  async revokeTrustedDevices(
    principal: AuthenticatedPrincipal,
    metadata: RequestMetadata
  ) {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.trustedDevice.updateMany({
        where: {
          userId: principal.userId,
          tenantId: principal.tenantId,
          revokedAt: null
        },
        data: { revokedAt: new Date() }
      });
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "auth.trusted_devices_revoked",
          entityType: "User",
          entityId: principal.userId,
          after: { revokedCount: result.count },
          ...metadata
        },
        tx
      );
      return { revokedCount: result.count };
    });
  }

  async refresh(refreshToken: string | undefined, metadata: RequestMetadata) {
    if (!refreshToken) throw new UnauthorizedException("Refresh token is required");

    let payload: RefreshPayload;
    try {
      payload = await this.jwtService.verifyAsync<RefreshPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>("JWT_REFRESH_SECRET")
      });
      if (payload.type !== "refresh") throw new Error("Invalid token type");
    } catch {
      throw new UnauthorizedException("Refresh token is invalid or expired");
    }

    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      include: { user: true, tenant: true, membership: true }
    });
    if (
      !session ||
      session.familyId !== payload.familyId ||
      session.userId !== payload.sub
    ) {
      throw new UnauthorizedException("Refresh token is invalid");
    }

    const tokenMatches = await verify(session.tokenHash, refreshToken);
    if (!tokenMatches || session.revokedAt) {
      await this.revokeFamily(
        session.familyId,
        session.tenantId,
        session.userId,
        "auth.refresh_reuse_detected",
        metadata
      );
      throw new UnauthorizedException("Refresh token reuse detected");
    }
    if (
      session.expiresAt <= new Date() ||
      !session.user.isActive ||
      session.tenant.status !== "ACTIVE" ||
      session.membership.status !== MembershipStatus.ACTIVE ||
      (session.user.mfaEnabled && !session.mfaVerifiedAt)
    ) {
      await this.revokeFamily(
        session.familyId,
        session.tenantId,
        session.userId,
        "auth.session_family_revoked",
        metadata
      );
      throw new UnauthorizedException("Session is no longer active");
    }

    const replacement = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      if (claimed.count !== 1) {
        await tx.session.updateMany({
          where: { familyId: session.familyId, revokedAt: null },
          data: { revokedAt: new Date() }
        });
        await this.audit.record(
          {
            tenantId: session.tenantId,
            actorId: session.userId,
            action: "auth.refresh_reuse_detected",
            entityType: "Session",
            entityId: session.id,
            ...metadata
          },
          tx
        );
        return null;
      }

      const created = await this.createSession(
        session.user,
        session.tenant,
        session.membershipId,
        metadata,
        session.familyId,
        tx,
        Boolean(session.mfaVerifiedAt)
      );
      await tx.session.update({
        where: { id: session.id },
        data: { replacedById: created.sessionId }
      });
      await this.audit.record(
        {
          tenantId: session.tenantId,
          actorId: session.userId,
          action: "auth.session_refreshed",
          entityType: "Session",
          entityId: created.sessionId,
          after: { replacedSessionId: session.id },
          ...metadata
        },
        tx
      );
      return created;
    });
    if (!replacement) {
      throw new UnauthorizedException("Refresh token reuse detected");
    }
    return replacement;
  }

  async logout(refreshToken: string | undefined, metadata: RequestMetadata) {
    if (!refreshToken) return;
    try {
      const payload = await this.jwtService.verifyAsync<RefreshPayload>(
        refreshToken,
        { secret: this.config.getOrThrow<string>("JWT_REFRESH_SECRET") }
      );
      await this.prisma.$transaction(async (tx) => {
        const session = await tx.session.update({
          where: { id: payload.sid },
          data: { revokedAt: new Date() }
        });
        await this.audit.record(
          {
            tenantId: session.tenantId,
            actorId: session.userId,
            action: "auth.logout",
            entityType: "Session",
            entityId: session.id,
            ...metadata
          },
          tx
        );
      });
    } catch {
      // Logout remains idempotent for missing, invalid, or already removed sessions.
    }
  }

  private async createSession(
    user: { id: string; email: string; fullName: string },
    tenant: { id: string; slug: string; name: string },
    membershipId: string,
    metadata: RequestMetadata,
    familyId: string = randomUUID(),
    database: DatabaseClient = this.prisma,
    mfaVerified = false
  ) {
    const permissions = await this.getPermissions(
      membershipId,
      tenant.id,
      database
    );
    const sessionId = randomUUID();
    const refreshToken = await this.jwtService.signAsync(
      { sub: user.id, sid: sessionId, familyId, type: "refresh" },
      {
        secret: this.config.getOrThrow<string>("JWT_REFRESH_SECRET"),
        expiresIn: `${REFRESH_TOKEN_DAYS}d`
      }
    );
    const expiresAt = new Date(
      Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000
    );
    await database.session.create({
      data: {
        id: sessionId,
        familyId,
        tenantId: tenant.id,
        userId: user.id,
        membershipId,
        tokenHash: await hash(refreshToken, { type: argon2id }),
        expiresAt,
        mfaVerifiedAt: mfaVerified ? new Date() : undefined,
        ...metadata
      }
    });
    const accessToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        sid: sessionId,
        tenantId: tenant.id,
        membershipId,
        email: user.email,
        permissions,
        mfaVerified,
        type: "access"
      },
      {
        secret: this.config.getOrThrow<string>("JWT_ACCESS_SECRET"),
        expiresIn: ACCESS_TOKEN_TTL
      }
    );

    return {
      accessToken,
      refreshToken,
      sessionId,
      expiresIn: 900,
      user: { id: user.id, email: user.email, fullName: user.fullName },
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
      membershipId,
      permissions,
      mfaVerified
    };
  }

  private async getPermissions(
    membershipId: string,
    tenantId: string,
    database: DatabaseClient
  ) {
    const rows = await database.rolePermission.findMany({
      where: {
        role: {
          tenantId,
          isActive: true,
          memberships: { some: { membershipId } }
        }
      },
      select: { permission: { select: { code: true } } }
    });
    return [...new Set(rows.map((row) => row.permission.code))].sort();
  }

  private revokeFamily(
    familyId: string,
    tenantId: string,
    userId: string,
    action: string,
    metadata: RequestMetadata
  ) {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.session.updateMany({
        where: { familyId, tenantId, userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
      await this.audit.record(
        {
          tenantId,
          actorId: userId,
          action,
          entityType: "SessionFamily",
          entityId: familyId,
          after: { revokedCount: result.count },
          ...metadata
        },
        tx
      );
      return result;
    });
  }

  private hashResetToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
  }

  private async assertValidTotp(
    encryptedSecret: string,
    code: string,
    afterTimeStep?: number | null
  ) {
    const result = await verifyOtp({
      secret: this.secretCrypto.decrypt(encryptedSecret),
      token: code,
      epochTolerance: 30,
      afterTimeStep: afterTimeStep ?? undefined
    });
    if (!result.valid || !("timeStep" in result)) {
      throw new UnauthorizedException("MFA code is invalid");
    }
    return result.timeStep;
  }

  private generateRecoveryCodes() {
    return Array.from({ length: RECOVERY_CODE_COUNT }, () =>
      randomBytes(8)
        .toString("hex")
        .toUpperCase()
        .match(/.{1,4}/g)!
        .join("-")
    );
  }

  private normalizeRecoveryCode(code: string) {
    return code.trim().toUpperCase();
  }

  private hashOpaqueToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
  }

  private async createTrustedDevice(
    userId: string,
    tenantId: string,
    userAgent: string | undefined,
    database: DatabaseClient
  ) {
    const token = randomBytes(32).toString("base64url");
    await database.trustedDevice.create({
      data: {
        userId,
        tenantId,
        tokenHash: this.hashOpaqueToken(token),
        userAgent,
        expiresAt: new Date(
          Date.now() + TRUSTED_DEVICE_DAYS * 24 * 60 * 60 * 1000
        )
      }
    });
    return token;
  }

  private async useTrustedDevice(
    token: string,
    userId: string,
    tenantId: string,
    database: DatabaseClient = this.prisma
  ) {
    const trustedDevice = await database.trustedDevice.findUnique({
      where: { tokenHash: this.hashOpaqueToken(token) }
    });
    if (
      !trustedDevice ||
      trustedDevice.userId !== userId ||
      trustedDevice.tenantId !== tenantId ||
      trustedDevice.revokedAt ||
      trustedDevice.expiresAt <= new Date()
    ) {
      return false;
    }
    const claimed = await database.trustedDevice.updateMany({
      where: {
        id: trustedDevice.id,
        revokedAt: null,
        expiresAt: { gt: new Date() }
      },
      data: { lastUsedAt: new Date() }
    });
    return claimed.count === 1;
  }
}
