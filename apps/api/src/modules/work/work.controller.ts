import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import type { AuthenticatedPrincipal } from "../../shared/request-context";
import { getRequestMetadata } from "../../shared/request-context";
import { CurrentUser } from "../../shared/security/current-user.decorator";
import {
  RequireAnyPermissions,
  RequirePermissions
} from "../../shared/security/permissions.decorator";
import { AssignWorkItemDto } from "./dto/assign-work-item.dto";
import { CreateCommentDto } from "./dto/create-comment.dto";
import { CreateTaskDto } from "./dto/create-task.dto";
import { CreateWorkItemDto } from "./dto/create-work-item.dto";
import { CreateWorkflowTemplateDto } from "./dto/create-workflow-template.dto";
import { DelegateWorkItemDto } from "./dto/delegate-work-item.dto";
import { UpdateTaskDto } from "./dto/update-task.dto";
import { UpdateWorkItemDto } from "./dto/update-work-item.dto";
import { WorkNoteDto } from "./dto/work-note.dto";
import { WorkService } from "./work.service";

@ApiTags("work")
@ApiBearerAuth()
@Controller("work-items")
export class WorkController {
  constructor(private readonly work: WorkService) {}

  @Get()
  @RequirePermissions("work.read")
  list(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.work.list(principal);
  }

  @Get("assignees")
  @RequireAnyPermissions("work.manage", "work.execute")
  listAssignees(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.work.listAssignees(principal);
  }

  @Get(":id")
  @RequirePermissions("work.read")
  get(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string
  ) {
    return this.work.get(principal, id);
  }

  @Post()
  @RequirePermissions("work.create")
  create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateWorkItemDto,
    @Req() request: Request
  ) {
    return this.work.create(principal, dto, getRequestMetadata(request));
  }

  @Patch(":id")
  @RequirePermissions("work.create")
  update(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Body() dto: UpdateWorkItemDto,
    @Req() request: Request
  ) {
    return this.work.update(principal, id, dto, getRequestMetadata(request));
  }

  @Post(":id/submit")
  @RequirePermissions("work.create")
  submit(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Req() request: Request
  ) {
    return this.work.submit(principal, id, getRequestMetadata(request));
  }

  @Post(":id/assign")
  @RequirePermissions("work.manage")
  assign(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Body() dto: AssignWorkItemDto,
    @Req() request: Request
  ) {
    return this.work.assign(principal, id, dto, getRequestMetadata(request));
  }

  @Post(":id/approve")
  @RequirePermissions("work.approve")
  approve(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Body() dto: WorkNoteDto,
    @Req() request: Request
  ) {
    return this.work.approve(
      principal,
      id,
      dto,
      getRequestMetadata(request)
    );
  }

  @Post(":id/reject")
  @RequirePermissions("work.approve")
  reject(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Body() dto: WorkNoteDto,
    @Req() request: Request
  ) {
    return this.work.reject(
      principal,
      id,
      dto,
      getRequestMetadata(request)
    );
  }

  @Post(":id/reopen")
  @RequirePermissions("work.create")
  reopen(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Req() request: Request
  ) {
    return this.work.reopen(principal, id, getRequestMetadata(request));
  }

  @Post(":id/start")
  @RequirePermissions("work.execute")
  start(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Req() request: Request
  ) {
    return this.work.start(principal, id, getRequestMetadata(request));
  }

  @Post(":id/complete")
  @RequirePermissions("work.execute")
  complete(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Req() request: Request
  ) {
    return this.work.complete(principal, id, getRequestMetadata(request));
  }

  @Post(":id/tasks")
  @RequirePermissions("work.execute")
  createTask(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Body() dto: CreateTaskDto,
    @Req() request: Request
  ) {
    return this.work.createTask(
      principal,
      id,
      dto,
      getRequestMetadata(request)
    );
  }

  @Post(":id/delegate")
  @RequirePermissions("work.execute")
  delegate(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Body() dto: DelegateWorkItemDto,
    @Req() request: Request
  ) {
    return this.work.delegate(principal, id, dto, getRequestMetadata(request));
  }

  @Post(":id/attachments")
  @RequireAnyPermissions("work.create", "work.execute", "work.approve")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 10_000_000 } }))
  attach(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() request: Request
  ) {
    return this.work.attach(principal, id, file, getRequestMetadata(request));
  }

  @Get(":id/attachments/:attachmentId")
  @RequirePermissions("work.read")
  async download(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Param("attachmentId") attachmentId: string,
    @Req() request: Request,
    @Res() response: Response
  ) {
    const result = await this.work.downloadAttachment(
      principal,
      id,
      attachmentId,
      getRequestMetadata(request)
    );
    response.setHeader("Content-Type", result.attachment.mimeType);
    const downloadName = result.attachment.fileName.replace(
      /[^a-zA-Z0-9._-]/g,
      "_"
    );
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="${downloadName}"`
    );
    const bytes = await result.object.Body!.transformToByteArray();
    response.send(Buffer.from(bytes));
  }

  @Patch(":id/tasks/:taskId")
  @RequirePermissions("work.execute")
  updateTask(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Param("taskId") taskId: string,
    @Body() dto: UpdateTaskDto,
    @Req() request: Request
  ) {
    return this.work.updateTask(
      principal,
      id,
      taskId,
      dto,
      getRequestMetadata(request)
    );
  }

  @Post(":id/comments")
  @RequirePermissions("work.read")
  comment(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param("id") id: string,
    @Body() dto: CreateCommentDto,
    @Req() request: Request
  ) {
    return this.work.comment(
      principal,
      id,
      dto,
      getRequestMetadata(request)
    );
  }
}

@ApiTags("workflow templates")
@ApiBearerAuth()
@Controller("workflow-templates")
export class WorkflowTemplateController {
  constructor(private readonly work: WorkService) {}

  @Get()
  @RequirePermissions("work.read")
  list(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.work.listTemplates(principal);
  }

  @Post()
  @RequirePermissions("workflow.manage")
  create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: CreateWorkflowTemplateDto,
    @Req() request: Request
  ) {
    return this.work.createTemplate(
      principal,
      dto,
      getRequestMetadata(request)
    );
  }
}
