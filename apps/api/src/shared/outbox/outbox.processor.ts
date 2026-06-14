import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { OutboxStatus, Prisma } from "@prisma/client";
import { createHash } from "crypto";
import { EmailService } from "../email/email.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  OUTBOX_EVENT,
  type InvitationEmailPayload,
  type NotificationCreatePayload,
  type PasswordResetEmailPayload
} from "./outbox.types";

const MAX_ATTEMPTS = 5;
const PROCESSING_LEASE_MS = 5 * 60 * 1000;

@Injectable()
export class OutboxProcessor {
  private readonly logger = new Logger(OutboxProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService
  ) {}

  @Cron(CronExpression.EVERY_10_SECONDS)
  async processPending() {
    const events = await this.prisma.outboxEvent.findMany({
      where: {
        attemptCount: { lt: MAX_ATTEMPTS },
        OR: [
          {
            status: { in: [OutboxStatus.PENDING, OutboxStatus.FAILED] },
            nextAttemptAt: { lte: new Date() }
          },
          {
            status: OutboxStatus.PROCESSING,
            lockedAt: {
              lte: new Date(Date.now() - PROCESSING_LEASE_MS)
            }
          }
        ]
      },
      select: { id: true, tenantId: true },
      orderBy: { createdAt: "asc" },
      take: 50
    });

    await Promise.allSettled(
      events.map((event) => this.process(event.id, event.tenantId))
    );
  }

  async process(eventId: string, tenantId: string | null) {
    const lockedAt = new Date();
    const claimed = await this.prisma.outboxEvent.updateMany({
      where: {
        id: eventId,
        tenantId,
        attemptCount: { lt: MAX_ATTEMPTS },
        OR: [
          {
            status: { in: [OutboxStatus.PENDING, OutboxStatus.FAILED] },
            nextAttemptAt: { lte: lockedAt }
          },
          {
            status: OutboxStatus.PROCESSING,
            lockedAt: {
              lte: new Date(lockedAt.getTime() - PROCESSING_LEASE_MS)
            }
          }
        ]
      },
      data: {
        status: OutboxStatus.PROCESSING,
        attemptCount: { increment: 1 },
        lockedAt,
        lastError: null
      }
    });
    if (claimed.count !== 1) return false;

    const event = await this.prisma.outboxEvent.findFirstOrThrow({
      where: { id: eventId, tenantId }
    });

    try {
      await this.dispatch(event);
      await this.prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          tenantId,
          status: OutboxStatus.PROCESSING,
          lockedAt
        },
        data: {
          status: OutboxStatus.PROCESSED,
          processedAt: new Date(),
          lockedAt: null,
          lastError: null
        }
      });
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message.slice(0, 2000) : "Unknown error";
      const retryAt = new Date(
        Date.now() + Math.min(60, 2 ** event.attemptCount) * 60 * 1000
      );
      await this.prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          tenantId,
          status: OutboxStatus.PROCESSING,
          lockedAt
        },
        data: {
          status: OutboxStatus.FAILED,
          nextAttemptAt: retryAt,
          lockedAt: null,
          lastError: message
        }
      });
      this.logger.warn(`Outbox event ${event.id} failed: ${message}`);
      return false;
    }
  }

  private async dispatch(event: {
    id: string;
    tenantId: string | null;
    type: string;
    payload: Prisma.JsonValue;
    idempotencyKey: string;
    attemptCount: number;
  }) {
    switch (event.type) {
      case OUTBOX_EVENT.PASSWORD_RESET_EMAIL:
        return this.sendPasswordReset(
          event,
          event.payload as unknown as PasswordResetEmailPayload
        );
      case OUTBOX_EVENT.INVITATION_EMAIL:
        return this.sendInvitation(
          event,
          event.payload as unknown as InvitationEmailPayload
        );
      case OUTBOX_EVENT.NOTIFICATION_CREATE:
        return this.createNotification(
          event,
          event.payload as unknown as NotificationCreatePayload
        );
      default:
        throw new Error(`Unsupported outbox event type: ${event.type}`);
    }
  }

  private async sendPasswordReset(
    event: { idempotencyKey: string },
    payload: PasswordResetEmailPayload
  ) {
    const record = await this.prisma.passwordResetToken.findFirst({
      where: {
        userId: payload.userId,
        tokenHash: this.hashToken(payload.token),
        usedAt: null,
        expiresAt: { gt: new Date() },
        user: { email: payload.email, isActive: true }
      }
    });
    if (!record) return;
    await this.email.sendPasswordReset(
      payload.email,
      payload.token,
      event.idempotencyKey
    );
  }

  private async sendInvitation(
    event: {
      tenantId: string | null;
      idempotencyKey: string;
    },
    payload: InvitationEmailPayload
  ) {
    if (!event.tenantId) throw new Error("Invitation event requires a tenant");
    const invitation = await this.prisma.invitation.findFirst({
      where: {
        id: payload.invitationId,
        tenantId: event.tenantId,
        email: payload.email,
        tokenHash: this.hashToken(payload.token),
        active: true,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() }
      }
    });
    if (!invitation) return;
    await this.email.sendInvitation(
      {
        email: payload.email,
        fullName: payload.fullName,
        tenantName: payload.tenantName,
        token: payload.token,
        expiresAt: new Date(payload.expiresAt)
      },
      event.idempotencyKey
    );
  }

  private async createNotification(
    event: { id: string; tenantId: string | null },
    payload: NotificationCreatePayload
  ) {
    if (!event.tenantId) {
      throw new Error("Notification event requires a tenant");
    }
    const membership = await this.prisma.membership.findFirst({
      where: { id: payload.membershipId, tenantId: event.tenantId },
      select: { id: true }
    });
    if (!membership) throw new Error("Notification membership tenant mismatch");
    if (payload.entityType === "WorkItem" && payload.entityId) {
      const workItem = await this.prisma.workItem.findFirst({
        where: { id: payload.entityId, tenantId: event.tenantId },
        select: { id: true }
      });
      if (!workItem) throw new Error("Notification entity tenant mismatch");
    }
    await this.prisma.notification.upsert({
      where: { sourceOutboxId: event.id },
      update: {},
      create: {
        tenantId: event.tenantId,
        membershipId: payload.membershipId,
        type: payload.type,
        title: payload.title,
        message: payload.message,
        entityType: payload.entityType,
        entityId: payload.entityId,
        sourceOutboxId: event.id
      }
    });
  }

  private hashToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
  }
}
