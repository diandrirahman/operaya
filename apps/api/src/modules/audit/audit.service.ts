import { Injectable } from "@nestjs/common";
import { Prisma, PrismaClient } from "@prisma/client";
import type { AuthenticatedPrincipal, RequestMetadata } from "../../shared/request-context";
import { PrismaService } from "../../shared/prisma/prisma.service";

type DatabaseClient = PrismaService | Prisma.TransactionClient | PrismaClient;

type AuditInput = RequestMetadata & {
  tenantId: string;
  actorId?: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
};

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  record(input: AuditInput, database: DatabaseClient = this.prisma) {
    return database.auditLog.create({
      data: {
        tenantId: input.tenantId,
        actorId: input.actorId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        before: input.before,
        after: input.after,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent
      }
    });
  }

  async list(principal: AuthenticatedPrincipal, limit = 50) {
    const safeLimit = Number.isFinite(limit)
      ? Math.max(1, Math.min(Math.trunc(limit), 100))
      : 50;
    const logs = await this.prisma.auditLog.findMany({
      where: { tenantId: principal.tenantId },
      orderBy: { createdAt: "desc" },
      take: safeLimit,
      include: { actor: { select: { id: true, email: true, fullName: true } } }
    });
    return logs.map((log) => ({ ...log, id: log.id.toString() }));
  }
}
