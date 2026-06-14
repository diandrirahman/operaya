import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { ScheduleModule } from "@nestjs/schedule";
import * as Joi from "joi";
import { AuditModule } from "./modules/audit/audit.module";
import { AuthModule } from "./modules/auth/auth.module";
import { HealthModule } from "./modules/health/health.module";
import { InvitationsModule } from "./modules/invitations/invitations.module";
import { OrganizationModule } from "./modules/organization/organization.module";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { WorkModule } from "./modules/work/work.module";
import { PrismaModule } from "./shared/prisma/prisma.module";
import { AccessTokenGuard } from "./shared/security/access-token.guard";
import { PermissionsGuard } from "./shared/security/permissions.guard";
import { SecurityModule } from "./shared/security/security.module";
import { StorageModule } from "./shared/storage/storage.module";
import { RequestLoggingMiddleware } from "./shared/observability/request-logging.middleware";
import { OutboxModule } from "./shared/outbox/outbox.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ["../../.env", ".env"],
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid("development", "test", "production")
          .default("development"),
        API_PORT: Joi.number().port().default(3001),
        WEB_URL: Joi.string().uri().default("http://localhost:3000"),
        DATABASE_URL: Joi.string().required(),
        REDIS_URL: Joi.string().uri().required(),
        JWT_ACCESS_SECRET: Joi.string().min(32).required(),
        JWT_REFRESH_SECRET: Joi.string().min(32).required(),
        MFA_ENCRYPTION_KEY: Joi.string().min(32).required(),
        SMTP_HOST: Joi.string().default("localhost"),
        SMTP_PORT: Joi.number().port().default(1025),
        SMTP_FROM: Joi.string().default("Operaya <no-reply@operaya.local>"),
        S3_ENDPOINT: Joi.string().uri().required(),
        S3_REGION: Joi.string().default("us-east-1"),
        S3_BUCKET: Joi.string().required(),
        S3_ACCESS_KEY: Joi.string().required(),
        S3_SECRET_KEY: Joi.string().required(),
        CLAMAV_HOST: Joi.string().default("localhost"),
        CLAMAV_PORT: Joi.number().port().default(3310),
        CLAMAV_REQUIRED: Joi.boolean().default(true)
      })
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    OutboxModule,
    StorageModule,
    SecurityModule,
    AuditModule,
    AuthModule,
    InvitationsModule,
    OrganizationModule,
    WorkModule,
    NotificationsModule,
    HealthModule
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AccessTokenGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard }
  ]
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggingMiddleware).forRoutes("*");
  }
}
