import { Module } from "@nestjs/common";
import { DatabaseModule } from "../common/database/database.module";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { PasswordService } from "./password.service";
import { SessionGuard } from "./session.guard";
import { AuthorizationService } from "./authorization.service";
import { PermissionGuard } from "./permission.guard";
import { SecretEncryptionService } from "./secret-encryption.service";
import { MailService } from "./mail.service";
import { ThrottlerModule } from "@nestjs/throttler";
import { GuestIdentityService } from "../crm/guest-identity.service";

@Module({
  imports: [DatabaseModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10 }])],
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    SessionGuard,
    AuthService,
    AuthorizationService,
    PermissionGuard,
    SecretEncryptionService,
    MailService,
    GuestIdentityService,
  ],
  exports: [
    SessionGuard,
    PermissionGuard,
    AuthorizationService,
    SecretEncryptionService,
    GuestIdentityService,
  ],
})
export class AuthModule {}
