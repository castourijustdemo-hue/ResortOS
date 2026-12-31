import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, WebsitePage } from "@prisma/client";
import { PrismaService } from "../common/database/prisma.service";
import { PlatformService } from "../platform/platform.service";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PAGE_TYPES = new Set([
  "page",
  "home",
  "room",
  "gallery",
  "dining",
  "activity",
  "facility",
  "wellness",
  "package",
  "offer",
  "location",
  "contact",
  "blog",
  "review",
  "policy",
]);
const WEBSITE_TEMPLATES = new Set(["coastal-editorial", "garden-retreat", "modern-minimal"]);

export type WebsitePageInput = {
  locale?: string;
  type?: string;
  slug?: string;
  title?: string;
  excerpt?: string | null;
  content?: Prisma.InputJsonValue;
  heroImage?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
};

@Injectable()
export class WebsiteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly platform: PlatformService,
  ) {}

  async publicPage(
    host: string | undefined,
    resortSlug: string | undefined,
    path: string,
    locale = "en",
  ) {
    const resort = await this.resolveResort(host, resortSlug);
    if (!resort) throw new NotFoundException("Resort website not found");

    const settings = await this.prisma.websiteSettings.findUnique({
      where: { resortId: resort.id },
    });
    const slug = path.replace(/^\/+|\/+$/g, "") || "home";
    const page = await this.prisma.websitePage.findFirst({
      where: {
        resortId: resort.id,
        locale,
        slug,
        status: "published",
        deletedAt: null,
      },
    });
    if (!page) throw new NotFoundException("Website page not found");

    const [featuredPages, roomTypes] = await Promise.all([
      this.prisma.websitePage.findMany({
        where: {
          resortId: resort.id,
          locale,
          status: "published",
          deletedAt: null,
          type: {
            in: [
              "room",
              "offer",
              "package",
              "activity",
              "facility",
              "dining",
              "wellness",
              "blog",
              "review",
            ],
          },
        },
        select: {
          id: true,
          type: true,
          slug: true,
          title: true,
          excerpt: true,
          heroImage: true,
          content: true,
        },
        orderBy: { publishedAt: "desc" },
      }),
      slug === "home"
        ? this.prisma.roomType.findMany({
            where: {
              resortId: resort.id,
              status: "active",
              archivedAt: null,
              deletedAt: null,
              imageUrl: { not: null },
            },
            select: { id: true, name: true, description: true, imageUrl: true },
            orderBy: { name: "asc" },
          })
        : Promise.resolve([]),
    ]);

    return {
      resort: {
        id: resort.id,
        name: resort.name,
        slug: resort.slug,
        timezone: resort.timezone,
        currency: resort.currency,
      },
      settings,
      page,
      featuredPages,
      roomTypes,
    };
  }

  async cms(resortId: string) {
    await this.platform.assertModuleEntitled(resortId, "website");
    const [settings, pages, assets, resort] = await Promise.all([
      this.prisma.websiteSettings.findUnique({ where: { resortId } }),
      this.prisma.websitePage.findMany({
        where: { resortId, deletedAt: null },
        orderBy: [{ type: "asc" }, { updatedAt: "desc" }],
      }),
      this.prisma.websiteAsset.findMany({
        where: { resortId, deletedAt: null },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.resort.findUnique({
        where: { id: resortId },
        select: { slug: true },
      }),
    ]);
    return { settings, pages, assets, resortSlug: resort?.slug };
  }

  async updateSettings(
    resortId: string,
    input: {
      locale?: string;
      supportedLocales?: string[];
      template?: string;
      branding?: Prisma.InputJsonValue;
      navigation?: Prisma.InputJsonValue;
      socialLinks?: Prisma.InputJsonValue;
      seoDefaults?: Prisma.InputJsonValue;
    },
  ) {
    if (input.template && !WEBSITE_TEMPLATES.has(input.template)) {
      throw new BadRequestException("Unsupported website template");
    }
    if (input.locale && !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(input.locale)) {
      throw new BadRequestException("Invalid default locale");
    }
    if (
      input.supportedLocales &&
      (!input.supportedLocales.length ||
        new Set(input.supportedLocales).size !== input.supportedLocales.length ||
        input.supportedLocales.some((locale) => !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(locale)))
    ) {
      throw new BadRequestException("Invalid supported locales");
    }
    if (input.locale && input.supportedLocales && !input.supportedLocales.includes(input.locale)) {
      throw new BadRequestException("Default locale must be in the supported locales");
    }
    const data = {
      ...(input.locale ? { locale: input.locale } : {}),
      ...(input.supportedLocales ? { supportedLocales: input.supportedLocales } : {}),
      ...(input.template ? { template: input.template } : {}),
      ...(input.branding !== undefined ? { branding: input.branding } : {}),
      ...(input.navigation !== undefined ? { navigation: input.navigation } : {}),
      ...(input.socialLinks !== undefined ? { socialLinks: input.socialLinks } : {}),
      ...(input.seoDefaults !== undefined ? { seoDefaults: input.seoDefaults } : {}),
    };
    return this.prisma.websiteSettings.upsert({
      where: { resortId },
      create: { resortId, ...data },
      update: data,
    });
  }

  async createPage(resortId: string, input: WebsitePageInput): Promise<WebsitePage> {
    this.validatePage(input);
    if (!input.slug || !input.title) {
      throw new BadRequestException("Slug and title are required");
    }
    try {
      return await this.prisma.websitePage.create({
        data: {
          resortId,
          locale: input.locale ?? "en",
          type: input.type ?? "page",
          slug: input.slug,
          title: input.title.trim(),
          excerpt: input.excerpt ?? null,
          content: input.content ?? {},
          heroImage: input.heroImage ?? null,
          seoTitle: input.seoTitle ?? null,
          seoDescription: input.seoDescription ?? null,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new BadRequestException("A page with this slug and language already exists");
      }
      throw error;
    }
  }

  async updatePage(resortId: string, pageId: string, input: WebsitePageInput) {
    const existing = await this.prisma.websitePage.findFirst({
      where: { id: pageId, resortId, deletedAt: null },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException("Website page not found");
    const normalized = this.validatePage(input, true);
    try {
      return await this.prisma.websitePage.update({
        where: { id: existing.id },
        data: normalized,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new BadRequestException("A page with this slug and language already exists");
      }
      throw error;
    }
  }

  async previewPage(resortId: string, pageId: string) {
    const page = await this.prisma.websitePage.findFirst({
      where: { id: pageId, resortId, deletedAt: null },
    });
    if (!page) throw new NotFoundException("Website page not found");
    return page;
  }

  async setPagePublished(resortId: string, pageId: string, published: boolean) {
    const result = await this.prisma.websitePage.updateMany({
      where: { id: pageId, resortId, deletedAt: null },
      data: published
        ? { status: "published", publishedAt: new Date() }
        : { status: "draft", publishedAt: null },
    });
    if (result.count !== 1) throw new NotFoundException("Website page not found");
    return this.previewPage(resortId, pageId);
  }

  async deletePage(resortId: string, pageId: string): Promise<void> {
    const result = await this.prisma.websitePage.updateMany({
      where: { id: pageId, resortId, deletedAt: null },
      data: { status: "archived", deletedAt: new Date() },
    });
    if (result.count !== 1) throw new NotFoundException("Website page not found");
  }

  private async resolveResort(host: string | undefined, resortSlug: string | undefined) {
    const domainHost = host?.toLowerCase().split(":")[0];
    if (!domainHost) return null;
    const localHost = domainHost && ["localhost", "127.0.0.1", "::1"].includes(domainHost);
    if (!localHost) {
      const domain = await this.prisma.resortDomain.findFirst({
        where: { domain: domainHost, status: "verified", deletedAt: null },
        include: { resort: true },
      });
      if (domain?.resort.status === "active" && !domain.resort.deletedAt) {
        await this.platform.assertModuleEntitled(domain.resort.id, "website");
        return domain.resort;
      }
      return null;
    }
    if (process.env.NODE_ENV === "production" || !resortSlug) return null;
    const resort = await this.prisma.resort.findFirst({
      where: { slug: resortSlug, status: "active", deletedAt: null },
    });
    if (resort) await this.platform.assertModuleEntitled(resort.id, "website");
    return resort;
  }

  private validatePage(input: WebsitePageInput, partial = false) {
    const data: Prisma.WebsitePageUncheckedUpdateInput = {};
    if (input.locale !== undefined) {
      if (!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(input.locale)) {
        throw new BadRequestException("Invalid page locale");
      }
      data.locale = input.locale;
    } else if (!partial) {
      data.locale = "en";
    }
    if (input.type !== undefined) {
      if (!PAGE_TYPES.has(input.type)) throw new BadRequestException("Unsupported page type");
      data.type = input.type;
    } else if (!partial) {
      data.type = "page";
    }
    if (input.slug !== undefined) {
      if (!SLUG_PATTERN.test(input.slug)) {
        throw new BadRequestException("Slug must contain lowercase letters, numbers and hyphens");
      }
      data.slug = input.slug;
    } else if (!partial) {
      throw new BadRequestException("Slug is required");
    }
    if (input.title !== undefined) {
      const title = input.title.trim();
      if (!title || title.length > 180)
        throw new BadRequestException("Title is required and must be under 180 characters");
      data.title = title;
    } else if (!partial) {
      throw new BadRequestException("Title is required");
    }
    for (const field of ["excerpt", "heroImage", "seoTitle", "seoDescription"] as const) {
      if (input[field] !== undefined) data[field] = input[field];
    }
    if (input.content !== undefined) data.content = input.content;
    else if (!partial) data.content = {};
    return data;
  }
}
