import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import type { ExecutionContext } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import type { PrismaService } from "../prisma/prisma.service";
import { AccessTokenGuard } from "./access-token.guard";

describe("AccessTokenGuard session validation", () => {
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) };
  const jwt = {
    verifyAsync: jest.fn().mockResolvedValue({
      sub: "user-1",
      sid: "session-1",
      tenantId: "tenant-1",
      membershipId: "member-1",
      email: "user@example.test",
      permissions: ["work.read"],
      mfaVerified: true,
      type: "access"
    })
  };
  const prisma = {
    session: {
      findFirst: jest.fn()
    }
  };
  const guard = new AccessTokenGuard(
    reflector as unknown as Reflector,
    jwt as unknown as JwtService,
    {
      getOrThrow: jest.fn().mockReturnValue("test-secret")
    } as unknown as ConfigService,
    prisma as unknown as PrismaService
  );
  const request = {
    headers: { authorization: "Bearer access-token" }
  };
  const context = {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({ getRequest: () => request })
  } as unknown as ExecutionContext;

  beforeEach(() => {
    jest.clearAllMocks();
    reflector.getAllAndOverride.mockReturnValue(false);
  });

  it("rejects a signed token whose session has been revoked", async () => {
    prisma.session.findFirst.mockResolvedValue(null);

    await expect(guard.canActivate(context)).rejects.toThrow(
      "Access token is invalid or expired"
    );
  });

  it("accepts an active session and restores its principal", async () => {
    prisma.session.findFirst.mockResolvedValue({
      id: "session-1",
      mfaVerifiedAt: new Date()
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect((request as { user?: { sessionId: string } }).user?.sessionId).toBe(
      "session-1"
    );
  });
});
