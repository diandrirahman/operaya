import { IsOptional, IsString, MaxLength } from "class-validator";

export class WorkNoteDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
