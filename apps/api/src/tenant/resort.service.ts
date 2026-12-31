import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ResortProjection, ResortRepository } from "./resort.repository";

@Injectable()
export class ResortService {
  constructor(private readonly repository: ResortRepository) {}

  async getById(
    authenticatedResortId: string,
    requestedResortId: string,
  ): Promise<ResortProjection> {
    if (authenticatedResortId !== requestedResortId) {
      throw new ForbiddenException("Resort context mismatch");
    }

    const resort = await this.repository.findById(requestedResortId);
    if (!resort) {
      throw new NotFoundException("Resort not found");
    }
    return resort;
  }
}
