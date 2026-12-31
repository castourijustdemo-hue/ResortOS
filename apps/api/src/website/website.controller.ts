import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Version,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Prisma } from "@prisma/client";
import { Request } from "express";
import { AuthenticatedRequest, SessionGuard } from "../auth/session.guard";
import { PermissionGuard, RequirePermission } from "../auth/permission.guard";
import { WebsiteMediaService } from "./website-media.service";
import { WebsitePageInput, WebsiteService } from "./website.service";
import { ModuleEntitlementGuard, RequireModule } from "../platform/module-entitlement.guard";

@ApiTags("website")
@Controller("website")
export class WebsiteController {
  constructor(
    private readonly website: WebsiteService,
    private readonly media: WebsiteMediaService,
  ) {}

  @Get("public")
  @Version("1")
  @ApiOperation({ summary: "Render published resort content for a domain or slug" })
  async publicPage(
    @Req() request: Request,
    @Query("domain") domain: string | undefined,
    @Query("resort") resort: string | undefined,
    @Query("path") path: string | undefined,
    @Query("locale") locale: string | undefined,
  ) {
    return this.website.publicPage(
      domain ?? request.headers.host,
      resort,
      path ?? "/",
      locale ?? "en",
    );
  }

  @Get("cms")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  async getCms(@Req() request: AuthenticatedRequest) {
    return this.website.cms(this.resortId(request));
  }

  @Put("cms/settings")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  async updateSettings(
    @Req() request: AuthenticatedRequest,
    @Body()
    body: {
      locale?: string;
      supportedLocales?: string[];
      template?: string;
      branding?: Prisma.InputJsonValue;
      navigation?: Prisma.InputJsonValue;
      socialLinks?: Prisma.InputJsonValue;
      seoDefaults?: Prisma.InputJsonValue;
    },
  ) {
    return this.website.updateSettings(this.resortId(request), body);
  }

  @Post("cms/pages")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  async createPage(@Req() request: AuthenticatedRequest, @Body() body: WebsitePageInput) {
    return this.website.createPage(this.resortId(request), body);
  }

  @Patch("cms/pages/:id")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  async updatePage(
    @Req() request: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: WebsitePageInput,
  ) {
    return this.website.updatePage(this.resortId(request), id, body);
  }

  @Get("cms/pages/:id/preview")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  async previewPage(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.website.previewPage(this.resortId(request), id);
  }

  @Post("cms/pages/:id/publish")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  async publishPage(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.website.setPagePublished(this.resortId(request), id, true);
  }

  @Post("cms/pages/:id/unpublish")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  async unpublishPage(@Req() request: AuthenticatedRequest, @Param("id") id: string) {
    return this.website.setPagePublished(this.resortId(request), id, false);
  }

  @Delete("cms/pages/:id")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  @HttpCode(HttpStatus.NO_CONTENT)
  async deletePage(@Req() request: AuthenticatedRequest, @Param("id") id: string): Promise<void> {
    await this.website.deletePage(this.resortId(request), id);
  }

  @Post("cms/assets")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: 20 * 1024 * 1024, files: 1 },
    }),
  )
  async uploadAsset(
    @Req() request: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body("altText") altText?: string,
  ) {
    if (!file) throw new BadRequestException("A media file is required");
    return this.media.upload(this.resortId(request), file, altText);
  }

  @Delete("cms/assets/:id")
  @Version("1")
  @UseGuards(SessionGuard, PermissionGuard, ModuleEntitlementGuard)
  @RequirePermission("website.manage")
  @RequireModule("website")
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAsset(@Req() request: AuthenticatedRequest, @Param("id") id: string): Promise<void> {
    await this.media.delete(this.resortId(request), id);
  }

  private resortId(request: AuthenticatedRequest): string {
    if (request.auth?.scope !== "resort" || !request.auth.resortId) {
      throw new ForbiddenException("Resort staff scope is required");
    }
    return request.auth.resortId;
  }
}
