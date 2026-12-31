import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";

@Injectable()
export class TenantContextService {
  constructor(private readonly prisma: PrismaService) {}

  async withResort<T>(
    resortId: string,
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    if (!this.isUuid(resortId)) {
      throw new BadRequestException("A valid resort_id is required");
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET ROLE castouri_app");
      await tx.$executeRaw`SELECT app.set_resort_context(${resortId}::uuid)`;
      try {
        return await operation(tx);
      } finally {
        await tx.$executeRawUnsafe("RESET ROLE");
      }
    });
  }

  private isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
  }
}
