import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import * as cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module";

function assertProductionConfiguration(config: ConfigService) {
  if (config.get("NODE_ENV") !== "production") return;

  const secretKeys = [
    "DATABASE_URL",
    "JWT_ACCESS_SECRET",
    "JWT_REFRESH_SECRET",
    "MFA_ENCRYPTION_KEY",
    "S3_SECRET_KEY"
  ] as const;
  const placeholderPattern = /replace-|replace-this|operaya_dev_password/i;

  for (const key of secretKeys) {
    const value = config.getOrThrow<string>(key);
    if (placeholderPattern.test(value)) {
      throw new Error(`${key} still contains a development placeholder`);
    }
  }

  const accessSecret = config.getOrThrow<string>("JWT_ACCESS_SECRET");
  const refreshSecret = config.getOrThrow<string>("JWT_REFRESH_SECRET");
  if (accessSecret === refreshSecret) {
    throw new Error("JWT access and refresh secrets must be different");
  }

  const webUrl = new URL(config.getOrThrow<string>("WEB_URL"));
  if (webUrl.protocol !== "https:") {
    throw new Error("WEB_URL must use HTTPS in production");
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  assertProductionConfiguration(config);
  const port = config.get<number>("API_PORT", 3001);
  const webUrl = config.get<string>("WEB_URL", "http://localhost:3000");

  app.setGlobalPrefix("api");
  app.use(cookieParser());
  app.use(helmet());
  app.enableCors({
    origin: [webUrl],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"]
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true
    })
  );

  if (config.get("NODE_ENV") !== "production") {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Operaya API")
      .setDescription("Multi-tenant enterprise workflow API")
      .setVersion("0.1.0")
      .addBearerAuth()
      .addCookieAuth("operaya_refresh")
      .build();
    SwaggerModule.setup(
      "docs",
      app,
      SwaggerModule.createDocument(app, swaggerConfig)
    );
  }

  await app.listen(port);
}

void bootstrap();
