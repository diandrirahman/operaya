import { Injectable, Logger, NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "crypto";

@Injectable()
export class RequestLoggingMiddleware implements NestMiddleware {
  private readonly logger = new Logger("HTTP");

  use(request: Request, response: Response, next: NextFunction) {
    const requestId = request.get("x-request-id") ?? randomUUID();
    const startedAt = Date.now();
    response.setHeader("x-request-id", requestId);
    response.on("finish", () => {
      this.logger.log(
        JSON.stringify({
          requestId,
          method: request.method,
          path: request.originalUrl,
          statusCode: response.statusCode,
          durationMs: Date.now() - startedAt,
          ipAddress: request.ip
        })
      );
    });
    next();
  }
}
