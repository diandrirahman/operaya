import {
  IsLocale,
  IsOptional,
  IsString,
  IsTimeZone,
  MaxLength,
  MinLength
} from "class-validator";

export class UpdateTenantDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  legalName?: string;

  @IsOptional()
  @IsTimeZone()
  @MaxLength(80)
  timezone?: string;

  @IsOptional()
  @IsLocale()
  @MaxLength(20)
  locale?: string;
}
