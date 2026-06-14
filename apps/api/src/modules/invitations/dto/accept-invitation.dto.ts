import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength
} from "class-validator";

export class AcceptInvitationDto {
  @IsString()
  @MinLength(32)
  @MaxLength(512)
  token: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @Matches(/^[a-z0-9-]+$/)
  @MaxLength(63)
  tenantSlug: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password: string;
}
