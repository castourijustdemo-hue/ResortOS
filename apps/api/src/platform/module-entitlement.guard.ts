import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PrismaService } from "../common/database/prisma.service";
import { AuthenticatedRequest } from "../auth/session.guard";
import { subscriptionHasModule } from "./platform.service";

const REQUIRED_MODULE = "required_resort_module";
const COMMUNICATION_MODULE = "required_communication_module";

export const RequireModule = (moduleCode: string) => SetMetadata(REQUIRED_MODULE, moduleCode);
export const RequireCommunicationModule = () => SetMetadata(COMMUNICATION_MODULE, true);

@Injectable()
export class ModuleEntitlementGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const moduleCode = this.reflector.getAllAndOverride<string>(REQUIRED_MODULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    const communicationModule = this.reflector.getAllAndOverride<boolean>(COMMUNICATION_MODULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!moduleCode && !communicationModule) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort subscription is required");
    }
    const channel = String(
      request.params?.channel ?? request.body?.channel ?? request.body?.integration ?? "",
    ).toLowerCase();
    const requiredModule = communicationModule
      ? channel.includes("whatsapp")
        ? "whatsapp"
        : channel
          ? "email_sms"
          : null
      : moduleCode;
    const subscription = await this.prisma.subscription.findFirst({
      where: { resortId: request.auth.resortId, deletedAt: null },
      include: { plan: true },
      orderBy: { createdAt: "desc" },
    });
    const entitled =
      subscription &&
      (requiredModule
        ? subscriptionHasModule(subscription, requiredModule)
        : ["whatsapp", "email_sms"].some((code) => subscriptionHasModule(subscription, code)));
    if (!entitled) {
      throw new ForbiddenException(
        `The active subscription does not include ${requiredModule ?? "a communications module"}`,
      );
    }
    return true;
  }
}
