import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import {
  WorkflowTemplateController,
  WorkController
} from "./work.controller";
import { WorkService } from "./work.service";

@Module({
  imports: [AuditModule],
  controllers: [WorkController, WorkflowTemplateController],
  providers: [WorkService]
})
export class WorkModule {}
