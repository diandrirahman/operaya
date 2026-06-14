import { Controller, Get } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import Redis from "ioredis";
import { PrismaService } from "../../shared/prisma/prisma.service";
import { Public } from "../../shared/security/public.decorator";

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService
  ) {}

  @Get()
  @Public()
  @ApiOperation({ summary: "Check API and database status" })
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;

    return {
      status: "ok",
      service: "operaya-api",
      database: "connected",
      timestamp: new Date().toISOString()
    };
  }

  @Get("ready")
  @Public()
  @ApiOperation({ summary: "Check database, Redis, and object storage readiness" })
  async ready() {
    await this.prisma.$queryRaw`SELECT 1`;
    const redis = new Redis(this.config.getOrThrow<string>("REDIS_URL"), {
      lazyConnect: true,
      maxRetriesPerRequest: 1
    });
    try {
      await redis.connect();
      await redis.ping();
    } finally {
      redis.disconnect();
    }
    const s3Endpoint = this.config.getOrThrow<string>("S3_ENDPOINT");
    const storage = await fetch(`${s3Endpoint}/minio/health/ready`);
    if (!storage.ok) throw new Error("Object storage is not ready");
    return {
      status: "ready",
      service: "operaya-api",
      dependencies: {
        database: "connected",
        redis: "connected",
        objectStorage: "connected"
      },
      timestamp: new Date().toISOString()
    };
  }
}
