import { Module } from "@nestjs/common";
import { OrganizationModule } from "../organization/organization.module";
import { InvitationsController } from "./invitations.controller";
import { InvitationsService } from "./invitations.service";

@Module({
  imports: [OrganizationModule],
  controllers: [InvitationsController],
  providers: [InvitationsService]
})
export class InvitationsModule {}
