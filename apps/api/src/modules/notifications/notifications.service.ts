import { Injectable } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import type {
  AuthenticatedPrincipal,
  RequestMetadata
} from "../../shared/request-context";
import { OutboxService } from "../../shared/outbox/outbox.service";
import { OUTBOX_EVENT } from "../../shared/outbox/outbox.types";
import { PrismaService } from "../../shared/prisma/prisma.service";
import { AuditService } from "../audit/audit.service";

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService
  ) {}

  list(principal: AuthenticatedPrincipal) {
    return this.prisma.notification.findMany({
      where: {
        tenantId: principal.tenantId,
        membershipId: principal.membershipId
      },
      orderBy: { createdAt: "desc" },
      take: 50
    });
  }

  async read(
    principal: AuthenticatedPrincipal,
    id: string,
    metadata: RequestMetadata
  ) {
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.notification.updateMany({
        where: {
          id,
          tenantId: principal.tenantId,
          membershipId: principal.membershipId,
          readAt: null
        },
        data: { readAt: new Date() }
      });
      if (updated.count !== 1) return;
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "notification.read",
          entityType: "Notification",
          entityId: id,
          ...metadata
        },
        tx
      );
    });
    return { success: true };
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async createOverdueNotifications() {
    const now = new Date();
    const overdue = await this.prisma.workItem.findMany({
      where: {
        slaDueAt: { lt: now },
        breachNotifiedAt: null,
        status: {
          in: ["SUBMITTED", "IN_REVIEW", "APPROVED", "IN_PROGRESS"]
        }
      },
      select: {
        id: true,
        tenantId: true,
        number: true,
        title: true,
        assignedToId: true,
        createdById: true,
        updatedAt: true
      },
      take: 100
    });
    for (const item of overdue) {
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.workItem.updateMany({
          where: {
            id: item.id,
            tenantId: item.tenantId,
            updatedAt: item.updatedAt,
            slaDueAt: { lt: now },
            breachNotifiedAt: null,
            status: {
              in: ["SUBMITTED", "IN_REVIEW", "APPROVED", "IN_PROGRESS"]
            }
          },
          data: { breachNotifiedAt: now }
        });
        if (claimed.count !== 1) return;
        await this.outbox.enqueue(
          {
            tenantId: item.tenantId,
            type: OUTBOX_EVENT.NOTIFICATION_CREATE,
            payload: {
              membershipId: item.assignedToId ?? item.createdById,
              type: "WORK_OVERDUE",
              title: `${item.number} melewati SLA`,
              message: item.title,
              entityType: "WorkItem",
              entityId: item.id
            },
            idempotencyKey: `work-overdue:${item.tenantId}:${item.id}`
          },
          tx
        );
        await this.audit.record(
          {
            tenantId: item.tenantId,
            action: "notification.overdue_queued",
            entityType: "WorkItem",
            entityId: item.id,
            after: {
              membershipId: item.assignedToId ?? item.createdById
            }
          },
          tx
        );
      });
    }
  }
}
