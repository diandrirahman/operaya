import { MembershipStatus } from "@prisma/client";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength
} from "class-validator";

export class UpdateMembershipDto {
  @IsOptional()
  @IsEnum(MembershipStatus)
  status?: MembershipStatus;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  employeeNo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  department?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  position?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  roleIds?: string[];
}
