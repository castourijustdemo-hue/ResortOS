import { Injectable } from "@nestjs/common";
import { TenantContextService } from "./tenant-context.service";

export type ResortProjection = {
  id: string;
  name: string;
  slug: string;
  status: string;
  timezone: string;
  currency: string;
};

@Injectable()
export class ResortRepository {
  constructor(private readonly tenantContext: TenantContextService) {}

  async findById(resortId: string): Promise<ResortProjection | null> {
    return this.tenantContext.withResort(resortId, (tx) =>
      tx.resort.findUnique({
        where: { id: resortId },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          timezone: true,
          currency: true,
        },
      }),
    );
  }
}
