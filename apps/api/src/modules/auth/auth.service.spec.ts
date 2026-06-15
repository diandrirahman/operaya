import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { MembershipStatus, TenantStatus } from "@prisma/client";
import { argon2id, hash } from "argon2";
import { verify as verifyOtp } from "otplib";
import type { PrismaService } from "../../shared/prisma/prisma.service";
import type { AuditService } from "../audit/audit.service";
import type { OutboxService } from "../../shared/outbox/outbox.service";
import type { SecretCryptoService } from "../../shared/security/secret-crypto.service";
import { AuthService } from "./auth.service";

jest.mock("otplib", () => ({
  generateSecret: jest.fn(),
  generateURI: jest.fn(),
  verify: jest.fn()
}));

describe("AuthService refresh rotation", () => {
  const prisma = {
    $transaction: jest.fn(),
    user: {
      findUniqueOrThrow: jest.fn(),
      updateMany: jest.fn()
    },
    membership: {
      findFirst: jest.fn()
    },
    session: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
      create: jest.fn()
    },
    trustedDevice: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn<Promise<unknown>, [unknown]>()
    },
    mfaRecoveryCode: {
      updateMany: jest.fn()
    },
    rolePermission: { findMany: jest.fn() }
  };
  const jwt = {
    verifyAsync: jest.fn(),
    signAsync: jest.fn()
  };
  const config = {
    getOrThrow: jest.fn((key: string) => `${key}-test-secret-with-32-characters`)
  };
  const audit = { record: jest.fn() };
  const outbox = { enqueue: jest.fn() };
  const secretCrypto = { encrypt: jest.fn(), decrypt: jest.fn() };
  const service = new AuthService(
    prisma as unknown as PrismaService,
    jwt as unknown as JwtService,
    config as unknown as ConfigService,
    audit as unknown as AuditService,
    outbox as unknown as OutboxService,
    secretCrypto as unknown as SecretCryptoService
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof prisma) => unknown) => callback(prisma)
    );
    prisma.session.create.mockResolvedValue({});
    prisma.rolePermission.findMany.mockResolvedValue([]);
  });

  it("revokes the token family when a rotated token is reused", async () => {
    const refreshToken = "signed-refresh-token";
    jwt.verifyAsync.mockResolvedValue({
      sub: "user-1",
      sid: "session-1",
      familyId: "family-1",
      type: "refresh"
    });
    prisma.session.findUnique.mockResolvedValue({
      id: "session-1",
      familyId: "family-1",
      tenantId: "tenant-1",
      userId: "user-1",
      membershipId: "membership-1",
      tokenHash: await hash(refreshToken, { type: argon2id }),
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: new Date(),
      user: { id: "user-1", isActive: true },
      tenant: { id: "tenant-1", status: TenantStatus.ACTIVE },
      membership: {
        id: "membership-1",
        status: MembershipStatus.ACTIVE
      }
    });
    prisma.session.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.refresh(refreshToken, {})).rejects.toThrow(
      "Refresh token reuse detected"
    );
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: {
        familyId: "family-1",
        tenantId: "tenant-1",
        userId: "user-1",
        revokedAt: null
      },
      data: { revokedAt: expect.any(Date) as Date }
    });
  });

  it("does not allow an active MFA secret to be overwritten", async () => {
    prisma.user.findUniqueOrThrow.mockResolvedValue({
      id: "user-1",
      mfaEnabled: true
    });
    await expect(
      service.setupMfa({
        userId: "user-1",
        tenantId: "tenant-1",
        membershipId: "membership-1",
        sessionId: "session-1",
        email: "owner@example.test",
        permissions: [],
        mfaVerified: true
      })
    ).rejects.toThrow("Disable the current MFA configuration");
  });

  it("does not allow a privileged account to disable MFA", async () => {
    await expect(
      service.disableMfa(
        {
          userId: "user-1",
          tenantId: "tenant-1",
          membershipId: "membership-1",
          sessionId: "session-1",
          email: "owner@example.test",
          permissions: ["role.manage"],
          mfaVerified: true
        },
        "123456",
        {}
      )
    ).rejects.toThrow("Remove privileged roles before disabling MFA");
  });

  it("uses a valid trusted-device token after the password check", async () => {
    prisma.membership.findFirst.mockResolvedValue({
      id: "membership-1",
      userId: "user-1",
      tenantId: "tenant-1",
      user: {
        id: "user-1",
        email: "owner@example.test",
        fullName: "Owner",
        passwordHash: await hash("correct-password", { type: argon2id }),
        mfaEnabled: true
      },
      tenant: { id: "tenant-1", slug: "tenant", name: "Tenant" }
    });
    prisma.trustedDevice.findUnique.mockResolvedValue({
      id: "device-1",
      userId: "user-1",
      tenantId: "tenant-1",
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000)
    });
    prisma.trustedDevice.updateMany.mockResolvedValue({ count: 1 });
    jwt.signAsync
      .mockResolvedValueOnce("refresh-token")
      .mockResolvedValueOnce("access-token");

    const result = await service.login(
      {
        tenantSlug: "tenant",
        email: "owner@example.test",
        password: "correct-password"
      },
      {},
      "trusted-device-token"
    );

    expect(result).toMatchObject({
      accessToken: "access-token",
      mfaVerified: true
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "auth.trusted_device_used" }),
      prisma
    );
  });

  it("consumes a recovery code and rotates the trusted device", async () => {
    jwt.verifyAsync.mockResolvedValue({
      sub: "user-1",
      membershipId: "membership-1",
      tenantId: "tenant-1",
      type: "mfa"
    });
    jwt.signAsync
      .mockResolvedValueOnce("refresh-token")
      .mockResolvedValueOnce("access-token");
    prisma.membership.findFirst.mockResolvedValue({
      id: "membership-1",
      userId: "user-1",
      tenantId: "tenant-1",
      user: {
        id: "user-1",
        email: "owner@example.test",
        fullName: "Owner",
        mfaEnabled: true,
        mfaSecret: "encrypted-secret"
      },
      tenant: { id: "tenant-1", slug: "tenant", name: "Tenant" }
    });
    prisma.mfaRecoveryCode.updateMany.mockResolvedValue({ count: 1 });
    prisma.trustedDevice.updateMany.mockResolvedValue({ count: 2 });

    const result = await service.verifyMfa(
      "challenge-token",
      "ABCD-1234-EF56-7890",
      {},
      true
    );

    expect(result).toMatchObject({
      accessToken: "access-token",
      mfaVerified: true,
      trustedDeviceToken: expect.any(String) as string
    });
    expect(prisma.trustedDevice.create).toHaveBeenCalledTimes(1);
    const trustedDeviceCreate = prisma.trustedDevice.create.mock
      .calls[0][0] as {
      data: {
        userId: string;
        tenantId: string;
        tokenHash: string;
        expiresAt: Date;
      };
    };
    expect(trustedDeviceCreate.data.userId).toBe("user-1");
    expect(trustedDeviceCreate.data.tenantId).toBe("tenant-1");
    expect(trustedDeviceCreate.data.tokenHash).toHaveLength(64);
    expect(trustedDeviceCreate.data.expiresAt).toBeInstanceOf(Date);
    expect(prisma.trustedDevice.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", revokedAt: null },
      data: { revokedAt: expect.any(Date) as Date }
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth.mfa_recovery_used",
        after: { trustedDevice: true }
      }),
      prisma
    );
  });

  it("rejects a TOTP code that was consumed concurrently", async () => {
    jwt.verifyAsync.mockResolvedValue({
      sub: "user-1",
      membershipId: "membership-1",
      tenantId: "tenant-1",
      type: "mfa"
    });
    prisma.membership.findFirst.mockResolvedValue({
      id: "membership-1",
      userId: "user-1",
      tenantId: "tenant-1",
      user: {
        id: "user-1",
        email: "owner@example.test",
        fullName: "Owner",
        mfaEnabled: true,
        mfaSecret: "encrypted-secret",
        mfaLastUsedStep: 100
      },
      tenant: { id: "tenant-1", slug: "tenant", name: "Tenant" }
    });
    jest.mocked(verifyOtp).mockResolvedValue({
      valid: true,
      delta: 0,
      timeStep: 101
    });
    prisma.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.verifyMfa("challenge-token", "123456", {})
    ).rejects.toThrow("MFA code has already been used");
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it("accepts a TOTP code from a later time step", async () => {
    jwt.verifyAsync.mockResolvedValue({
      sub: "user-1",
      membershipId: "membership-1",
      tenantId: "tenant-1",
      type: "mfa"
    });
    jwt.signAsync
      .mockResolvedValueOnce("refresh-token")
      .mockResolvedValueOnce("access-token");
    prisma.membership.findFirst.mockResolvedValue({
      id: "membership-1",
      userId: "user-1",
      tenantId: "tenant-1",
      user: {
        id: "user-1",
        email: "owner@example.test",
        fullName: "Owner",
        mfaEnabled: true,
        mfaSecret: "encrypted-secret",
        mfaLastUsedStep: 100
      },
      tenant: { id: "tenant-1", slug: "tenant", name: "Tenant" }
    });
    jest.mocked(verifyOtp).mockResolvedValue({
      valid: true,
      delta: 0,
      timeStep: 101
    });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.verifyMfa(
      "challenge-token",
      "654321",
      {}
    );

    expect(result).toMatchObject({
      accessToken: "access-token",
      mfaVerified: true
    });
    expect(verifyOtp).toHaveBeenCalledWith(
      expect.objectContaining({ afterTimeStep: 100 })
    );
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: "user-1",
        mfaEnabled: true,
        OR: [
          { mfaLastUsedStep: null },
          { mfaLastUsedStep: { lt: 101 } }
        ]
      },
      data: { mfaLastUsedStep: 101 }
    });
    expect(prisma.session.create).toHaveBeenCalledTimes(1);
  });
});
