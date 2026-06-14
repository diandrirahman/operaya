import { IsOptional, IsString, IsUUID, MaxLength } from "class-validator";

export class DelegateWorkItemDto {
  @IsUUID()
  membershipId: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
