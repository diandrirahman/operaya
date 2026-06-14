import {
  BadRequestException,
  ConflictException,
  ForbiddenException
} from "@nestjs/common";
import type { PrismaService } from "../../shared/prisma/prisma.service";
import type { AuditService } from "../audit/audit.service";
import { OrganizationService } from "./organization.service";

const principal = {
  userId: "user-1",
  tenantId: "tenant-1",
  membershipId: "member-1",
  sessionId: "session-1",
  email: "owner@example.test",
  permissions: [
    "tenant.manage",
    "user.manage",
    "role.manage",
    "work.read"
  ],
  mfaVerified: true
};

describe("OrganizationService security policy", () => {
  const prisma = {
    membership: {
      findFirst: jest.fn()
    },
    role: {
      findMany: jest.fn(),
      findFirst: jest.fn()
    },
    membershipRole: {
      count: jest.fn()
    },
    permission: {
      findMany: jest.fn()
    }
  };
  const service = new OrganizationService(
    prisma as unknown as PrismaService,
    { record: jest.fn() } as unknown as AuditService
  );

  beforeEach(() => jest.clearAllMocks());

  it("rejects changing your own roles", async () => {
    prisma.membership.findFirst.mockResolvedValue({
      id: principal.membershipId,
      tenantId: principal.tenantId,
      status: "ACTIVE",
      roles: []
    });

    await expect(
      service.updateMembership(
        principal,
        principal.membershipId,
        { roleIds: ["role-owner"] },
        {}
      )
    ).rejects.toThrow("You cannot change your own roles");
  });

  it("rejects creating a role with permissions the actor does not hold", async () => {
    await expect(
      service.createRole(
        principal,
        {
          code: "hidden-admin",
          name: "Hidden Admin",
          permissionCodes: ["work.approve"]
        },
        {}
      )
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.permission.findMany).not.toHaveBeenCalled();
  });

  it("rejects assigning a system role by a non-owner", async () => {
    prisma.membership.findFirst.mockResolvedValue({
      id: "member-2",
      tenantId: principal.tenantId,
      status: "ACTIVE",
      roles: []
    });
    prisma.role.findMany.mockResolvedValue([
      {
        id: "role-owner",
        isSystem: true,
        permissions: [{ permission: { code: "work.read" } }]
      }
    ]);
    prisma.membershipRole.count.mockResolvedValue(0);

    await expect(
      service.updateMembership(
        principal,
        "member-2",
        { roleIds: ["role-owner"] },
        {}
      )
    ).rejects.toThrow("Only an owner can assign a system role");
  });

  it("rejects changing a system role", async () => {
    prisma.role.findFirst.mockResolvedValue({
      id: "role-owner",
      tenantId: principal.tenantId,
      isSystem: true,
      permissions: []
    });

    await expect(
      service.updateRole(
        principal,
        "role-owner",
        { name: "Changed owner" },
        {}
      )
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects deleting a role that is assigned to a member", async () => {
    prisma.role.findFirst.mockResolvedValue({
      id: "role-reviewer",
      tenantId: principal.tenantId,
      code: "reviewer",
      name: "Reviewer",
      isSystem: false,
      permissions: []
    });
    prisma.membershipRole.count.mockResolvedValue(1);

    await expect(
      service.deleteRole(principal, "role-reviewer", {})
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("rejects assigning an inactive role", async () => {
    prisma.membership.findFirst.mockResolvedValue({
      id: "member-2",
      tenantId: principal.tenantId,
      status: "ACTIVE",
      roles: []
    });
    prisma.role.findMany.mockResolvedValue([]);

    await expect(
      service.updateMembership(
        principal,
        "member-2",
        { roleIds: ["role-inactive"] },
        {}
      )
    ).rejects.toThrow("One or more roles are invalid");
  });
});
