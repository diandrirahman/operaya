import type { PrismaService } from "../../shared/prisma/prisma.service";
import type { OutboxService } from "../../shared/outbox/outbox.service";
import type { AuditService } from "../audit/audit.service";
import { NotificationsService } from "./notifications.service";

describe("NotificationsService overdue claims", () => {
  const prisma = {
    workItem: {
      findMany: jest.fn(),
      updateMany: jest.fn()
    },
    $transaction: jest.fn()
  };
  const audit = { record: jest.fn() };
  const outbox = { enqueue: jest.fn() };
  const service = new NotificationsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    outbox as unknown as OutboxService
  );

  beforeEach(() => {
    jest.clearAllMocks();
    audit.record.mockResolvedValue({});
    outbox.enqueue.mockResolvedValue({});
    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof prisma) => unknown) => callback(prisma)
    );
  });

  it.each([
    "completed concurrently",
    "reassigned concurrently"
  ])("does not queue a request %s", async (title) => {
    const updatedAt = new Date("2026-06-15T00:00:00.000Z");
    prisma.workItem.findMany.mockResolvedValue([
      {
        id: "work-1",
        tenantId: "tenant-1",
        number: "REQ-2026-00001",
        title,
        assignedToId: "member-1",
        createdById: "member-2",
        updatedAt
      }
    ]);
    prisma.workItem.updateMany.mockResolvedValue({ count: 0 });

    await service.createOverdueNotifications();

    expect(prisma.workItem.updateMany).toHaveBeenCalledWith({
      where: {
        id: "work-1",
        tenantId: "tenant-1",
        updatedAt,
        slaDueAt: { lt: expect.any(Date) as Date },
        breachNotifiedAt: null,
        status: {
          in: ["SUBMITTED", "IN_REVIEW", "APPROVED", "IN_PROGRESS"]
        }
      },
      data: { breachNotifiedAt: expect.any(Date) as Date }
    });
    expect(outbox.enqueue).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it("queues an overdue notification only once under concurrent schedulers", async () => {
    const updatedAt = new Date("2026-06-15T00:00:00.000Z");
    const item = {
      id: "work-1",
      tenantId: "tenant-1",
      number: "REQ-2026-00001",
      title: "Overdue request",
      assignedToId: "member-1",
      createdById: "member-2",
      updatedAt
    };
    prisma.workItem.findMany.mockResolvedValue([item]);
    let claimed = false;
    prisma.workItem.updateMany.mockImplementation(async () => {
      if (claimed) return { count: 0 };
      claimed = true;
      await Promise.resolve();
      return { count: 1 };
    });

    await Promise.all([
      service.createOverdueNotifications(),
      service.createOverdueNotifications()
    ]);

    expect(prisma.workItem.updateMany).toHaveBeenCalledTimes(2);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "tenant-1",
        idempotencyKey: "work-overdue:tenant-1:work-1"
      }),
      prisma
    );
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
});
