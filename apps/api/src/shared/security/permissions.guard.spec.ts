import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PermissionsGuard } from "./permissions.guard";

describe("PermissionsGuard", () => {
  const reflector = {
    getAllAndOverride: jest.fn()
  } as unknown as Reflector;
  const guard = new PermissionsGuard(reflector);

  function context(permissions: string[], mfaVerified = true) {
    return {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user: { permissions, mfaVerified } })
      })
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("allows a principal with every required permission", () => {
    jest
      .spyOn(reflector, "getAllAndOverride")
      .mockReturnValue(["user.manage", "role.manage"]);

    expect(
      guard.canActivate(context(["user.manage", "role.manage", "audit.read"]))
    ).toBe(true);
  });

  it("rejects a principal missing any required permission", () => {
    jest
      .spyOn(reflector, "getAllAndOverride")
      .mockReturnValue(["user.manage", "role.manage"]);

    expect(() => guard.canActivate(context(["user.manage"]))).toThrow(
      ForbiddenException
    );
  });

  it("requires MFA for privileged permissions", () => {
    jest
      .spyOn(reflector, "getAllAndOverride")
      .mockReturnValue(["work.approve"]);

    expect(() =>
      guard.canActivate(context(["work.approve"], false))
    ).toThrow("MFA verification is required");
  });
});
