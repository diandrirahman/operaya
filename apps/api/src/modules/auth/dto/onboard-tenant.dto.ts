import { ApiProperty } from "@nestjs/swagger";
import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength
} from "class-validator";

export class OnboardTenantDto {
  @ApiProperty({ example: "acme" })
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(80)
  slug: string;

  @ApiProperty({ example: "Acme Indonesia" })
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  legalName?: string;

  @ApiProperty({ example: "Owner Acme" })
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  ownerName: string;

  @ApiProperty({ example: "owner@acme.test" })
  @IsEmail()
  @MaxLength(254)
  ownerEmail: string;

  @ApiProperty({ minLength: 12 })
  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password: string;
}
