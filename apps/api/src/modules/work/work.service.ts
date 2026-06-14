import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  MembershipStatus,
  Prisma,
  WorkItemStatus,
  WorkTaskStatus,
} from "@prisma/client";
import type {
  AuthenticatedPrincipal,
  RequestMetadata,
} from "../../shared/request-context";
import { PrismaService } from "../../shared/prisma/prisma.service";
import { StorageService } from "../../shared/storage/storage.service";
import { MalwareScanService } from "../../shared/storage/malware-scan.service";
import { AuditService } from "../audit/audit.service";
import { AssignWorkItemDto } from "./dto/assign-work-item.dto";
import { CreateCommentDto } from "./dto/create-comment.dto";
import { CreateTaskDto } from "./dto/create-task.dto";
import { CreateWorkItemDto } from "./dto/create-work-item.dto";
import { CreateWorkflowTemplateDto } from "./dto/create-workflow-template.dto";
import { DelegateWorkItemDto } from "./dto/delegate-work-item.dto";
import { UpdateTaskDto } from "./dto/update-task.dto";
import { UpdateWorkItemDto } from "./dto/update-work-item.dto";
import { WorkNoteDto } from "./dto/work-note.dto";
import { calculateSlaDueAt, canTransition } from "./work-policy";

const memberSummary = {
  id: true,
  department: true,
  position: true,
  user: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.MembershipSelect;

const workItemInclude = {
  createdBy: { select: memberSummary },
  assignedTo: { select: memberSummary },
  reviewedBy: { select: memberSummary },
  tasks: {
    include: { assignedTo: { select: memberSummary } },
    orderBy: { createdAt: "asc" as const },
  },
  comments: {
    include: { author: { select: memberSummary } },
    orderBy: { createdAt: "asc" as const },
  },
  activities: {
    include: { actor: { select: memberSummary } },
    orderBy: { createdAt: "desc" as const },
  },
  template: true,
  delegations: {
    include: {
      fromMember: { select: memberSummary },
      toMember: { select: memberSummary },
    },
    orderBy: { delegatedAt: "desc" as const },
  },
  attachments: {
    include: { uploadedBy: { select: memberSummary } },
    orderBy: { createdAt: "desc" as const },
  },
} satisfies Prisma.WorkItemInclude;

type WorkItemWithDetails = Prisma.WorkItemGetPayload<{
  include: typeof workItemInclude;
}>;

type DatabaseClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class WorkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly malwareScan: MalwareScanService,
  ) {}

  listTemplates(principal: AuthenticatedPrincipal) {
    return this.prisma.workflowTemplate.findMany({
      where: { tenantId: principal.tenantId, isActive: true },
      orderBy: { name: "asc" },
    });
  }

  async createTemplate(
    principal: AuthenticatedPrincipal,
    dto: CreateWorkflowTemplateDto,
    metadata: RequestMetadata,
  ) {
    const steps = dto.steps.map((step) => step.trim());
    if (steps.some((step) => !step)) {
      throw new BadRequestException("Workflow steps cannot be empty");
    }
    return this.prisma.$transaction(async (tx) => {
      const template = await tx.workflowTemplate.create({
        data: { ...dto, steps, tenantId: principal.tenantId },
      });
      await this.audit.record(
        {
          tenantId: principal.tenantId,
          actorId: principal.userId,
          action: "workflow.template.created",
          entityType: "WorkflowTemplate",
          entityId: template.id,
          after: { code: template.code, slaHours: template.slaHours },
          ...metadata,
        },
        tx,
      );
      return template;
    });
  }

  list(principal: AuthenticatedPrincipal) {
    return this.prisma.workItem.findMany({
      where: this.accessibleWhere(principal),
      include: {
        createdBy: { select: memberSummary },
        assignedTo: { select: memberSummary },
        _count: { select: { tasks: true, comments: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async get(principal: AuthenticatedPrincipal, workItemId: string) {
    const item = await this.prisma.workItem.findFirst({
      where: { ...this.accessibleWhere(principal), id: workItemId },
      include: workItemInclude,
    });
    if (!item) throw new NotFoundException("Work item not found");
    return item;
  }

  listAssignees(principal: AuthenticatedPrincipal) {
    return this.prisma.membership.findMany({
      where: this.eligibleExecutorWhere(principal.tenantId),
      select: memberSummary,
      orderBy: { user: { fullName: "asc" } },
    });
  }

  async create(
    principal: AuthenticatedPrincipal,
    dto: CreateWorkItemDto,
    metadata: RequestMetadata,
  ) {
    const template = dto.templateId
      ? await this.prisma.workflowTemplate.findFirst({
          where: {
            id: dto.templateId,
            tenantId: principal.tenantId,
            isActive: true,
          },
        })
      : null;
    if (dto.templateId && !template) {
      throw new BadRequestException("Workflow template is invalid");
    }
    return this.prisma.$transaction(async (tx) => {
      const number = await this.nextNumber(tx, principal.tenantId);
      const item = await tx.workItem.create({
        data: {
          tenantId: principal.tenantId,
          number,
          title: dto.title,
          description: dto.description,
          templateId: template?.id,
          priority: dto.priority,
          dueAt: dto.dueAt ? new Date(dto.dueAt) : undefined,
          createdById: principal.membershipId,
          activities: {
            create: {
              tenantId: principal.tenantId,
              actorId: principal.membershipId,
              action: "created",
              toStatus: WorkItemStatus.DRAFT,
            },
          },
        },
        include: workItemInclude,
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        item.id,
        "work.created",
        undefined,
        this.snapshot(item),
      );
      return item;
    });
  }

  async update(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    dto: UpdateWorkItemDto,
    metadata: RequestMetadata,
  ) {
    const before = await this.getForTenant(principal, workItemId);
    if (before.status !== WorkItemStatus.DRAFT) {
      throw new BadRequestException("Only draft requests can be edited");
    }
    if (before.createdById !== principal.membershipId) {
      throw new ForbiddenException("Only the creator can edit this draft");
    }
    const templateWasProvided = dto.templateId !== undefined;
    const template = dto.templateId
      ? await this.findActiveTemplate(principal.tenantId, dto.templateId)
      : null;
    if (dto.templateId && !template) {
      throw new BadRequestException("Workflow template is invalid");
    }
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.workItem.updateMany({
        where: {
          id: workItemId,
          tenantId: principal.tenantId,
          status: WorkItemStatus.DRAFT,
          updatedAt: before.updatedAt,
        },
        data: {
          title: dto.title,
          description: dto.description,
          priority: dto.priority,
          dueAt:
            dto.dueAt === null
              ? null
              : dto.dueAt
                ? new Date(dto.dueAt)
                : undefined,
          templateId: templateWasProvided ? (template?.id ?? null) : undefined,
        },
      });
      this.assertClaimed(claimed.count);
      const item = await tx.workItem.findUniqueOrThrow({
        where: { id: workItemId },
        include: workItemInclude,
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        item.id,
        "work.updated",
        this.snapshot(before),
        this.snapshot(item),
      );
      return item;
    });
  }

  async submit(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    metadata: RequestMetadata,
  ) {
    const before = await this.getForTenant(principal, workItemId);
    if (before.createdById !== principal.membershipId) {
      throw new ForbiddenException("You can only submit your own request");
    }
    const template = before.templateId
      ? await this.findActiveTemplate(principal.tenantId, before.templateId)
      : await this.findDefaultTemplate(principal.tenantId);
    if (!template) {
      throw new BadRequestException("Workflow template is no longer active");
    }
    const steps = this.parseTemplateSteps(template.steps);
    const submittedAt = new Date();
    return this.transition(
      principal,
      workItemId,
      WorkItemStatus.SUBMITTED,
      "submitted",
      metadata,
      undefined,
      {
        submittedAt,
        slaDueAt: calculateSlaDueAt(submittedAt, template.slaHours),
        breachNotifiedAt: null,
        workflowStep: 1,
        templateId: template.id,
        workflowSnapshot: {
          templateId: template.id,
          code: template.code,
          name: template.name,
          version: template.version,
          slaHours: template.slaHours,
          steps,
        },
      },
      before,
    );
  }

  async assign(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    dto: AssignWorkItemDto,
    metadata: RequestMetadata,
  ) {
    const before = await this.getForTenant(principal, workItemId);
    const isAssignmentStage =
      before.status !== WorkItemStatus.SUBMITTED &&
      before.status !== WorkItemStatus.IN_REVIEW;
    const isRecoveryStage =
      before.status === WorkItemStatus.APPROVED ||
      before.status === WorkItemStatus.IN_PROGRESS;
    const currentExecutorEligible =
      isRecoveryStage && before.assignedToId
        ? await this.isEligibleExecutor(principal.tenantId, before.assignedToId)
        : true;
    if (isAssignmentStage && (!isRecoveryStage || currentExecutorEligible)) {
      throw new BadRequestException(
        "Only submitted requests or requests with an ineligible executor can be assigned",
      );
    }
    await this.assertEligibleExecutor(principal.tenantId, dto.membershipId);
    if (
      dto.membershipId === before.createdById ||
      dto.membershipId === before.reviewedById
    ) {
      throw new BadRequestException(
        "The request creator or approver cannot be assigned as the executor",
      );
    }
    const resumesExecution = isRecoveryStage && !currentExecutorEligible;
    const nextStatus = resumesExecution
      ? before.status
      : WorkItemStatus.IN_REVIEW;
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.workItem.updateMany({
        where: {
          id: workItemId,
          tenantId: principal.tenantId,
          status: before.status,
          updatedAt: before.updatedAt,
        },
        data: {
          assignedToId: dto.membershipId,
          status: nextStatus,
          workflowStep: resumesExecution ? before.workflowStep : 2,
        },
      });
      this.assertClaimed(claimed.count);
      await tx.workItemActivity.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          actorId: principal.membershipId,
          action: "assigned",
          fromStatus: before.status,
          toStatus: nextStatus,
          note: dto.membershipId,
        },
      });
      const item = await tx.workItem.findUniqueOrThrow({
        where: { id: workItemId },
        include: workItemInclude,
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        item.id,
        "work.assigned",
        this.snapshot(before),
        this.snapshot(item),
      );
      return item;
    });
  }

  approve(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    dto: WorkNoteDto,
    metadata: RequestMetadata,
  ) {
    return this.transition(
      principal,
      workItemId,
      WorkItemStatus.APPROVED,
      "approved",
      metadata,
      dto.note,
      {
        reviewedById: principal.membershipId,
        reviewedAt: new Date(),
        workflowStep: 3,
      },
    );
  }

  reject(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    dto: WorkNoteDto,
    metadata: RequestMetadata,
  ) {
    if (!dto.note?.trim()) {
      throw new BadRequestException("Rejection note is required");
    }
    return this.transition(
      principal,
      workItemId,
      WorkItemStatus.REJECTED,
      "rejected",
      metadata,
      dto.note,
      { reviewedById: principal.membershipId, reviewedAt: new Date() },
    );
  }

  async reopen(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    metadata: RequestMetadata,
  ) {
    const before = await this.getForTenant(principal, workItemId);
    if (before.createdById !== principal.membershipId) {
      throw new ForbiddenException("Only the creator can revise this request");
    }
    if (!canTransition(before.status, WorkItemStatus.DRAFT)) {
      throw new BadRequestException(
        `Cannot move request from ${before.status} to ${WorkItemStatus.DRAFT}`,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const reopenedAt = new Date();
      const claimed = await tx.workItem.updateMany({
        where: {
          id: workItemId,
          tenantId: principal.tenantId,
          status: WorkItemStatus.REJECTED,
          updatedAt: before.updatedAt,
        },
        data: {
          status: WorkItemStatus.DRAFT,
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
      this.assertClaimed(claimed.count);
      const cancelledTasks = await tx.workTask.updateMany({
        where: {
          workItemId,
          tenantId: principal.tenantId,
          status: { in: [WorkTaskStatus.TODO, WorkTaskStatus.IN_PROGRESS] },
        },
        data: { status: WorkTaskStatus.CANCELLED, completedAt: null },
      });
      const endedDelegations = await tx.workDelegation.updateMany({
        where: {
          workItemId,
          tenantId: principal.tenantId,
          endedAt: null,
        },
        data: { endedAt: reopenedAt },
      });
      await tx.workItemActivity.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          actorId: principal.membershipId,
          action: "reopened",
          fromStatus: WorkItemStatus.REJECTED,
          toStatus: WorkItemStatus.DRAFT,
          note: `Revision opened; ${cancelledTasks.count} active task(s) cancelled and ${endedDelegations.count} delegation(s) ended`,
        },
      });
      const item = await tx.workItem.findUniqueOrThrow({
        where: { id: workItemId },
        include: workItemInclude,
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        item.id,
        "work.reopened",
        this.snapshot(before),
        this.snapshot(item),
      );
      return item;
    });
  }

  start(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    metadata: RequestMetadata,
  ) {
    return this.transition(
      principal,
      workItemId,
      WorkItemStatus.IN_PROGRESS,
      "started",
      metadata,
      undefined,
      { startedAt: new Date(), workflowStep: 3 },
    );
  }

  async complete(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    metadata: RequestMetadata,
  ) {
    const before = await this.getForTenant(principal, workItemId);
    const openTasks = await this.prisma.workTask.count({
      where: {
        workItemId,
        tenantId: principal.tenantId,
        status: { notIn: [WorkTaskStatus.DONE, WorkTaskStatus.CANCELLED] },
      },
    });
    if (openTasks) {
      throw new BadRequestException(
        "All tasks must be done or cancelled before completion",
      );
    }
    return this.transition(
      principal,
      workItemId,
      WorkItemStatus.COMPLETED,
      "completed",
      metadata,
      undefined,
      { completedAt: new Date(), workflowStep: 4 },
      before,
    );
  }

  async createTask(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    dto: CreateTaskDto,
    metadata: RequestMetadata,
  ) {
    const item = await this.getForTenant(principal, workItemId);
    await this.assertExecutor(item, principal);
    if (
      item.status !== WorkItemStatus.APPROVED &&
      item.status !== WorkItemStatus.IN_PROGRESS
    ) {
      throw new BadRequestException(
        "Tasks can only be added to approved or active requests",
      );
    }
    if (dto.assignedToId) {
      await this.assertEligibleExecutor(principal.tenantId, dto.assignedToId);
      if (
        dto.assignedToId === item.createdById ||
        dto.assignedToId === item.reviewedById
      ) {
        throw new BadRequestException(
          "The requester or approver cannot be assigned an execution task",
        );
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const parentClaim = await tx.workItem.updateMany({
        where: {
          id: workItemId,
          tenantId: principal.tenantId,
          assignedToId: principal.membershipId,
          status: item.status,
          updatedAt: item.updatedAt,
        },
        data: { updatedAt: new Date() },
      });
      this.assertClaimed(parentClaim.count);
      const task = await tx.workTask.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          title: dto.title,
          description: dto.description,
          assignedToId: dto.assignedToId ?? item.assignedToId,
          dueAt: dto.dueAt ? new Date(dto.dueAt) : undefined,
        },
        include: { assignedTo: { select: memberSummary } },
      });
      await tx.workItemActivity.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          actorId: principal.membershipId,
          action: "task.created",
          note: task.title,
        },
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        task.id,
        "work.task.created",
        undefined,
        { workItemId, title: task.title },
      );
      return task;
    });
  }

  async delegate(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    dto: DelegateWorkItemDto,
    metadata: RequestMetadata,
  ) {
    const before = await this.getForTenant(principal, workItemId);
    await this.assertExecutor(before, principal);
    if (!before.assignedToId) {
      throw new BadRequestException("Request has no assignee to delegate");
    }
    if (
      before.status !== WorkItemStatus.APPROVED &&
      before.status !== WorkItemStatus.IN_PROGRESS
    ) {
      throw new BadRequestException(
        "Only approved or active requests can be delegated",
      );
    }
    await this.assertEligibleExecutor(principal.tenantId, dto.membershipId);
    if (
      dto.membershipId === before.assignedToId ||
      dto.membershipId === before.createdById ||
      dto.membershipId === before.reviewedById
    ) {
      throw new BadRequestException(
        "Delegation must preserve separation of duties",
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.workDelegation.updateMany({
        where: { workItemId, tenantId: principal.tenantId, endedAt: null },
        data: { endedAt: new Date() },
      });
      await tx.workDelegation.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          fromMemberId: before.assignedToId!,
          toMemberId: dto.membershipId,
          reason: dto.reason,
        },
      });
      const claimed = await tx.workItem.updateMany({
        where: {
          id: workItemId,
          tenantId: principal.tenantId,
          assignedToId: before.assignedToId,
          status: before.status,
          updatedAt: before.updatedAt,
        },
        data: {
          assignedToId: dto.membershipId,
        },
      });
      this.assertClaimed(claimed.count);
      await tx.workItemActivity.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          actorId: principal.membershipId,
          action: "delegated",
          note: dto.reason,
        },
      });
      const item = await tx.workItem.findUniqueOrThrow({
        where: { id: workItemId },
        include: workItemInclude,
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        item.id,
        "work.delegated",
        this.snapshot(before),
        this.snapshot(item),
      );
      return item;
    });
  }

  async attach(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    file: Express.Multer.File,
    metadata: RequestMetadata,
  ) {
    const item = await this.getForTenant(principal, workItemId);
    this.assertCanAttach(item, principal);
    if (!file) throw new BadRequestException("File is required");
    this.assertSafeFile(file);
    await this.malwareScan.scan(file.buffer);
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const key = `${principal.tenantId}/${workItemId}/${crypto.randomUUID()}-${safeName}`;
    await this.storage.put(key, file);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const parentClaim = await tx.workItem.updateMany({
          where: {
            id: workItemId,
            tenantId: principal.tenantId,
            status: item.status,
            updatedAt: item.updatedAt,
          },
          data: { updatedAt: new Date() },
        });
        this.assertClaimed(parentClaim.count);
        const attachment = await tx.workAttachment.create({
          data: {
            tenantId: principal.tenantId,
            workItemId,
            uploadedById: principal.membershipId,
            objectKey: key,
            fileName: file.originalname,
            mimeType: file.mimetype,
            size: file.size,
          },
          include: { uploadedBy: { select: memberSummary } },
        });
        await tx.workItemActivity.create({
          data: {
            tenantId: principal.tenantId,
            workItemId,
            actorId: principal.membershipId,
            action: "attachment.created",
            note: attachment.fileName,
          },
        });
        await this.audit.record(
          {
            tenantId: principal.tenantId,
            actorId: principal.userId,
            action: "work.attachment.created",
            entityType: "WorkAttachment",
            entityId: attachment.id,
            after: {
              workItemId,
              fileName: attachment.fileName,
              size: attachment.size,
            },
            ...metadata,
          },
          tx,
        );
        return attachment;
      });
    } catch (error) {
      await this.storage.remove(key).catch(() => undefined);
      throw error;
    }
  }

  async downloadAttachment(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    attachmentId: string,
    metadata: RequestMetadata,
  ) {
    await this.get(principal, workItemId);
    const attachment = await this.prisma.workAttachment.findFirst({
      where: {
        id: attachmentId,
        workItemId,
        tenantId: principal.tenantId,
      },
    });
    if (!attachment) throw new NotFoundException("Attachment not found");
    const object = await this.storage.get(attachment.objectKey);
    await this.audit.record({
      tenantId: principal.tenantId,
      actorId: principal.userId,
      action: "work.attachment.downloaded",
      entityType: "WorkAttachment",
      entityId: attachment.id,
      after: { workItemId, fileName: attachment.fileName },
      ...metadata,
    });
    return { attachment, object };
  }

  async updateTask(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    taskId: string,
    dto: UpdateTaskDto,
    metadata: RequestMetadata,
  ) {
    const item = await this.getForTenant(principal, workItemId);
    if (
      item.status !== WorkItemStatus.APPROVED &&
      item.status !== WorkItemStatus.IN_PROGRESS
    ) {
      throw new BadRequestException(
        "Tasks can only be updated on approved or active requests",
      );
    }
    const task = await this.prisma.workTask.findFirst({
      where: { id: taskId, workItemId, tenantId: principal.tenantId },
    });
    if (!task) throw new NotFoundException("Task not found");
    const responsibleId = task.assignedToId ?? item.assignedToId;
    if (responsibleId !== principal.membershipId) {
      throw new ForbiddenException(
        "Only the assigned task worker can update this task",
      );
    }
    await this.assertEligibleExecutor(
      principal.tenantId,
      principal.membershipId,
      "The assigned task worker is no longer eligible to execute work",
    );
    const updated = await this.prisma.$transaction(async (tx) => {
      const parentClaim = await tx.workItem.updateMany({
        where: {
          id: workItemId,
          tenantId: principal.tenantId,
          status: item.status,
          updatedAt: item.updatedAt,
        },
        data: { updatedAt: new Date() },
      });
      this.assertClaimed(parentClaim.count);
      const claimed = await tx.workTask.updateMany({
        where: { id: taskId, status: task.status, updatedAt: task.updatedAt },
        data: {
          status: dto.status,
          completedAt: dto.status === WorkTaskStatus.DONE ? new Date() : null,
        },
      });
      this.assertClaimed(claimed.count);
      const result = await tx.workTask.findUniqueOrThrow({
        where: { id: taskId },
        include: { assignedTo: { select: memberSummary } },
      });
      await tx.workItemActivity.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          actorId: principal.membershipId,
          action: "task.updated",
          note: `${task.status} -> ${result.status}`,
        },
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        taskId,
        "work.task.updated",
        { status: task.status },
        { status: result.status },
      );
      return result;
    });
    return updated;
  }

  async comment(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    dto: CreateCommentDto,
    metadata: RequestMetadata,
  ) {
    const item = await this.get(principal, workItemId);
    if (
      !this.canAccessAllWork(principal) &&
      item.createdById !== principal.membershipId &&
      item.assignedToId !== principal.membershipId &&
      item.reviewedById !== principal.membershipId
    ) {
      throw new ForbiddenException("Only request participants can comment");
    }
    return this.prisma.$transaction(async (tx) => {
      const comment = await tx.workComment.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          authorId: principal.membershipId,
          body: dto.body,
        },
        include: { author: { select: memberSummary } },
      });
      await tx.workItemActivity.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          actorId: principal.membershipId,
          action: "comment.created",
        },
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        comment.id,
        "work.comment.created",
        undefined,
        { workItemId },
      );
      return comment;
    });
  }

  private async transition(
    principal: AuthenticatedPrincipal,
    workItemId: string,
    status: WorkItemStatus,
    action: string,
    metadata: RequestMetadata,
    note?: string,
    extra: {
      reviewedById?: string;
      reviewedAt?: Date;
      startedAt?: Date;
      completedAt?: Date;
      submittedAt?: Date;
      slaDueAt?: Date | null;
      breachNotifiedAt?: Date | null;
      workflowStep?: number;
      templateId?: string;
      workflowSnapshot?: Prisma.InputJsonValue;
    } = {},
    loadedItem?: WorkItemWithDetails,
  ) {
    const before =
      loadedItem ?? (await this.getForTenant(principal, workItemId));
    if (!canTransition(before.status, status)) {
      throw new BadRequestException(
        `Cannot move request from ${before.status} to ${status}`,
      );
    }
    if (
      status === WorkItemStatus.SUBMITTED &&
      before.createdById !== principal.membershipId
    ) {
      throw new ForbiddenException("You can only submit your own request");
    }
    if (
      (status === WorkItemStatus.APPROVED ||
        status === WorkItemStatus.REJECTED) &&
      (before.createdById === principal.membershipId ||
        before.assignedToId === principal.membershipId)
    ) {
      throw new ForbiddenException(
        "The requester or executor cannot approve or reject this request",
      );
    }
    if (
      (status === WorkItemStatus.IN_PROGRESS ||
        status === WorkItemStatus.COMPLETED) &&
      before.assignedToId !== principal.membershipId
    ) {
      throw new ForbiddenException(
        "Only the assignee can progress this request",
      );
    }
    if (
      status === WorkItemStatus.IN_PROGRESS ||
      status === WorkItemStatus.COMPLETED
    ) {
      await this.assertEligibleExecutor(
        principal.tenantId,
        principal.membershipId,
        "The assigned executor is no longer eligible to execute work",
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.workItem.updateMany({
        where: {
          id: workItemId,
          tenantId: principal.tenantId,
          status: before.status,
          updatedAt: before.updatedAt,
        },
        data: {
          status,
          ...extra,
        },
      });
      this.assertClaimed(claimed.count);
      await tx.workItemActivity.create({
        data: {
          tenantId: principal.tenantId,
          workItemId,
          actorId: principal.membershipId,
          action,
          fromStatus: before.status,
          toStatus: status,
          note,
        },
      });
      const item = await tx.workItem.findUniqueOrThrow({
        where: { id: workItemId },
        include: workItemInclude,
      });
      await this.recordAudit(
        tx,
        principal,
        metadata,
        item.id,
        `work.${action}`,
        this.snapshot(before),
        this.snapshot(item),
      );
      return item;
    });
  }

  private accessibleWhere(
    principal: AuthenticatedPrincipal,
  ): Prisma.WorkItemWhereInput {
    if (this.canAccessAllWork(principal)) {
      return { tenantId: principal.tenantId };
    }
    return {
      tenantId: principal.tenantId,
      OR: [
        { createdById: principal.membershipId },
        { assignedToId: principal.membershipId },
        { reviewedById: principal.membershipId },
        {
          AND: [
            {
              status: {
                in: [WorkItemStatus.APPROVED, WorkItemStatus.IN_PROGRESS],
              },
            },
            {
              tasks: {
                some: {
                  assignedToId: principal.membershipId,
                  status: {
                    in: [WorkTaskStatus.TODO, WorkTaskStatus.IN_PROGRESS],
                  },
                },
              },
            },
          ],
        },
      ],
    };
  }

  private canAccessAllWork(principal: AuthenticatedPrincipal) {
    return (
      principal.mfaVerified &&
      (principal.permissions.includes("work.manage") ||
        principal.permissions.includes("work.approve"))
    );
  }

  private async getForTenant(
    principal: AuthenticatedPrincipal,
    workItemId: string,
  ): Promise<WorkItemWithDetails> {
    const item = await this.prisma.workItem.findFirst({
      where: { id: workItemId, tenantId: principal.tenantId },
      include: workItemInclude,
    });
    if (!item) throw new NotFoundException("Work item not found");
    return item;
  }

  private findActiveTemplate(tenantId: string, templateId: string) {
    return this.prisma.workflowTemplate.findFirst({
      where: { id: templateId, tenantId, isActive: true },
    });
  }

  private findDefaultTemplate(tenantId: string) {
    return this.prisma.workflowTemplate.findFirst({
      where: {
        tenantId,
        code: "request-umum",
        isActive: true,
      },
    });
  }

  private assertClaimed(count: number) {
    if (count !== 1) {
      throw new ConflictException(
        "The request changed while this action was being processed",
      );
    }
  }

  private async assertExecutor(
    item: { assignedToId: string | null },
    principal: AuthenticatedPrincipal,
  ) {
    if (!item.assignedToId || item.assignedToId !== principal.membershipId) {
      throw new ForbiddenException(
        "Only the assigned executor can perform this action",
      );
    }
    await this.assertEligibleExecutor(
      principal.tenantId,
      principal.membershipId,
      "The assigned executor is no longer eligible to execute work",
    );
  }

  private assertCanAttach(
    item: {
      status: WorkItemStatus;
      createdById: string;
      assignedToId: string | null;
    },
    principal: AuthenticatedPrincipal,
  ) {
    const creatorStatuses: WorkItemStatus[] = [
      WorkItemStatus.DRAFT,
      WorkItemStatus.SUBMITTED,
      WorkItemStatus.REJECTED,
    ];
    if (
      creatorStatuses.includes(item.status) &&
      item.createdById === principal.membershipId
    ) {
      return;
    }
    if (
      (item.status === WorkItemStatus.APPROVED ||
        item.status === WorkItemStatus.IN_PROGRESS) &&
      item.assignedToId === principal.membershipId
    ) {
      return;
    }
    if (
      item.status === WorkItemStatus.IN_REVIEW &&
      principal.permissions.includes("work.approve")
    ) {
      return;
    }
    throw new ForbiddenException(
      "You cannot upload an attachment at this workflow stage",
    );
  }

  private assertSafeFile(file: Express.Multer.File) {
    if (!file.buffer?.length) {
      throw new BadRequestException("The uploaded file is empty");
    }
    if (/[\0\r\n]/.test(file.originalname)) {
      throw new BadRequestException("The attachment filename is invalid");
    }
    const extension = file.originalname
      .slice(file.originalname.lastIndexOf("."))
      .toLowerCase();
    const signatures: Record<
      string,
      { mime: string; valid: (buffer: Buffer) => boolean }
    > = {
      ".pdf": {
        mime: "application/pdf",
        valid: (buffer) => buffer.subarray(0, 5).toString() === "%PDF-",
      },
      ".png": {
        mime: "image/png",
        valid: (buffer) =>
          buffer
            .subarray(0, 8)
            .equals(
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            ),
      },
      ".jpg": {
        mime: "image/jpeg",
        valid: (buffer) =>
          buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
      },
      ".jpeg": {
        mime: "image/jpeg",
        valid: (buffer) =>
          buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
      },
      ".docx": {
        mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        valid: (buffer) =>
          buffer.subarray(0, 2).toString() === "PK" &&
          buffer.includes(Buffer.from("[Content_Types].xml")) &&
          buffer.includes(Buffer.from("word/")),
      },
      ".xlsx": {
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        valid: (buffer) =>
          buffer.subarray(0, 2).toString() === "PK" &&
          buffer.includes(Buffer.from("[Content_Types].xml")) &&
          buffer.includes(Buffer.from("xl/")),
      },
    };
    const signature = signatures[extension];
    if (
      !signature ||
      signature.mime !== file.mimetype.toLowerCase() ||
      !signature.valid(file.buffer)
    ) {
      throw new BadRequestException(
        "Only validated PDF, PNG, JPEG, DOCX, or XLSX files are allowed",
      );
    }
  }

  private parseTemplateSteps(value: Prisma.JsonValue): string[] {
    if (
      !Array.isArray(value) ||
      value.length !== 4 ||
      value.some((step) => typeof step !== "string" || step.trim().length < 2)
    ) {
      throw new BadRequestException(
        "The workflow template must contain exactly four valid stages",
      );
    }
    return value.map((step) => (step as string).trim());
  }

  private eligibleExecutorWhere(
    tenantId: string,
    membershipId?: string,
  ): Prisma.MembershipWhereInput {
    return {
      ...(membershipId ? { id: membershipId } : {}),
      tenantId,
      status: MembershipStatus.ACTIVE,
      user: { isActive: true },
      roles: {
        some: {
          role: {
            tenantId,
            isActive: true,
            permissions: {
              some: { permission: { code: "work.execute" } },
            },
          },
        },
      },
    };
  }

  private async isEligibleExecutor(
    tenantId: string,
    membershipId: string,
    database: DatabaseClient = this.prisma,
  ) {
    const membership = await database.membership.findFirst({
      where: this.eligibleExecutorWhere(tenantId, membershipId),
      select: { id: true },
    });
    return Boolean(membership);
  }

  private async assertEligibleExecutor(
    tenantId: string,
    membershipId: string,
    message = "Assignee must be an active member with work.execute permission",
    database: DatabaseClient = this.prisma,
  ) {
    if (!(await this.isEligibleExecutor(tenantId, membershipId, database))) {
      throw new BadRequestException(message);
    }
  }

  private async nextNumber(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<string> {
    const year = new Date().getUTCFullYear();
    const key = `REQ-${year}`;
    const sequence = await tx.workSequence.upsert({
      where: { tenantId_key: { tenantId, key } },
      update: { nextValue: { increment: 1 } },
      create: { tenantId, key, nextValue: 2 },
    });
    return `${key}-${String(sequence.nextValue - 1).padStart(5, "0")}`;
  }

  private recordAudit(
    tx: Prisma.TransactionClient,
    principal: AuthenticatedPrincipal,
    metadata: RequestMetadata,
    entityId: string,
    action: string,
    before?: Prisma.InputJsonValue,
    after?: Prisma.InputJsonValue,
  ) {
    return this.audit.record(
      {
        tenantId: principal.tenantId,
        actorId: principal.userId,
        action,
        entityType: action.includes(".task.")
          ? "WorkTask"
          : action.includes(".comment.")
            ? "WorkComment"
            : "WorkItem",
        entityId,
        before,
        after,
        ...metadata,
      },
      tx,
    );
  }

  private snapshot(item: {
    number: string;
    title: string;
    status: WorkItemStatus;
    priority: string;
    assignedToId: string | null;
    reviewedById?: string | null;
    workflowStep?: number;
    workflowSnapshot?: Prisma.JsonValue | null;
    slaDueAt?: Date | null;
    breachNotifiedAt?: Date | null;
    submittedAt?: Date | null;
    reviewedAt?: Date | null;
    dueAt: Date | null;
  }): Prisma.InputJsonValue {
    return {
      number: item.number,
      title: item.title,
      status: item.status,
      priority: item.priority,
      assignedToId: item.assignedToId,
      reviewedById: item.reviewedById ?? null,
      workflowStep: item.workflowStep ?? 0,
      workflowSnapshot: item.workflowSnapshot ?? null,
      slaDueAt: item.slaDueAt?.toISOString() ?? null,
      breachNotifiedAt: item.breachNotifiedAt?.toISOString() ?? null,
      submittedAt: item.submittedAt?.toISOString() ?? null,
      reviewedAt: item.reviewedAt?.toISOString() ?? null,
      dueAt: item.dueAt?.toISOString() ?? null,
    };
  }
}
