import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { MembershipStatus, TenantStatus } from "@prisma/client";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { IS_PUBLIC_KEY } from "./public.decorator";
import type {
  AuthenticatedPrincipal,
  AuthenticatedRequest
} from "../request-context";

type AccessTokenPayload = Omit<AuthenticatedPrincipal, "sessionId"> & {
  sub: string;
  sid: string;
  type: "access";
};

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass()
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const authorization = request.headers.authorization;
    const token =
      authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
    if (!token) throw new UnauthorizedException("Access token is required");

    try {
      const payload = await this.jwtService.verifyAsync<AccessTokenPayload>(
        token,
        {
          secret: this.config.getOrThrow<string>("JWT_ACCESS_SECRET")
        }
      );
      if (payload.type !== "access") throw new Error("Invalid token type");

      const session = await this.prisma.session.findFirst({
        where: {
          id: payload.sid,
          userId: payload.sub,
          tenantId: payload.tenantId,
          membershipId: payload.membershipId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
          user: { isActive: true },
          tenant: { status: TenantStatus.ACTIVE },
          membership: { status: MembershipStatus.ACTIVE }
        },
        select: { id: true, mfaVerifiedAt: true }
      });
      if (!session) throw new Error("Session is inactive");

      (request as AuthenticatedRequest).user = {
        userId: payload.sub,
        tenantId: payload.tenantId,
        membershipId: payload.membershipId,
        sessionId: session.id,
        email: payload.email,
        permissions: payload.permissions,
        mfaVerified: Boolean(session.mfaVerifiedAt) && payload.mfaVerified
      };
      return true;
    } catch {
      throw new UnauthorizedException("Access token is invalid or expired");
    }
  }
}
