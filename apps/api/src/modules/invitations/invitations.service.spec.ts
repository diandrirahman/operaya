/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/require-await */
import {
  ConflictException,
  UnauthorizedException
} from "@nestjs/common";
import { argon2id, hash, verify } from "argon2";
import type { PrismaService } from "../../shared/prisma/prisma.service";
import type { OutboxService } from "../../shared/outbox/outbox.service";
import type { AuditService } from "../audit/audit.service";
import type { OrganizationService } from "../organization/organization.service";
import { InvitationsService } from "./invitations.service";

type StoredInvitation = {
  id: string;
  tenantId: string;
  invitedById: string;
  email: string;
  fullName: string;
  employeeNo: string | null;
  department: string | null;
  position: string | null;
  tokenHash: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  revokeReason: string | null;
  active: boolean | null;
  roleIds: string[];
  createdAt: Date;
  updatedAt: Date;
};

function createHarness() {
  const tenant = { id: "tenant-1", slug: "acme", name: "Acme" };
  const roles = [{ id: "role-1", name: "Member", isActive: true }];
  const invitations: StoredInvitation[] = [];
  const users: Array<{
    id: string;
    email: string;
    fullName: string;
    passwordHash: string;
    isActive: boolean;
  }> = [];
  const memberships: Array<{
    id: string;
    tenantId: string;
    userId: string;
  }> = [];
  const sent: Array<{
    email: string;
    fullName: string;
    tenantName: string;
    token: string;
    expiresAt: Date;
  }> = [];
  let sequence = 0;

  const hydrate = (record: StoredInvitation) => ({
    ...record,
    tenant,
    roles: record.roleIds.map((roleId) => ({
      roleId,
      role: roles.find((role) => role.id === roleId)!
    }))
  });
  const matches = (record: StoredInvitation, where: Record<string, unknown>) => {
    if (where.id !== undefined && record.id !== where.id) return false;
    if (where.tenantId !== undefined && record.tenantId !== where.tenantId) {
      return false;
    }
    if (where.email !== undefined && record.email !== where.email) return false;
    if (where.tokenHash !== undefined && record.tokenHash !== where.tokenHash) {
      return false;
    }
    if (where.active !== undefined && record.active !== where.active) return false;
    if (where.acceptedAt === null && record.acceptedAt !== null) return false;
    if (where.revokedAt === null && record.revokedAt !== null) return false;
    const expiresAt = where.expiresAt as
      | { gt?: Date; lte?: Date }
      | undefined;
    if (expiresAt?.gt && record.expiresAt <= expiresAt.gt) return false;
    if (expiresAt?.lte && record.expiresAt > expiresAt.lte) return false;
    return true;
  };

  const prisma = {
    $transaction: jest.fn(
      async (
        callback: (tx: typeof prisma) => Promise<unknown>
      ): Promise<unknown> => callback(prisma)
    ),
    invitation: {
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        invitations.filter((record) => matches(record, where)).map(hydrate)
      ),
      findFirst: jest.fn(
        async ({ where }: { where: Record<string, unknown> }) => {
          const record = invitations.find((item) => matches(item, where));
          return record ? hydrate(record) : null;
        }
      ),
      findUnique: jest.fn(
        async ({ where }: { where: Record<string, unknown> }) => {
          const record = invitations.find((item) => matches(item, where));
          return record ? hydrate(record) : null;
        }
      ),
      create: jest.fn(
        async ({ data }: { data: Record<string, any> }) => {
          const now = new Date();
          const record: StoredInvitation = {
            id: `invitation-${++sequence}`,
            tenantId: data.tenantId,
            invitedById: data.invitedById,
            email: data.email,
            fullName: data.fullName,
            employeeNo: data.employeeNo ?? null,
            department: data.department ?? null,
            position: data.position ?? null,
            tokenHash: data.tokenHash,
            expiresAt: data.expiresAt,
            acceptedAt: null,
            revokedAt: null,
            revokeReason: null,
            active: true,
            roleIds: data.roles.create.map(
              ({ roleId }: { roleId: string }) => roleId
            ),
            createdAt: now,
            updatedAt: now
          };
          invitations.push(record);
          return hydrate(record);
        }
      ),
      updateMany: jest.fn(
        async ({
          where,
          data
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          const selected = invitations.filter((record) =>
            matches(record, where)
          );
          selected.forEach((record) => Object.assign(record, data));
          return { count: selected.length };
        }
      )
    },
    user: {
      findUnique: jest.fn(
        async ({ where: { email } }: { where: { email: string } }) =>
          users.find((user) => user.email === email) ?? null
      ),
      create: jest.fn(async ({ data }: { data: Record<string, any> }) => {
        const user = {
          id: `user-${users.length + 1}`,
          email: data.email,
          fullName: data.fullName,
          passwordHash: data.passwordHash,
          isActive: true
        };
        users.push(user);
        return user;
      })
    },
    membership: {
      count: jest.fn(
        async ({
          where: { tenantId, user }
        }: {
          where: { tenantId: string; user: { email: string } };
        }) =>
          memberships.filter(
            (membership) =>
              membership.tenantId === tenantId &&
              users.find((item) => item.id === membership.userId)?.email ===
                user.email
          ).length
      ),
      create: jest.fn(async ({ data }: { data: Record<string, any> }) => {
        const membership = {
          id: `membership-${memberships.length + 1}`,
          tenantId: data.tenantId,
          userId: data.userId
        };
        memberships.push(membership);
        return membership;
      })
    }
  };
  const organization = {
    validateAssignableRoles: jest.fn(
      async (_principal: unknown, roleIds: string[]) => ({
        roleIds,
        roles
      })
    )
  };
  const audit = { record: jest.fn(async () => ({})) };
  const outbox = {
    enqueue: jest.fn(
      async ({ payload }: { payload: (typeof sent)[number] }) => {
        sent.push({
          ...payload,
          expiresAt: new Date(payload.expiresAt)
        });
      }
    )
  };
  const service = new InvitationsService(
    prisma as unknown as PrismaService,
    organization as unknown as OrganizationService,
    audit as unknown as AuditService,
    outbox as unknown as OutboxService
  );
  const principal = {
    userId: "owner-1",
    tenantId: tenant.id,
    membershipId: "owner-membership",
    sessionId: "session-1",
    email: "owner@example.test",
    permissions: ["user.manage", "role.manage", "tenant.manage"],
    mfaVerified: true
  };
  const createDto = {
    email: "member@example.test",
    fullName: "New Member",
    department: "Operations",
    position: "Analyst",
    roleIds: ["role-1"]
  };

  return {
    service,
    principal,
    createDto,
    invitations,
    users,
    memberships,
    sent,
    prisma,
    tenant
  };
}

