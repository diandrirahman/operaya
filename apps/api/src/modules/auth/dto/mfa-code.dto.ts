import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength
} from "class-validator";

export class MfaCodeDto {
  @IsString()
  @Matches(/^\d{6}$/)
  code: string;
}

export class MfaVerifyDto {
  @IsString()
  @Matches(/^(\d{6}|[a-fA-F0-9]{4}(?:-[a-fA-F0-9]{4}){3})$/)
  code: string;

  @IsString()
  @MaxLength(4096)
  challengeToken: string;

  @IsOptional()
  @IsBoolean()
  trustDevice?: boolean;
}
