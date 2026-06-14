import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

type DatabaseClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class OutboxService {
  constructor(private readonly prisma: PrismaService) {}

  enqueue(
    input: {
      tenantId?: string;
      type: string;
      payload: Prisma.InputJsonValue;
      idempotencyKey: string;
    },
    database: DatabaseClient = this.prisma
  ) {
    return database.outboxEvent.create({
      data: {
        tenantId: input.tenantId,
        type: input.type,
        payload: input.payload,
        idempotencyKey: input.idempotencyKey
      }
    });
  }
}
