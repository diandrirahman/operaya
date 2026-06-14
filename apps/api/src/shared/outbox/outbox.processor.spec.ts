/* eslint-disable @typescript-eslint/require-await */
import { OutboxStatus } from "@prisma/client";
import type { EmailService } from "../email/email.service";
import type { PrismaService } from "../prisma/prisma.service";
import { OutboxProcessor } from "./outbox.processor";
import { OUTBOX_EVENT } from "./outbox.types";

type StoredEvent = {
  id: string;
  tenantId: string | null;
  type: string;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attemptCount: number;
  nextAttemptAt: Date;
  lockedAt: Date | null;
  processedAt: Date | null;
  lastError: string | null;
  idempotencyKey: string;
  createdAt: Date;
};

function createHarness() {
  const token = "invitation-token";
  const event: StoredEvent = {
    id: "event-1",
    tenantId: "tenant-1",
    type: OUTBOX_EVENT.INVITATION_EMAIL,
    payload: {
      invitationId: "invitation-1",
      email: "member@example.test",
      fullName: "Member",
      tenantName: "Tenant One",
      token,
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    },
    status: OutboxStatus.PENDING,
    attemptCount: 0,
    nextAttemptAt: new Date(0),
    lockedAt: null,
    processedAt: null,
    lastError: null,
    idempotencyKey: "invitation-email:1",
    createdAt: new Date()
  };

  const matchesTenant = (tenantId: string | null) =>
    event.tenantId === tenantId;
  const prisma = {
    outboxEvent: {
      findMany: jest.fn(),
      findFirstOrThrow: jest.fn(
        async ({ where }: { where: { id: string; tenantId: string | null } }) => {
          if (where.id !== event.id || !matchesTenant(where.tenantId)) {
            throw new Error("not found");
          }
          return { ...event };
        }
      ),
      updateMany: jest.fn(
        async ({
          where,
          data
        }: {
          where: {
            id: string;
            tenantId: string | null;
            status?: OutboxStatus;
            lockedAt?: Date;
          };
          data: Record<string, unknown>;
        }) => {
          if (where.id !== event.id || !matchesTenant(where.tenantId)) {
            return { count: 0 };
          }
          if (where.status && event.status !== where.status) {
            return { count: 0 };
          }
          if (where.lockedAt && event.lockedAt?.getTime() !== where.lockedAt.getTime()) {
            return { count: 0 };
          }
          if (
            event.status === OutboxStatus.PROCESSED ||
            event.nextAttemptAt > new Date()
          ) {
            return { count: 0 };
          }
          if (data.attemptCount) event.attemptCount += 1;
          Object.assign(event, {
            ...data,
            attemptCount: event.attemptCount
          });
          return { count: 1 };
        }
      )
    },
    invitation: {
      findFirst: jest.fn(async () => ({ id: "invitation-1" }))
    },
    passwordResetToken: { findFirst: jest.fn() },
    membership: { findFirst: jest.fn() },
    workItem: { findFirst: jest.fn() },
    notification: { upsert: jest.fn() }
  };
  const email = {
    sendInvitation: jest.fn(async () => ({})),
    sendPasswordReset: jest.fn()
  };
  const processor = new OutboxProcessor(
    prisma as unknown as PrismaService,
    email as unknown as EmailService
  );
  return { event, email, processor };
}

describe("OutboxProcessor", () => {
  it("does not execute a processed event twice", async () => {
    const { event, email, processor } = createHarness();

    await expect(processor.process(event.id, event.tenantId)).resolves.toBe(true);
    await expect(processor.process(event.id, event.tenantId)).resolves.toBe(false);

    expect(email.sendInvitation).toHaveBeenCalledTimes(1);
    expect(event.status).toBe(OutboxStatus.PROCESSED);
    expect(event.attemptCount).toBe(1);
  });

  it("marks failures and retries a due event", async () => {
    const { event, email, processor } = createHarness();
    email.sendInvitation
      .mockRejectedValueOnce(new Error("SMTP unavailable"))
      .mockResolvedValueOnce({});

    await expect(processor.process(event.id, event.tenantId)).resolves.toBe(false);
    expect(event.status).toBe(OutboxStatus.FAILED);
    expect(event.lastError).toBe("SMTP unavailable");
    expect(event.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    event.nextAttemptAt = new Date(0);
    await expect(processor.process(event.id, event.tenantId)).resolves.toBe(true);
    expect(event.status).toBe(OutboxStatus.PROCESSED);
    expect(event.attemptCount).toBe(2);
    expect(email.sendInvitation).toHaveBeenCalledTimes(2);
  });

  it("does not claim an event through the wrong tenant", async () => {
    const { event, email, processor } = createHarness();

    await expect(processor.process(event.id, "tenant-2")).resolves.toBe(false);

    expect(email.sendInvitation).not.toHaveBeenCalled();
    expect(event.status).toBe(OutboxStatus.PENDING);
    expect(event.attemptCount).toBe(0);
  });
});
