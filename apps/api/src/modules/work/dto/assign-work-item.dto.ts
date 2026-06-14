import { IsUUID } from "class-validator";

export class AssignWorkItemDto {
  @IsUUID()
  membershipId: string;
}