describe("InvitationsService", () => {
  it("accepts a valid invitation once and lets the recipient set the password", async () => {
    const harness = createHarness();
    await harness.service.create(harness.principal, harness.createDto, {});
    const token = harness.sent[0].token;

    await expect(
      harness.service.accept(
        {
          token,
          email: harness.createDto.email,
          tenantSlug: harness.tenant.slug,
          password: "recipient-password"
        },
        {}
      )
    ).resolves.toEqual({ accepted: true, tenantSlug: "acme" });

    expect(harness.memberships).toHaveLength(1);
    expect(
      await verify(harness.users[0].passwordHash, "recipient-password")
    ).toBe(true);
    expect(harness.invitations[0]).toMatchObject({
      active: null,
      acceptedAt: expect.any(Date) as Date
    });
  });

  it.each(["expired", "revoked", "reused"] as const)(
    "rejects an %s token",
    async (state) => {
      const harness = createHarness();
      await harness.service.create(harness.principal, harness.createDto, {});
      const token = harness.sent[0].token;
      if (state === "expired") {
        harness.invitations[0].expiresAt = new Date(Date.now() - 1);
      } else if (state === "revoked") {
        await harness.service.revoke(
          harness.principal,
          harness.invitations[0].id,
          {}
        );
      } else {
        await harness.service.accept(
          {
            token,
            email: harness.createDto.email,
            tenantSlug: harness.tenant.slug,
            password: "recipient-password"
          },
          {}
        );
      }

      await expect(
        harness.service.accept(
          {
            token,
            email: harness.createDto.email,
            tenantSlug: harness.tenant.slug,
            password: "recipient-password"
          },
          {}
        )
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
  );

  it("rejects cross-tenant token use without exposing account state", async () => {
    const harness = createHarness();
    await harness.service.create(harness.principal, harness.createDto, {});

    await expect(
      harness.service.accept(
        {
          token: harness.sent[0].token,
          email: harness.createDto.email,
          tenantSlug: "other-tenant",
          password: "recipient-password"
        },
        {}
      )
    ).rejects.toThrow("Invitation is invalid or no longer available");
  });

  it("accepts an existing account without changing its password", async () => {
    const harness = createHarness();
    const originalHash = await hash("existing-account-password", {
      type: argon2id
    });
    harness.users.push({
      id: "existing-user",
      email: harness.createDto.email,
      fullName: "Existing User",
      passwordHash: originalHash,
      isActive: true
    });
    await harness.service.create(harness.principal, harness.createDto, {});

    await harness.service.accept(
      {
        token: harness.sent[0].token,
        email: harness.createDto.email,
        tenantSlug: harness.tenant.slug,
        password: "different-form-password"
      },
      {}
    );

    expect(harness.users[0].passwordHash).toBe(originalHash);
    expect(
      await verify(harness.users[0].passwordHash, "existing-account-password")
    ).toBe(true);
  });

  it("rejects duplicate membership at acceptance", async () => {
    const harness = createHarness();
    await harness.service.create(harness.principal, harness.createDto, {});
    harness.users.push({
      id: "existing-user",
      email: harness.createDto.email,
      fullName: "Existing User",
      passwordHash: "existing-password-hash",
      isActive: true
    });
    harness.memberships.push({
      id: "existing-membership",
      tenantId: harness.tenant.id,
      userId: "existing-user"
    });

    await expect(
      harness.service.accept(
        {
          token: harness.sent[0].token,
          email: harness.createDto.email,
          tenantSlug: harness.tenant.slug,
          password: "recipient-password"
        },
        {}
      )
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("revokes the old token when an invitation is resent", async () => {
    const harness = createHarness();
    await harness.service.create(harness.principal, harness.createDto, {});
    const oldToken = harness.sent[0].token;
    const originalId = harness.invitations[0].id;

    await harness.service.resend(harness.principal, originalId, {});

    expect(harness.invitations[0]).toMatchObject({
      active: null,
      revokeReason: "RESENT",
      revokedAt: expect.any(Date) as Date
    });
    expect(harness.sent[1].token).not.toBe(oldToken);
    await expect(
      harness.service.accept(
        {
          token: oldToken,
          email: harness.createDto.email,
          tenantSlug: harness.tenant.slug,
          password: "recipient-password"
        },
        {}
      )
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("never receives, stores, or emails an admin-provided password", async () => {
    const harness = createHarness();
    await harness.service.create(
      harness.principal,
      {
        ...harness.createDto,
        password: "must-be-ignored"
      } as typeof harness.createDto,
      {}
    );

    expect(harness.prisma.user.create).not.toHaveBeenCalled();
    expect(harness.invitations[0]).not.toHaveProperty("password");
    expect(harness.sent[0]).not.toHaveProperty("password");
  });
});
