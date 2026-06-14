import { WorkTaskStatus } from "@prisma/client";
import { IsEnum } from "class-validator";

export class UpdateTaskDto {
  @IsEnum(WorkTaskStatus)
  status: WorkTaskStatus;
}
