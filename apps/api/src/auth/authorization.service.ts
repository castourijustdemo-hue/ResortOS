import { Injectable } from "@nestjs/common";
import { PrismaService } from "../common/database/prisma.service";

export type AuthPrincipal = {
  userId: string;
  resortId?: string;
  scope: "platform" | "resort" | "guest";
  roles: string[];
  permissions: string[];
};

@Injectable()
export class AuthorizationService {
  constructor(private readonly prisma: PrismaService) {}

  async forSession(
    userId: string,
    scope: "platform" | "resort" | "guest",
    resortId?: string,
  ): Promise<Pick<AuthPrincipal, "roles" | "permissions">> {
    if (scope === "platform") {
      const assignments = await this.prisma.platformUserRole.findMany({
        where: {
          userId,
          status: "active",
          role: { status: "active" },
        },
        include: {
          role: {
            include: {
              permissions: {
                where: { permission: { status: "active" } },
                include: { permission: true },
              },
            },
          },
        },
      });
      return this.projection(assignments);
    }

    if (!resortId) {
      return { roles: [], permissions: [] };
    }

    const assignments = await this.prisma.userRole.findMany({
      where: {
        userId,
        resortId,
        status: "active",
        role: {
          status: "active",
          code: scope === "guest" ? "guest_account" : { not: "guest_account" },
        },
      },
      include: {
        role: {
          include: {
            permissions: {
              where: { permission: { status: "active" } },
              include: { permission: true },
            },
          },
        },
      },
    });
    return this.projection(assignments);
  }

  private projection(
    assignments: Array<{
      role: {
        code: string;
        permissions: Array<{
          permission: { code: string; status: string };
        }>;
      };
    }>,
  ): Pick<AuthPrincipal, "roles" | "permissions"> {
    const roles = new Set<string>();
    const permissions = new Set<string>();
    for (const assignment of assignments) {
      roles.add(assignment.role.code);
      for (const relation of assignment.role.permissions) {
        permissions.add(relation.permission.code);
      }
    }
    return {
      roles: [...roles],
      permissions: [...permissions],
    };
  }
}
