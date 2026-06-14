import { Global, Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { AccessTokenGuard } from "./access-token.guard";
import { PermissionsGuard } from "./permissions.guard";
import { SecretCryptoService } from "./secret-crypto.service";
import { EmailService } from "../email/email.service";

@Global()
@Module({
  imports: [JwtModule.register({})],
  providers: [AccessTokenGuard, PermissionsGuard, SecretCryptoService, EmailService],
  exports: [JwtModule, AccessTokenGuard, PermissionsGuard, SecretCryptoService, EmailService]
})
export class SecurityModule {}
