import { Prisma } from "@prisma/client";
import type { PrismaService } from "../../shared/prisma/prisma.service";
import type { StorageService } from "../../shared/storage/storage.service";
import type { MalwareScanService } from "../../shared/storage/malware-scan.service";
import type { AuditService } from "../audit/audit.service";
import { WorkService } from "./work.service";

const principal = {
  userId: "user-1",
  tenantId: "tenant-1",
  membershipId: "member-1",
  sessionId: "session-1",
  email: "user@example.test",
  permissions: ["work.read", "work.create", "work.update", "work.approve"],
  mfaVerified: true,
};

function workItem<T extends Record<string, unknown>>(overrides: T = {} as T) {
  const base = {
    id: "work-1",
    tenantId: principal.tenantId,
    number: "REQ-2026-00001",
    title: "Secure request",
    status: "DRAFT",
    priority: "NORMAL",
    createdById: principal.membershipId,
    assignedToId: null,
    reviewedById: null,
    templateId: null,
    dueAt: null,
    updatedAt: new Date(),
  };
  return { ...base, ...overrides } as Omit<typeof base, keyof T> & T;
}

describe("WorkService security policy", () => {
  const prisma = {
    $transaction: jest.fn(),
    workItem: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      updateMany: jest.fn(),
    },
    workItemActivity: {
      create: jest.fn(),
    },
    membership: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    workflowTemplate: {
      findFirst: jest.fn(),
    },
    workTask: {
      count: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    workDelegation: {
      updateMany: jest.fn(),
    },
  };
  const malwareScan = { scan: jest.fn() };
  const service = new WorkService(
    prisma as unknown as PrismaService,
    { record: jest.fn() } as unknown as AuditService,
    {
      put: jest.fn(),
      get: jest.fn(),
      remove: jest.fn(),
    } as unknown as StorageService,
    malwareScan as unknown as MalwareScanService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.membership.findFirst.mockResolvedValue({ id: "member-2" });
    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof prisma) => unknown) => callback(prisma),
    );
  });

  it("lists only active members with an active work.execute role", async () => {
    prisma.membership.findMany.mockResolvedValue([]);

    await service.listAssignees(principal);

    expect(prisma.membership.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: principal.tenantId,
        status: "ACTIVE",
        user: { isActive: true },
        roles: {
          some: {
            role: {
              tenantId: principal.tenantId,
              isActive: true,
              permissions: {
                some: { permission: { code: "work.execute" } },
              },
            },
          },
        },
      },
      select: {
        id: true,
        department: true,
        position: true,
        user: { select: { id: true, fullName: true, email: true } },
      },
      orderBy: { user: { fullName: "asc" } },
    });
  });

  it.each([
    ["a user without work.execute", "member-without-permission"],
    ["a suspended membership", "member-suspended"],
    ["a member whose executor role is inactive", "member-inactive-role"],
    ["a cross-tenant membership", "member-other-tenant"],
  ])("rejects %s as executor", async (_case, membershipId) => {
    prisma.workItem.findFirst.mockResolvedValue(
      workItem({
        status: "SUBMITTED",
        createdById: "member-creator",
      }),
    );
    prisma.membership.findFirst.mockResolvedValue(null);

    await expect(
      service.assign(principal, "work-1", { membershipId }, {}),
    ).rejects.toThrow(
      "Assignee must be an active member with work.execute permission",
    );
    expect(prisma.membership.findFirst).toHaveBeenCalledWith({
      where: {
        id: membershipId,
        tenantId: principal.tenantId,
        status: "ACTIVE",
        user: { isActive: true },
        roles: {
          some: {
            role: {
              tenantId: principal.tenantId,
              isActive: true,
              permissions: {
                some: { permission: { code: "work.execute" } },
              },
            },
          },
        },
      },
      select: { id: true },
    });
    expect(prisma.workItem.updateMany).not.toHaveBeenCalled();
  });

  it("accepts an eligible executor", async () => {
    const before = workItem({
      status: "SUBMITTED",
      createdById: "member-creator",
    });
    const assigned = workItem({
      status: "IN_REVIEW",
      createdById: "member-creator",
      assignedToId: "member-executor",
    });
    prisma.workItem.findFirst.mockResolvedValue(before);
    prisma.membership.findFirst.mockResolvedValue({ id: "member-executor" });
    prisma.workItem.updateMany.mockResolvedValue({ count: 1 });
    prisma.workItem.findUniqueOrThrow.mockResolvedValue(assigned);

    await expect(
      service.assign(
        principal,
        "work-1",
        { membershipId: "member-executor" },
        {},
      ),
    ).resolves.toBe(assigned);
    expect(prisma.workItem.updateMany).toHaveBeenCalledWith({
      where: {
        id: "work-1",
        tenantId: principal.tenantId,
        status: "SUBMITTED",
        updatedAt: before.updatedAt,
      },
      data: {
        assignedToId: "member-executor",
        status: "IN_REVIEW",
        workflowStep: 2,
      },
    });
  });

  it("reassigns an approved request after executor eligibility is revoked", async () => {
    const before = workItem({
      status: "APPROVED",
      workflowStep: 3,
      createdById: "member-creator",
      assignedToId: "member-inactive",
      reviewedById: "member-approver",
    });
    const reassigned = workItem({
      status: "APPROVED",
      workflowStep: 3,
      createdById: "member-creator",
      assignedToId: "member-executor",
      reviewedById: "member-approver",
    });
    prisma.workItem.findFirst.mockResolvedValue(before);
    prisma.membership.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "member-executor" });
    prisma.workItem.updateMany.mockResolvedValue({ count: 1 });
    prisma.workItem.findUniqueOrThrow.mockResolvedValue(reassigned);

    await expect(
      service.assign(
        principal,
        "work-1",
        { membershipId: "member-executor" },
        {},
      ),
    ).resolves.toBe(reassigned);
    expect(prisma.workItem.updateMany).toHaveBeenCalledWith({
      where: {
        id: "work-1",
        tenantId: principal.tenantId,
        status: "APPROVED",
        updatedAt: before.updatedAt,
      },
      data: {
        assignedToId: "member-executor",
        status: "APPROVED",
        workflowStep: 3,
      },
    });
  });

  it("does not let a manager replace an eligible active executor", async () => {
    prisma.workItem.findFirst.mockResolvedValue(
      workItem({
        status: "IN_PROGRESS",
        createdById: "member-creator",
        assignedToId: "member-current",
        reviewedById: "member-approver",
      }),
    );
    prisma.membership.findFirst.mockResolvedValue({ id: "member-current" });

    await expect(
      service.assign(
        principal,
        "work-1",
        { membershipId: "member-executor" },
        {},
      ),
    ).rejects.toThrow(
      "Only submitted requests or requests with an ineligible executor can be assigned",
    );
    expect(prisma.workItem.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["request creator", "member-creator", null],
    ["request approver", "member-approver", "member-approver"],
  ])(
    "preserves segregation of duties for the %s",
    async (_case, membershipId, reviewedById) => {
      prisma.workItem.findFirst.mockResolvedValue(
        workItem({
          status: "IN_REVIEW",
          createdById: "member-creator",
          reviewedById,
        }),
      );
      prisma.membership.findFirst.mockResolvedValue({ id: membershipId });

      await expect(
        service.assign(principal, "work-1", { membershipId }, {}),
      ).rejects.toThrow(
        "The request creator or approver cannot be assigned as the executor",
      );
      expect(prisma.workItem.updateMany).not.toHaveBeenCalled();
    },
  );

  it("blocks an assigned executor after eligibility is revoked", async () => {
    prisma.workItem.findFirst.mockResolvedValue(
      workItem({
        status: "APPROVED",
        createdById: "member-creator",
        assignedToId: principal.membershipId,
        reviewedById: "member-approver",
      }),
    );
    prisma.membership.findFirst.mockResolvedValue(null);

    await expect(service.start(principal, "work-1", {})).rejects.toThrow(
      "The assigned executor is no longer eligible to execute work",
    );
    expect(prisma.workItem.updateMany).not.toHaveBeenCalled();
  });

  it("rejects an ineligible task assignee", async () => {
    prisma.workItem.findFirst.mockResolvedValue(
      workItem({
        status: "APPROVED",
        createdById: "member-creator",
        assignedToId: principal.membershipId,
        reviewedById: "member-approver",
      }),
    );
    prisma.membership.findFirst
      .mockResolvedValueOnce({ id: principal.membershipId })
      .mockResolvedValueOnce(null);

    await expect(
      service.createTask(
        principal,
        "work-1",
        { title: "Execution task", assignedToId: "member-ineligible" },
        {},
      ),
    ).rejects.toThrow(
      "Assignee must be an active member with work.execute permission",
    );
  });

  it("rejects an ineligible delegation recipient", async () => {
    prisma.workItem.findFirst.mockResolvedValue(
      workItem({
        status: "IN_PROGRESS",
        createdById: "member-creator",
        assignedToId: principal.membershipId,
        reviewedById: "member-approver",
      }),
    );
    prisma.membership.findFirst
      .mockResolvedValueOnce({ id: principal.membershipId })
      .mockResolvedValueOnce(null);

    await expect(
      service.delegate(
        principal,
        "work-1",
        { membershipId: "member-ineligible" },
        {},
      ),
    ).rejects.toThrow(
      "Assignee must be an active member with work.execute permission",
    );
  });

  it("requires an active default template when none was selected", async () => {
    prisma.workItem.findFirst.mockResolvedValue(workItem());
    prisma.workflowTemplate.findFirst.mockResolvedValue(null);

    await expect(service.submit(principal, "work-1", {})).rejects.toThrow(
      "Workflow template is no longer active",
    );
  });

  it("allows a draft to return to the default-template flow", async () => {
    const before = workItem({ templateId: "template-1" });
    prisma.workItem.findFirst.mockResolvedValue(before);
    prisma.workItem.updateMany.mockResolvedValue({ count: 1 });
    prisma.workItem.findUniqueOrThrow.mockResolvedValue(
      workItem({ templateId: null }),
    );

    await service.update(principal, "work-1", { templateId: null }, {});

    expect(prisma.workflowTemplate.findFirst).not.toHaveBeenCalled();
    expect(prisma.workItem.updateMany).toHaveBeenCalledWith({
      where: {
        id: "work-1",
        tenantId: principal.tenantId,
        status: "DRAFT",
        updatedAt: before.updatedAt,
      },
      data: {
        title: undefined,
        description: undefined,
        priority: undefined,
        dueAt: undefined,
        templateId: null,
      },
    });
  });

  it("allows only the creator to reopen a rejected request", async () => {
    prisma.workItem.findFirst.mockResolvedValue(
      workItem({
        status: "REJECTED",
        createdById: "member-creator",
        assignedToId: "member-executor",
        reviewedById: principal.membershipId,
      }),
    );

    await expect(service.reopen(principal, "work-1", {})).rejects.toThrow(
      "Only the creator can revise this request",
    );
    expect(prisma.workItem.updateMany).not.toHaveBeenCalled();
  });

  it("reopens a rejected request as a clean revision while preserving history", async () => {
    const rejectedActivity = {
      id: "activity-rejected",
      action: "rejected",
      note: "Perjelas kebutuhan operasional",
    };
    const before = workItem({
      status: "REJECTED",
      assignedToId: "member-executor",
      reviewedById: "member-reviewer",
      reviewedAt: new Date("2026-06-12T08:00:00.000Z"),
      submittedAt: new Date("2026-06-12T07:00:00.000Z"),
      workflowStep: 2,
      workflowSnapshot: { templateId: "template-old", version: 1 },
      slaDueAt: new Date("2026-06-13T07:00:00.000Z"),
      breachNotifiedAt: new Date("2026-06-13T08:00:00.000Z"),
      activities: [rejectedActivity],
      comments: [{ id: "comment-1", body: "Historical comment" }],
      attachments: [{ id: "attachment-1", fileName: "evidence.pdf" }],
    });
    const reopened = workItem({
      status: "DRAFT",
      assignedToId: null,
      reviewedById: null,
      reviewedAt: null,
      submittedAt: null,
      workflowStep: 0,
      workflowSnapshot: null,
      slaDueAt: null,
      breachNotifiedAt: null,
      activities: [
        { id: "activity-reopened", action: "reopened" },
        rejectedActivity,
      ],
      comments: before.comments,
      attachments: before.attachments,
      tasks: [{ id: "task-1", status: "CANCELLED" }],
      delegations: [
        { id: "delegation-1", endedAt: new Date("2026-06-13T09:00:00.000Z") },
      ],
    });
    prisma.workItem.findFirst.mockResolvedValue(before);
    prisma.workItem.updateMany.mockResolvedValue({ count: 1 });
    prisma.workTask.updateMany.mockResolvedValue({ count: 1 });
    prisma.workDelegation.updateMany.mockResolvedValue({ count: 1 });
    prisma.workItem.findUniqueOrThrow.mockResolvedValue(reopened);

    await expect(service.reopen(principal, "work-1", {})).resolves.toBe(
      reopened,
    );

    expect(prisma.workItem.updateMany).toHaveBeenCalledWith({
      where: {
        id: "work-1",
        tenantId: principal.tenantId,
        status: "REJECTED",
        updatedAt: before.updatedAt,
      },
      data: {
        status: "DRAFT",
        assignedToId: null,
        reviewedById: null,
        reviewedAt: null,
        submittedAt: null,
        startedAt: null,
        completedAt: null,
        workflowSnapshot: Prisma.DbNull,
        workflowStep: 0,
        slaDueAt: null,
        breachNotifiedAt: null,
      },
    });
    expect(prisma.workTask.updateMany).toHaveBeenCalledWith({
      where: {
        workItemId: "work-1",
        tenantId: principal.tenantId,
        status: { in: ["TODO", "IN_PROGRESS"] },
      },
      data: { status: "CANCELLED", completedAt: null },
    });
    const delegationCalls = prisma.workDelegation.updateMany.mock
      .calls as Array<
      [
        {
          where: {
            workItemId: string;
            tenantId: string;
            endedAt: null;
          };
          data: { endedAt: Date };
        },
      ]
    >;
    const delegationUpdate = delegationCalls[0]?.[0];
    expect(delegationUpdate?.where).toEqual({
      workItemId: "work-1",
      tenantId: principal.tenantId,
      endedAt: null,
    });
    expect(delegationUpdate?.data.endedAt).toBeInstanceOf(Date);
    expect(reopened.activities).toContain(rejectedActivity);
    expect(reopened.comments).toBe(before.comments);
    expect(reopened.attachments).toBe(before.attachments);
  });

  it("lets the creator edit all revision fields and clear the target date", async () => {
    const before = workItem({
      status: "DRAFT",
      title: "Old title",
      description: "Old description",
      priority: "NORMAL",
      dueAt: new Date("2026-06-20T00:00:00.000Z"),
    });
    prisma.workItem.findFirst.mockResolvedValue(before);
    prisma.workflowTemplate.findFirst.mockResolvedValue({
      id: "template-new",
    });
    prisma.workItem.updateMany.mockResolvedValue({ count: 1 });
    prisma.workItem.findUniqueOrThrow.mockResolvedValue(
      workItem({
        title: "Revised title",
        description: "Revised description",
        priority: "URGENT",
        templateId: "template-new",
        dueAt: null,
      }),
    );

    await service.update(
      principal,
      "work-1",
      {
        title: "Revised title",
        description: "Revised description",
        priority: "URGENT",
        templateId: "template-new",
        dueAt: null,
      },
      {},
    );

    expect(prisma.workItem.updateMany).toHaveBeenCalledWith({
      where: {
        id: "work-1",
        tenantId: principal.tenantId,
        status: "DRAFT",
        updatedAt: before.updatedAt,
      },
      data: {
        title: "Revised title",
        description: "Revised description",
        priority: "URGENT",
        dueAt: null,
        templateId: "template-new",
      },
    });
  });

  it("creates a fresh workflow snapshot and SLA when a revision is resubmitted", async () => {
    const before = workItem({
      status: "DRAFT",
      templateId: "template-new",
      workflowStep: 0,
      workflowSnapshot: null,
      slaDueAt: null,
    });
    prisma.workItem.findFirst.mockResolvedValue(before);
    prisma.workflowTemplate.findFirst.mockResolvedValue({
      id: "template-new",
      code: "revised-flow",
      name: "Revised flow",
      version: 3,
      slaHours: 48,
      steps: ["Pengajuan", "Review", "Persetujuan", "Pelaksanaan"],
    });
    prisma.workItem.updateMany.mockResolvedValue({ count: 1 });
    prisma.workItem.findUniqueOrThrow.mockResolvedValue(
      workItem({ status: "SUBMITTED", workflowStep: 1 }),
    );

    await service.submit(principal, "work-1", {});

    const workItemUpdateCalls = prisma.workItem.updateMany.mock.calls as Array<
      [
        {
          data: {
            status: string;
            submittedAt: Date;
            slaDueAt: Date;
            breachNotifiedAt: null;
            workflowStep: number;
            templateId: string;
            workflowSnapshot: object;
          };
        },
      ]
    >;
    const update = workItemUpdateCalls.at(-1)?.[0];
    expect(update?.data.status).toBe("SUBMITTED");
    expect(update?.data.submittedAt).toBeInstanceOf(Date);
    expect(update?.data.slaDueAt).toBeInstanceOf(Date);
    expect(update?.data.breachNotifiedAt).toBeNull();
    expect(update?.data.workflowStep).toBe(1);
    expect(update?.data.templateId).toBe("template-new");
    expect(update?.data.workflowSnapshot).toEqual({
      templateId: "template-new",
      code: "revised-flow",
      name: "Revised flow",
      version: 3,
      slaHours: 48,
      steps: ["Pengajuan", "Review", "Persetujuan", "Pelaksanaan"],
    });
    if (!update) throw new Error("Expected the revision submit update");
    expect(
      update.data.slaDueAt.getTime() - update.data.submittedAt.getTime(),
    ).toBe(48 * 60 * 60 * 1000);
  });

  it("does not grant access from reviewer or task assignments of an old cycle", async () => {
    const formerParticipant = {
      ...principal,
      membershipId: "member-former",
      permissions: ["work.read", "work.execute"],
      mfaVerified: true,
    };
    prisma.workItem.findMany.mockResolvedValue([]);

    await service.list(formerParticipant);

    expect(prisma.workItem.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: principal.tenantId,
        OR: [
          { createdById: "member-former" },
          { assignedToId: "member-former" },
          { reviewedById: "member-former" },
          {
            AND: [
              { status: { in: ["APPROVED", "IN_PROGRESS"] } },
              {
                tasks: {
                  some: {
                    assignedToId: "member-former",
                    status: { in: ["TODO", "IN_PROGRESS"] },
                  },
                },
              },
            ],
          },
        ],
      },
      include: {
        createdBy: {
          select: {
            id: true,
            department: true,
            position: true,
            user: { select: { id: true, fullName: true, email: true } },
          },
        },
        assignedTo: {
          select: {
            id: true,
            department: true,
            position: true,
            user: { select: { id: true, fullName: true, email: true } },
          },
        },
        _count: { select: { tasks: true, comments: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("rejects self-approval by the request creator", async () => {
    prisma.workItem.findFirst.mockResolvedValue(
      workItem({
        status: "IN_REVIEW",
        assignedToId: "member-2",
        templateId: "template-1",
      }),
    );

    await expect(service.approve(principal, "work-1", {}, {})).rejects.toThrow(
      "The requester or executor cannot approve or reject this request",
    );
  });

  it("rejects completion while a task remains open", async () => {
    prisma.workItem.findFirst.mockResolvedValue(
      workItem({
        status: "IN_PROGRESS",
        createdById: "member-3",
        assignedToId: principal.membershipId,
        reviewedById: "member-2",
      }),
    );
    prisma.workTask.count.mockResolvedValue(1);

    await expect(service.complete(principal, "work-1", {})).rejects.toThrow(
      "All tasks must be done or cancelled before completion",
    );
  });

  it("rejects an executable disguised as a PDF", async () => {
    prisma.workItem.findFirst.mockResolvedValue(workItem());
    const file = {
      originalname: "invoice.pdf",
      mimetype: "application/pdf",
      size: 4,
      buffer: Buffer.from("MZ00"),
    } as Express.Multer.File;

    await expect(service.attach(principal, "work-1", file, {})).rejects.toThrow(
      "Only validated PDF",
    );
    expect(malwareScan.scan).not.toHaveBeenCalled();
  });
});
