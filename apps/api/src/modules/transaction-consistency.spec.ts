/* eslint-disable @typescript-eslint/require-await */
import type { PrismaService } from "../shared/prisma/prisma.service";
import type { AuditService } from "./audit/audit.service";
import { OrganizationService } from "./organization/organization.service";
import type { StorageService } from "../shared/storage/storage.service";
import type { MalwareScanService } from "../shared/storage/malware-scan.service";
import { OutboxService } from "../shared/outbox/outbox.service";
import { WorkService } from "./work/work.service";

const principal = {
  userId: "user-1",
  tenantId: "tenant-1",
  membershipId: "member-1",
  sessionId: "session-1",
  email: "owner@example.test",
  permissions: ["tenant.manage", "work.approve"],
  mfaVerified: true
};

describe("transaction consistency", () => {
  it("rolls back the primary mutation when audit persistence fails", async () => {
    let tenant = {
      id: "tenant-1",
      name: "Before",
      legalName: null,
      timezone: "Asia/Jakarta",
      locale: "id-ID"
    };
    const tx = {
      tenant: {
        update: jest.fn(async ({ data }: { data: { name?: string } }) => {
          tenant = { ...tenant, ...data };
          return tenant;
        })
      }
    };
    const prisma = {
      tenant: {
        findUniqueOrThrow: jest.fn(async () => ({ ...tenant }))
      },
      $transaction: jest.fn(async (callback: (database: typeof tx) => unknown) => {
        const before = { ...tenant };
        try {
          return await callback(tx);
        } catch (error) {
          tenant = before;
          throw error;
        }
      })
    };
    const service = new OrganizationService(
      prisma as unknown as PrismaService,
      {
        record: jest.fn(async () => {
          throw new Error("audit insert failed");
        })
      } as unknown as AuditService
    );

    await expect(
      service.updateTenant(principal, { name: "After" }, {})
    ).rejects.toThrow("audit insert failed");
    expect(tenant.name).toBe("Before");
  });

  it("rolls back a work mutation when activity persistence fails", async () => {
    const before = {
      id: "work-1",
      tenantId: "tenant-1",
      number: "REQ-2026-00001",
      title: "Request",
      status: "SUBMITTED",
      priority: "NORMAL",
      createdById: "member-creator",
      assignedToId: null,
      reviewedById: null,
      templateId: null,
      workflowStep: 1,
      workflowSnapshot: null,
      slaDueAt: null,
      breachNotifiedAt: null,
      submittedAt: new Date(),
      reviewedAt: null,
      dueAt: null,
      updatedAt: new Date()
    };
    let assignedToId: string | null = null;
    const tx = {
      workItem: {
        updateMany: jest.fn(async () => {
          assignedToId = "member-executor";
          return { count: 1 };
        }),
        findUniqueOrThrow: jest.fn()
      },
      workItemActivity: {
        create: jest.fn(async () => {
          throw new Error("activity insert failed");
        })
      }
    };
    const prisma = {
      workItem: {
        findFirst: jest.fn(async () => ({ ...before, assignedToId }))
      },
      membership: {
        findFirst: jest.fn(async () => ({ id: "member-executor" }))
      },
      $transaction: jest.fn(async (callback: (database: typeof tx) => unknown) => {
        const previous = assignedToId;
        try {
          return await callback(tx);
        } catch (error) {
          assignedToId = previous;
          throw error;
        }
      })
    };
    const service = new WorkService(
      prisma as unknown as PrismaService,
      { record: jest.fn() } as unknown as AuditService,
      {} as StorageService,
      {} as MalwareScanService
    );

    await expect(
      service.assign(
        principal,
        "work-1",
        { membershipId: "member-executor" },
        {}
      )
    ).rejects.toThrow("activity insert failed");
    expect(assignedToId).toBeNull();
  });

  it("does not retain an outbox record when its transaction fails", async () => {
    const committed: string[] = [];
    const prisma = {
      $transaction: jest.fn(async (callback: (tx: {
        outboxEvent: {
          create: (input: {
            data: { idempotencyKey: string };
          }) => Promise<void>;
        };
      }) => unknown) => {
        const pending: string[] = [];
        const tx = {
          outboxEvent: {
            create: jest.fn(async ({ data }: { data: { idempotencyKey: string } }) => {
              pending.push(data.idempotencyKey);
            })
          }
        };
        try {
          const result = await callback(tx);
          committed.push(...pending);
          return result;
        } catch (error) {
          pending.length = 0;
          throw error;
        }
      })
    };
    const outbox = new OutboxService(prisma as unknown as PrismaService);

    await expect(
      prisma.$transaction(async (tx) => {
        await outbox.enqueue(
          {
            tenantId: "tenant-1",
            type: "test.event",
            payload: { value: 1 },
            idempotencyKey: "event-1"
          },
          tx as never
        );
        throw new Error("primary mutation failed");
      })
    ).rejects.toThrow("primary mutation failed");
    expect(committed).toHaveLength(0);

    await prisma.$transaction((tx) =>
      outbox.enqueue(
        {
          tenantId: "tenant-1",
          type: "test.event",
          payload: { value: 2 },
          idempotencyKey: "event-2"
        },
        tx as never
      )
    );
    expect(committed).toEqual(["event-2"]);
  });
});
