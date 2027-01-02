import { headers } from "next/headers";
import Link from "next/link";
import { CSSProperties } from "react";
import ContactEnquiryForm from "./contact-enquiry-form";
import FooterUpdateRequest from "./footer-update-request";
import ConciergeWidget from "./concierge-widget";
import RoomCarousel from "./room-carousel";

type JsonRecord = Record<string, unknown>;
type HomepageSectionKey =
  "accommodations" | "experiences" | "facilities" | "offers" | "guestStories";
type HomepageSectionContent = {
  enabled: boolean;
  eyebrow: string;
  heading: string;
  description: string;
  asideHeading: string;
  actionLabel: string;
  emptyMessage: string;
};
type HomepageSections = Record<HomepageSectionKey, HomepageSectionContent>;
type ContentBlock =
  | {
      type: "content";
      eyebrow?: string;
      heading?: string;
      body?: string;
      imageUrl?: string;
      imageAlt?: string;
    }
  | { type: "gallery"; images: string[] };

type PageSection = {
  heading?: string;
  body?: string;
  imageUrl?: string;
  imageAlt?: string;
  eyebrow?: string;
};
type WebsiteData = {
  resort: { id: string; name: string; slug: string; timezone: string; currency: string };
  settings: {
    locale: string;
    supportedLocales: string[];
    template: string;
    branding: JsonRecord;
    navigation: unknown;
    socialLinks: JsonRecord;
    seoDefaults: JsonRecord;
  } | null;
  page: {
    locale: string;
    type: string;
    slug: string;
    title: string;
    excerpt: string | null;
    content: unknown;
    heroImage: string | null;
    seoTitle: string | null;
    seoDescription: string | null;
  };
  featuredPages: Array<{
    id: string;
    type: string;
    slug: string;
    title: string;
    excerpt: string | null;
    heroImage: string | null;
    content: unknown;
  }>;
  roomTypes?: Array<{
    id: string;
    name: string;
    description: string | null;
    imageUrl: string | null;
  }>;
};
type WebsiteLoadError =
  | { type: "api-not-configured" }
  | { type: "unreachable" }
  | { type: "http"; status: number }
  | { type: "invalid-response" }
  | { type: "tenant-not-configured" };
type WebsiteLoadResult = { data: WebsiteData | null; error?: WebsiteLoadError };

function record(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const DEFAULT_HOMEPAGE_SECTIONS: HomepageSections = {
  accommodations: {
    enabled: true,
    eyebrow: "OUR ACCOMMODATIONS",
    heading: "Refined living, ocean views",
    description: "Find a room or hideaway made for a restful, memorable stay.",
    asideHeading: "",
    actionLabel: "View all accommodations",
    emptyMessage: "No accommodations have been published yet.",
  },
  experiences: {
    enabled: true,
    eyebrow: "RESORT EXPERIENCES",
    heading: "Curated for every generation",
    description: "Discover thoughtful ways to make your time here your own.",
    asideHeading: "Make memories that stay with you",
    actionLabel: "Explore experiences",
    emptyMessage: "",
  },
  facilities: {
    enabled: true,
    eyebrow: "THE RESORT AT A GLANCE",
    heading: "A little something for everyone",
    description: "",
    asideHeading: "",
    actionLabel: "",
    emptyMessage: "",
  },
  offers: {
    enabled: true,
    eyebrow: "LIMITED OFFERS",
    heading: "Elevate your escape",
    description: "Explore thoughtful invitations for your next stay.",
    asideHeading: "",
    actionLabel: "View this offer",
    emptyMessage: "",
  },
  guestStories: {
    enabled: true,
    eyebrow: "GUEST STORIES",
    heading: "World-Class Memories",
    description: "Thoughtful stays remembered long after the journey home.",
    asideHeading: "",
    actionLabel: "",
    emptyMessage: "",
  },
};
const FALLBACK_GUEST_STORY = {
  id: "fallback-guest-story",
  type: "review",
  slug: "guest-stories",
  title: "A stay to remember",
  excerpt: "A thoughtful welcome, a peaceful room and time to properly unwind.",
  heroImage: null,
  content: {
    reviewRating: 5,
    reviewAuthor: "A guest",
    sections: [
      {
        body: "A thoughtful welcome, a peaceful room and time to properly unwind.",
      },
    ],
  },
};
const HERO_EXTERIOR_FALLBACK =
  "https://images.unsplash.com/photo-1520250497591-112f2f40a3f4?auto=format&fit=crop&w=2200&q=85";
const PAGE_TOPIC_IMAGES: Record<string, string> = {
  about:
    "https://images.unsplash.com/photo-1520250497591-112f2f40a3f4?auto=format&fit=crop&w=1800&q=80",
  rooms:
    "https://images.unsplash.com/photo-1611892440504-42a792e24d32?auto=format&fit=crop&w=1800&q=80",
  room: "https://images.unsplash.com/photo-1611892440504-42a792e24d32?auto=format&fit=crop&w=1800&q=80",
  gallery:
    "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1800&q=80",
  dining:
    "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1800&q=80",
  activities:
    "https://images.unsplash.com/photo-1473116763249-2faaef81ccda?auto=format&fit=crop&w=1800&q=80",
  activity:
    "https://images.unsplash.com/photo-1473116763249-2faaef81ccda?auto=format&fit=crop&w=1800&q=80",
  wellness:
    "https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=1800&q=80",
  experiences:
    "https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=1800&q=80",
  package:
    "https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=1800&q=80",
  offers:
    "https://images.unsplash.com/photo-1510798831971-661eb04b3739?auto=format&fit=crop&w=1800&q=80",
  offer:
    "https://images.unsplash.com/photo-1510798831971-661eb04b3739?auto=format&fit=crop&w=1800&q=80",
  location:
    "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1800&q=80",
  contact:
    "https://images.unsplash.com/photo-1499244571948-7ccddb3583f1?auto=format&fit=crop&w=1800&q=80",
  journal:
    "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1800&q=80",
  blog: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1800&q=80",
  "guest-stories":
    "https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=1800&q=80",
  review:
    "https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=1800&q=80",
  policy:
    "https://images.unsplash.com/photo-1520250497591-112f2f40a3f4?auto=format&fit=crop&w=1800&q=80",
};
const PAGE_SECTION_IMAGE_FALLBACKS: Record<string, string[]> = {
  default: [
    "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1600210492493-0946911123ea?auto=format&fit=crop&w=1200&q=80",
  ],
  about: [
    "https://images.unsplash.com/photo-1445019980597-93fa8acb246c?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=1200&q=80",
  ],
  rooms: [
    "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1600210492493-0946911123ea?auto=format&fit=crop&w=1200&q=80",
  ],
  room: [
    "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1600210492493-0946911123ea?auto=format&fit=crop&w=1200&q=80",
  ],
  activities: [
    "https://images.unsplash.com/photo-1500375592092-40eb2168fd21?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=1200&q=80",
  ],
  activity: [
    "https://images.unsplash.com/photo-1500375592092-40eb2168fd21?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=1200&q=80",
  ],
  dining: [
    "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1200&q=80",
  ],
  wellness: [
    "https://images.unsplash.com/photo-1540555700478-4be289fbecef?auto=format&fit=crop&w=1200&q=80",
  ],
  "guest-stories": [
    "https://images.unsplash.com/photo-1511988617509-a57c8a288659?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1528605248644-14dd04022da1?auto=format&fit=crop&w=1200&q=80",
  ],
  review: [
    "https://images.unsplash.com/photo-1511988617509-a57c8a288659?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1528605248644-14dd04022da1?auto=format&fit=crop&w=1200&q=80",
  ],
  experiences: [
    "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1200&q=80",
  ],
  package: [
    "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1200&q=80",
  ],
  offers: [
    "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1200&q=80",
  ],
  offer: [
    "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1200&q=80",
  ],
  location: [
    "https://images.unsplash.com/photo-1518837695005-2083093ee35b?auto=format&fit=crop&w=1200&q=80",
  ],
  journal: [
    "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1200&q=80",
  ],
  blog: [
    "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=1200&q=80",
    "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1200&q=80",
  ],
};
const RELATED_PAGE_TYPE_ORDER: Record<string, string[]> = {
  about: ["room", "dining", "wellness", "activity"],
  rooms: ["room", "wellness", "dining", "offer"],
  room: ["room", "dining", "wellness", "activity"],
  gallery: ["activity", "dining", "wellness", "room"],
  dining: ["activity", "wellness", "package", "room"],
  activities: ["package", "wellness", "dining", "room"],
  activity: ["package", "wellness", "dining", "room"],
  wellness: ["room", "dining", "activity", "offer"],
  experiences: ["activity", "room", "dining", "wellness"],
  package: ["activity", "room", "dining", "wellness"],
  offers: ["room", "package", "dining", "wellness"],
  offer: ["room", "package", "dining", "wellness"],
  location: ["activity", "dining", "room", "wellness"],
  contact: ["location", "room", "dining", "wellness"],
  journal: ["activity", "dining", "wellness", "room"],
  blog: ["activity", "dining", "wellness", "room"],
  "guest-stories": ["room", "dining", "wellness", "activity"],
  review: ["room", "dining", "wellness", "activity"],
  policy: ["room", "offer", "dining", "wellness"],
};
const HERO_INTERIOR_FALLBACKS = [
  "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1000&q=80",
  "https://images.unsplash.com/photo-1600210492493-0946911123ea?auto=format&fit=crop&w=1000&q=80",
  "https://images.unsplash.com/photo-1616486029423-aaa4789e8c9a?auto=format&fit=crop&w=1000&q=80",
];
const HERO_INTERIOR_CAPTIONS = [
  {
    title: "The Art of Living",
    description: "Thoughtfully designed interiors.",
  },
  {
    title: "Luxury Suites",
    description: "Comfort meets timeless elegance.",
  },
  {
    title: "Serene Spaces",
    description: "Experience peaceful sophistication.",
  },
];

function pageTopicImage(page: { slug: string; type: string }): string {
  return (
    PAGE_TOPIC_IMAGES[page.slug.toLowerCase()] ??
    PAGE_TOPIC_IMAGES[page.type.toLowerCase()] ??
    HERO_EXTERIOR_FALLBACK
  );
}

function homepageSectionsFromContent(content: JsonRecord): HomepageSections {
  const savedSections = record(content.homepageSections);
  return Object.fromEntries(
    Object.entries(DEFAULT_HOMEPAGE_SECTIONS).map(([key, fallback]) => {
      const saved = record(savedSections[key]);
      return [
        key,
        {
          enabled: typeof saved.enabled === "boolean" ? saved.enabled : fallback.enabled,
          eyebrow: typeof saved.eyebrow === "string" ? saved.eyebrow : fallback.eyebrow,
          heading: typeof saved.heading === "string" ? saved.heading : fallback.heading,
          description:
            typeof saved.description === "string" ? saved.description : fallback.description,
          asideHeading:
            typeof saved.asideHeading === "string" ? saved.asideHeading : fallback.asideHeading,
          actionLabel:
            typeof saved.actionLabel === "string" ? saved.actionLabel : fallback.actionLabel,
          emptyMessage:
            typeof saved.emptyMessage === "string" ? saved.emptyMessage : fallback.emptyMessage,
        },
      ];
    }),
  ) as HomepageSections;
}

function contentBlocks(content: JsonRecord): ContentBlock[] {
  if (Array.isArray(content.blocks)) {
    return content.blocks.flatMap((value): ContentBlock[] => {
      const block = record(value);
      if (block.type === "gallery") {
        return [
          {
            type: "gallery",
            images: Array.isArray(block.images)
              ? block.images.filter((image): image is string => typeof image === "string")
              : [],
          },
        ];
      }
      if (block.type === "content") {
        return [
          {
            type: "content",
            eyebrow: text(block.eyebrow),
            heading: text(block.heading),
            body: text(block.body),
            imageUrl: text(block.imageUrl),
            imageAlt: text(block.imageAlt),
          },
        ];
      }
      return [];
    });
  }
  const sections = Array.isArray(content.sections) ? (content.sections as PageSection[]) : [];
  const blocks: ContentBlock[] = sections.map((section) => ({ type: "content", ...section }));
  const gallery = Array.isArray(content.gallery)
    ? content.gallery.filter((image): image is string => typeof image === "string")
    : [];
  if (gallery.length) blocks.push({ type: "gallery", images: gallery });
  return blocks;
}

function pageIntro(page: WebsiteData["featuredPages"][number]): string {
  const content = record(page.content);
  return page.excerpt || text(content.intro);
}

function pageDescription(page: WebsiteData["featuredPages"][number]): string {
  const content = record(page.content);
  const contentBlock = contentBlocks(content).find(
    (block) => block.type === "content" && Boolean(block.body?.trim()),
  );
  if (contentBlock?.type === "content" && contentBlock.body) return contentBlock.body;
  if (Array.isArray(content.sections)) {
    const firstSection = record(content.sections[0]);
    if (typeof firstSection.body === "string") return firstSection.body;
  }
  return pageIntro(page);
}

function pageReviewRating(page: WebsiteData["featuredPages"][number]): number {
  const rating = record(page.content).reviewRating;
  return typeof rating === "number" && Number.isInteger(rating) && rating >= 1 && rating <= 5
    ? rating
    : 5;
}

function pageImage(page: WebsiteData["featuredPages"][number]): string | undefined {
  const content = record(page.content);
  const directImage = safeUrl(page.heroImage) ?? safeUrl(content.heroImage);
  if (directImage && !isVideoUrl(directImage)) return directImage;
  for (const block of contentBlocks(content)) {
    if (block.type === "content") {
      const image = safeUrl(block.imageUrl);
      if (image && !isVideoUrl(image)) return image;
    } else {
      const image = block.images.map(safeUrl).find((url) => url && !isVideoUrl(url));
      if (image) return image;
    }
  }
  return undefined;
}

function ResortIcon({ kind }: { kind: string }) {
  const type = kind.toLowerCase();
  return (
    <svg
      className="site-icon-svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {type.includes("dining") ? (
        <>
          <path d="M6 3v7m-3-7v4a3 3 0 0 0 6 0V3m-3 7v11" />
          <path d="M17 3v18m0-18c3 2 3 8 0 10" />
        </>
      ) : type.includes("wellness") || type.includes("spa") ? (
        <>
          <path d="m12 2 1.7 6.3L20 10l-6.3 1.7L12 18l-1.7-6.3L4 10l6.3-1.7L12 2Z" />
          <path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" />
        </>
      ) : type.includes("stay") || type.includes("room") || type.includes("villa") ? (
        <>
          <path d="m3 10 9-7 9 7" />
          <path d="M5 9v12h14V9M9 21v-7h6v7" />
        </>
      ) : type.includes("experience") || type.includes("activity") || type.includes("package") ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="m15.5 8.5-2.4 4.6-4.6 2.4 2.4-4.6 4.6-2.4Z" />
        </>
      ) : (
        <>
          <path d="M20 4c-9 0-15 4-15 11a5 5 0 0 0 5 5c7 0 11-6 10-16Z" />
          <path d="M5 20c3-5 6-8 11-11" />
        </>
      )}
    </svg>
  );
}

function SocialIcon({ name }: { name: string }) {
  const type = name.toLowerCase();
  return (
    <svg
      className="site-social-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {type.includes("instagram") ? (
        <>
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r=".7" fill="currentColor" />
        </>
      ) : type.includes("facebook") ? (
        <path d="M14 21v-8h3l.5-3H14V8c0-1 .4-1.5 1.5-1.5H18V3.2c-.8-.1-1.8-.2-2.8-.2-3 0-4.8 1.8-4.8 5v2H7.5v3h2.9v8H14Z" />
      ) : (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M9 15 15 9M9 9h6v6" />
        </>
      )}
    </svg>
  );
}

function safeUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function isVideoUrl(value: string): boolean {
  try {
    return /\.(mp4|webm|mov)$/i.test(new URL(value).pathname);
  } catch {
    return false;
  }
}

function safeColor(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
}

export function isLocalHost(host: string | null): boolean {
  if (!host) return true;
  const normalized = host.toLowerCase();
  const hostname = normalized.startsWith("[")
    ? normalized.slice(1, normalized.indexOf("]"))
    : normalized.split(":")[0];
  return ["localhost", "127.0.0.1", "::1"].includes(hostname);
}

export function configuredLocalResortSlug(host: string | null): string | undefined {
  if (process.env.NODE_ENV === "production" || !isLocalHost(host)) return undefined;
  return process.env.RESORT_SLUG?.trim() || undefined;
}

export async function loadWebsite(path: string, locale?: string): Promise<WebsiteLoadResult> {
  const headersList = await headers();
  const host = headersList.get("host");
  const resortSlug = configuredLocalResortSlug(host);
  if (process.env.NODE_ENV !== "production" && isLocalHost(host) && !resortSlug) {
    return { data: null, error: { type: "tenant-not-configured" } };
  }
  const configuredBaseUrl =
    process.env.INTERNAL_API_URL?.trim() || process.env.NEXT_PUBLIC_API_URL?.trim();
  const baseUrl =
    configuredBaseUrl ||
    (process.env.NODE_ENV === "production" ? undefined : "http://localhost:3001/api");
  if (!baseUrl) {
    console.error(
      "Set INTERNAL_API_URL or NEXT_PUBLIC_API_URL to the deployed API base before serving the public website",
    );
    return { data: null, error: { type: "api-not-configured" } } satisfies WebsiteLoadResult;
  }
  const query = new URLSearchParams({ path, domain: host ?? "" });
  if (resortSlug) query.set("resort", resortSlug);
  if (locale) query.set("locale", locale);
  let response: Response;
  try {
    response = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/website/public?${query}`, {
      cache: "no-store",
    });
  } catch (error) {
    console.error("Could not reach the ResortOS API while loading the public website", error);
    return { data: null, error: { type: "unreachable" } } satisfies WebsiteLoadResult;
  }
  if (response.status === 404) return { data: null };
  if (!response.ok) {
    console.error(`The ResortOS API returned HTTP ${response.status} for public website content`);
    return {
      data: null,
      error: { type: "http", status: response.status },
    } satisfies WebsiteLoadResult;
  }
  try {
    return { data: (await response.json()) as WebsiteData } satisfies WebsiteLoadResult;
  } catch (error) {
    console.error("The ResortOS API returned invalid public website data", error);
    return { data: null, error: { type: "invalid-response" } } satisfies WebsiteLoadResult;
  }
}

export function WebsitePageView({
  data,
  error,
}: {
  data: WebsiteData | null;
  error?: WebsiteLoadError;
}) {
  if (!data) {
    return (
      <main className="site-empty">
        <p className="site-kicker">A MORE PERSONAL WAY TO GET AWAY</p>
        {error?.type === "api-not-configured" ? (
          <>
            <h1>ResortOS API URL is not configured</h1>
            <p>
              Set <code>INTERNAL_API_URL</code> or <code>NEXT_PUBLIC_API_URL</code> in the Vercel
              project to your deployed API base ending in <code>/api</code>, then redeploy. Set{" "}
              <code>NEXT_PUBLIC_API_URL</code> for browser-facing features as well.
            </p>
          </>
        ) : error?.type === "unreachable" ? (
          <>
            <h1>ResortOS API is not reachable</h1>
            {process.env.NODE_ENV === "production" ? (
              <p>
                The deployed API could not be reached. Confirm it is running and that its configured
                URL is accessible from this Vercel project.
              </p>
            ) : (
              <p>
                The public website needs the API to load resort content. Start it with{" "}
                <code>pnpm dev:api</code>, then refresh this page.
              </p>
            )}
          </>
        ) : error?.type === "tenant-not-configured" ? (
          <>
            <h1>Choose a local resort</h1>
            <p>
              Set <code>RESORT_SLUG</code> in <code>apps/public-web/.env.local</code>, then restart
              the public website.
            </p>
          </>
        ) : error?.type === "http" ? (
          <>
            <h1>Resort website could not load</h1>
            <p>
              The API responded with HTTP {error.status}. Check that the API and its database are
              available, then refresh.
            </p>
          </>
        ) : error?.type === "invalid-response" ? (
          <>
            <h1>Resort website returned invalid data</h1>
            <p>The API response could not be read. Check the API logs, then refresh this page.</p>
          </>
        ) : (
          <>
            <h1>Your next stay starts here.</h1>
            <p>This resort website is not available on this domain.</p>
          </>
        )}
      </main>
    );
  }

  const settings = data.settings;
  const branding = record(settings?.branding);
  const content = record(data.page.content);
  const blocks = contentBlocks(content);
  const isHome = data.page.type === "home" || data.page.slug === "home";
  const usedImageKeys = new Set<string>();
  const uniqueImage = (value: unknown): string | undefined => {
    const image = safeUrl(value);
    if (!image) return undefined;
    const parsed = new URL(image);
    const key = `${parsed.origin}${parsed.pathname}`;
    if (usedImageKeys.has(key)) return undefined;
    usedImageKeys.add(key);
    return image;
  };
  const homepageSections = homepageSectionsFromContent(content);
  const navigation = Array.isArray(settings?.navigation)
    ? (settings.navigation as Array<{ label?: string; href?: string }>)
    : [];
  const pageHeroImage = uniqueImage(data.page.heroImage ?? content.heroImage);
  const heroMedia =
    pageHeroImage ??
    (isHome
      ? (uniqueImage(branding.heroImage) ?? uniqueImage(HERO_EXTERIOR_FALLBACK))
      : uniqueImage(pageTopicImage(data.page)));
  const heroVideo = heroMedia && isVideoUrl(heroMedia) ? heroMedia : undefined;
  const heroImage = heroMedia && !heroVideo ? heroMedia : undefined;
  const route = (slug: string) => {
    if (/^(mailto:|tel:)/i.test(slug)) return slug;
    return slug === "home" ? "/" : `/${slug}`;
  };
  const style = {
    "--site-ink": safeColor(branding.inkColor, "#243630"),
    "--site-accent": safeColor(branding.accentColor, "#c5a54b"),
    "--site-paper": safeColor(branding.backgroundColor, "#f7f5f0"),
  } as CSSProperties;
  const template = ["coastal-editorial", "garden-retreat", "modern-minimal"].includes(
    settings?.template ?? "",
  )
    ? settings!.template
    : "coastal-editorial";
  const contactEmail = text(branding.contactEmail);
  const contactPhone = text(branding.contactPhone);
  const featured = data.featuredPages.filter((item) => item.slug !== data.page.slug);
  const publishedRooms = featured.filter((item) => item.type === "room");
  const roomPhotoCandidates = (data.roomTypes ?? []).map((room) => ({
    imageUrl: room.imageUrl,
    description: room.description,
  }));
  const heroEditorialImages = isHome
    ? [
        ...HERO_INTERIOR_FALLBACKS.map((imageUrl) => ({ imageUrl, description: null })),
        ...roomPhotoCandidates,
      ].reduce<
        Array<{
          imageUrl: string;
          description: string;
          title: string;
        }>
      >((images, candidate) => {
        if (images.length >= HERO_INTERIOR_CAPTIONS.length) return images;
        const imageUrl = uniqueImage(candidate.imageUrl);
        if (!imageUrl) return images;
        const caption = HERO_INTERIOR_CAPTIONS[images.length];
        images.push({
          imageUrl,
          title: caption.title,
          description: candidate.description || caption.description,
        });
        return images;
      }, [])
    : [];
  const roomImages = new Map(
    (isHome && homepageSections.accommodations.enabled ? publishedRooms : []).map((page) => [
      page.id,
      uniqueImage(pageImage(page)),
    ]),
  );
  let contentSectionIndex = 0;
  const displayBlocks = blocks.map((block): ContentBlock => {
    if (block.type === "gallery") {
      return {
        ...block,
        images: block.images.filter((image) => Boolean(uniqueImage(image))),
      };
    }
    const pageSectionImages =
      PAGE_SECTION_IMAGE_FALLBACKS[data.page.slug.toLowerCase()] ??
      PAGE_SECTION_IMAGE_FALLBACKS[data.page.type.toLowerCase()] ??
      PAGE_SECTION_IMAGE_FALLBACKS.default;
    const fallbackImage = pageSectionImages[contentSectionIndex] ?? pageSectionImages[0];
    contentSectionIndex += 1;
    return {
      ...block,
      imageUrl: uniqueImage(block.imageUrl) ?? (!isHome ? uniqueImage(fallbackImage) : undefined),
    };
  });
  const relatedPageTypeOrder = RELATED_PAGE_TYPE_ORDER[data.page.slug.toLowerCase()] ??
    RELATED_PAGE_TYPE_ORDER[data.page.type.toLowerCase()] ?? [
      "room",
      "dining",
      "wellness",
      "activity",
      "package",
      "offer",
    ];
  const relatedPages = isHome
    ? []
    : featured
        .map((page) => ({ page, imageUrl: pageImage(page) ?? pageTopicImage(page) }))
        .sort((left, right) => {
          const leftPriority = relatedPageTypeOrder.indexOf(left.page.type.toLowerCase());
          const rightPriority = relatedPageTypeOrder.indexOf(right.page.type.toLowerCase());
          return (
            (leftPriority < 0 ? relatedPageTypeOrder.length : leftPriority) -
            (rightPriority < 0 ? relatedPageTypeOrder.length : rightPriority)
          );
        })
        .slice(0, 2);
  const experiences = featured.filter((item) => ["activity", "package"].includes(item.type));
  const facilities = featured.filter((item) =>
    ["facility", "wellness", "dining"].includes(item.type),
  );
  const resortAmenities = [
    ...facilities.slice(0, 4).map((item) => ({
      id: item.id,
      title: item.title,
      href: item.slug,
      type: item.type,
      description: pageIntro(item),
    })),
    ...navigation
      .filter(
        (item) =>
          item.label &&
          item.href &&
          /^(stay|rooms?|dining|wellness|spa|experiences?)$/i.test(item.label.trim()),
      )
      .map((item, index) => ({
        id: `navigation-${index}`,
        title: item.label!,
        href: item.href!,
        type: item.label!.toLowerCase(),
        description: `Discover ${item.label!.toLowerCase()} at ${data.resort.name}.`,
      })),
  ]
    .filter(
      (item, index, items) =>
        items.findIndex((candidate) => candidate.href === item.href) === index,
    )
    .slice(0, 4);
  const offers = featured.filter((item) => item.type === "offer");
  const guestStories = featured.filter((item) => item.type === "review");
  const currentPageReview =
    data.page.type === "review" ? { ...data.page, id: `page-${data.page.slug}` } : undefined;
  const featuredGuestStory = guestStories[0] ?? currentPageReview;
  const guestStory = featuredGuestStory ?? FALLBACK_GUEST_STORY;
  const guestStoryHref = featuredGuestStory ? route(guestStory.slug) : undefined;
  const highlights = featured.filter((item) =>
    ["facility", "wellness", "dining", "activity", "package"].includes(item.type),
  );
  const homepagePillars = [
    ...highlights.map((item) => ({
      id: item.id,
      title: item.title,
      href: item.slug,
      type: item.type,
    })),
    ...resortAmenities,
  ]
    .filter(
      (item, index, items) =>
        items.findIndex((candidate) => candidate.href === item.href) === index,
    )
    .slice(0, 5);
  const experienceFeatureImage =
    isHome && homepageSections.experiences.enabled && experiences[0]
      ? uniqueImage(pageImage(experiences[0]))
      : undefined;
  const experienceHighlights = [
    ...experiences.slice(1).map((item) => ({
      id: item.id,
      title: item.title,
      href: item.slug,
      type: item.type,
      imageUrl: pageImage(item),
    })),
    ...facilities.map((item) => ({
      id: item.id,
      title: item.title,
      href: item.slug,
      type: item.type,
      imageUrl: pageImage(item),
    })),
    ...resortAmenities.map((item) => ({ ...item, imageUrl: undefined })),
  ]
    .filter(
      (item, index, items) =>
        items.findIndex((candidate) => candidate.href === item.href) === index,
    )
    .slice(0, 3);
  const visibleExperienceHighlights = experienceHighlights.map((item) => ({
    ...item,
    imageUrl:
      isHome && homepageSections.experiences.enabled ? uniqueImage(item.imageUrl) : undefined,
  }));
  const offerImages = new Map(
    (isHome && homepageSections.offers.enabled ? offers.slice(0, 1) : []).map((item) => [
      item.id,
      uniqueImage(pageImage(item)),
    ]),
  );
  const excludedRoomImages = [
    heroMedia && !isVideoUrl(heroMedia) ? heroMedia : undefined,
    ...heroEditorialImages.map((item) => item.imageUrl),
    ...displayBlocks.flatMap((block) =>
      block.type === "gallery" ? block.images : [block.imageUrl],
    ),
    experienceFeatureImage,
    ...visibleExperienceHighlights.map((item) => item.imageUrl),
    ...offerImages.values(),
  ].filter((image): image is string => typeof image === "string" && !isVideoUrl(image));
  const bookingHref = route("booking");

  return (
    <div className={`resort-site template-${template}`} lang={data.page.locale} style={style}>
      <div className="site-topline">
        <span>{text(branding.announcement) || `Welcome to ${data.resort.name}`}</span>
        <span className="site-topline-right">
          {contactPhone && <a href={`tel:${contactPhone}`}>{contactPhone}</a>}
          {contactEmail && <a href={`mailto:${contactEmail}`}>Contact</a>}
        </span>
      </div>
      <header className="site-header">
        <Link className="site-brand" href={route("home")} aria-label="Velora Cove home">
          <img className="site-logo" src="/velora-cove-logo.svg" alt="Velora Cove" />
        </Link>
        <nav className="site-nav" aria-label="Main navigation">
          {navigation.map((item, index) => {
            const href = text(item.href);
            if (!item.label || !href) return null;
            return (
              <Link key={`${item.label}-${index}`} href={route(href.replace(/^\/+/, ""))}>
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="site-header-actions">
          <span className="site-currency">{data.resort.currency}</span>
          <Link className="site-book" href={bookingHref}>
            Book your stay
            <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </header>

      <main className={isHome ? "site-home-main" : undefined}>
        <section
          className={`site-hero ${heroMedia ? "has-image" : ""} ${isHome ? "site-hero-home" : "site-hero-inner"}`}
        >
          {heroVideo ? (
            <video
              className="site-hero-image site-hero-video"
              src={heroVideo}
              controls
              playsInline
              preload="metadata"
              aria-label={`${data.page.title} hero video`}
            />
          ) : (
            heroImage && <img className="site-hero-image" src={heroImage} alt="" />
          )}
          <div className="site-hero-shade" />
          <div className="site-hero-copy">
            <p className="site-kicker">
              {text(content.eyebrow) || (isHome ? "AN EXCEPTIONAL ESCAPE" : data.resort.name)}
            </p>
            <h1>
              {data.page.title || (isHome ? "Where Luxury Meets Serenity" : data.resort.name)}
            </h1>
            <p>
              {data.page.excerpt ||
                text(content.intro) ||
                (isHome
                  ? "Discover a world of refined comfort, breathtaking surroundings, and unforgettable resort experiences."
                  : "")}
            </p>
            <Link className="site-hero-link" href={route(text(content.ctaHref) || "booking")}>
              {text(content.ctaLabel) || (isHome ? "Explore Our Resort" : "Find your stay")}
              <span aria-hidden="true">↗</span>
            </Link>
            {isHome && (
              <a className="site-hero-secondary" href="#discover">
                Discover Our Rooms <span aria-hidden="true">↓</span>
              </a>
            )}
          </div>
          {isHome && heroEditorialImages.length > 0 && (
            <aside className="site-hero-editorial" aria-label="Resort interiors">
              {heroEditorialImages.map((item, index) => (
                <figure className="site-hero-editorial-item" key={item.imageUrl}>
                  <img src={item.imageUrl} alt={item.title} loading="lazy" decoding="async" />
                  <figcaption>
                    <span className="site-hero-editorial-number">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="site-hero-editorial-copy">
                      <strong>{item.title}</strong>
                      <small>{item.description}</small>
                    </span>
                  </figcaption>
                </figure>
              ))}
            </aside>
          )}
          {!isHome && (
            <span className="site-hero-caption">
              {text(content.caption) || "A considered escape, shaped by its setting"}
            </span>
          )}
        </section>

        {isHome && (
          <>
            <div className="site-search-section">
              <form
                className="site-search-bar"
                action={bookingHref}
                method="get"
                aria-label="Search stays"
              >
                <label>
                  <span>Check in</span>
                  <input type="date" name="checkIn" required />
                </label>
                <label>
                  <span>Check out</span>
                  <input type="date" name="checkOut" required />
                </label>
                <fieldset className="site-search-guests">
                  <legend>Guests</legend>
                  <label>
                    <span>Adults</span>
                    <select name="adults" defaultValue="2">
                      {[1, 2, 3, 4, 5, 6].map((count) => (
                        <option key={count} value={count}>
                          {count}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Children</span>
                    <select name="children" defaultValue="0">
                      {[0, 1, 2, 3, 4].map((count) => (
                        <option key={count} value={count}>
                          {count}
                        </option>
                      ))}
                    </select>
                  </label>
                </fieldset>
                <label>
                  <span>Rooms</span>
                  <select name="rooms" defaultValue="1">
                    {[1, 2, 3, 4, 5].map((count) => (
                      <option key={count} value={count}>
                        {count} {count === 1 ? "room" : "rooms"}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit">
                  Check availability <span aria-hidden="true">↗</span>
                </button>
              </form>
            </div>

            {homepagePillars.length > 0 && (
              <section className="site-highlights" aria-label="Resort highlights">
                <p className="site-kicker">A STAY, THOUGHTFULLY CONSIDERED</p>
                <div className="site-highlight-list">
                  {homepagePillars.map((item) => (
                    <Link
                      className="site-highlight"
                      href={route(item.href.replace(/^\/+/, ""))}
                      key={item.id}
                    >
                      <span className="site-highlight-icon" aria-hidden="true">
                        <ResortIcon kind={item.type} />
                      </span>
                      <strong>{item.title}</strong>
                      <small>{item.type.replaceAll("_", " ")}</small>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {homepageSections.accommodations.enabled && (
              <section className="site-home-section site-accommodations" id="discover">
                <div className="site-home-intro">
                  {homepageSections.accommodations.eyebrow && (
                    <p className="site-kicker">{homepageSections.accommodations.eyebrow}</p>
                  )}
                  {homepageSections.accommodations.heading && (
                    <h2>{homepageSections.accommodations.heading}</h2>
                  )}
                  {homepageSections.accommodations.description && (
                    <p>{homepageSections.accommodations.description}</p>
                  )}
                  {homepageSections.accommodations.actionLabel && (
                    <Link className="site-text-link" href={route("rooms")}>
                      {homepageSections.accommodations.actionLabel}{" "}
                      <span aria-hidden="true">→</span>
                    </Link>
                  )}
                </div>
                <RoomCarousel
                  resortSlug={data.resort.slug}
                  bookingHref={bookingHref}
                  excludedImageUrls={excludedRoomImages}
                  publishedRooms={publishedRooms.map((page) => ({
                    id: page.id,
                    title: page.title,
                    href: route(page.slug),
                    excerpt: page.excerpt,
                    imageUrl: roomImages.get(page.id) ?? null,
                  }))}
                />
              </section>
            )}
          </>
        )}

        {text(content.intro) && data.page.slug !== "home" && (
          <section className="site-intro">
            <p className="site-kicker">THE STORY</p>
            <h2>{text(content.intro)}</h2>
          </section>
        )}

        {displayBlocks.length > 0 && (
          <section
            className={`site-sections ${isHome ? "site-home-cms-sections" : "site-inner-cms-sections"}`}
          >
            {displayBlocks.map((block, index) => {
              if (block.type === "gallery") {
                return (
                  <div
                    className="site-gallery"
                    aria-label="Resort gallery"
                    key={`gallery-${index}`}
                  >
                    {block.images.slice(0, 6).map((image, imageIndex) => {
                      const url = safeUrl(image);
                      return url && isVideoUrl(url) ? (
                        <video
                          key={`${image}-${imageIndex}`}
                          src={url}
                          controls
                          playsInline
                          preload="metadata"
                          aria-label={`${data.resort.name} gallery video ${imageIndex + 1}`}
                        />
                      ) : url ? (
                        <img
                          key={`${image}-${imageIndex}`}
                          src={url}
                          alt={`${data.resort.name} gallery ${imageIndex + 1}`}
                          loading="lazy"
                        />
                      ) : null;
                    })}
                  </div>
                );
              }
              const image = safeUrl(block.imageUrl);
              const video = image && isVideoUrl(image) ? image : undefined;
              return (
                <article
                  className={`site-section ${index % 2 ? "reverse" : ""}`}
                  key={`${block.heading}-${index}`}
                >
                  {video ? (
                    <video
                      src={video}
                      controls
                      playsInline
                      preload="metadata"
                      aria-label={block.heading || "Resort video"}
                    />
                  ) : image ? (
                    <img src={image} alt={block.imageAlt || block.heading || ""} loading="lazy" />
                  ) : null}
                  <div className="site-section-copy">
                    {block.eyebrow && <p className="site-kicker">{block.eyebrow}</p>}
                    {block.heading && <h2>{block.heading}</h2>}
                    {block.body && <p>{block.body}</p>}
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {isHome && homepageSections.experiences.enabled && experiences.length > 0 && (
          <section className="site-home-section site-experiences">
            <div className="site-home-intro">
              {homepageSections.experiences.eyebrow && (
                <p className="site-kicker">{homepageSections.experiences.eyebrow}</p>
              )}
              {homepageSections.experiences.heading && (
                <h2>{homepageSections.experiences.heading}</h2>
              )}
              {homepageSections.experiences.description && (
                <p>{homepageSections.experiences.description}</p>
              )}
            </div>
            <div className="site-experience-layout">
              {(() => {
                const item = experiences[0];
                const image = experienceFeatureImage;
                return (
                  <Link className="site-experience-feature" href={route(item.slug)}>
                    {image ? (
                      <img src={image} alt="" loading="lazy" />
                    ) : (
                      <div className="site-card-placeholder" />
                    )}
                    <div>
                      <span>
                        {item.type === "package" ? "Curated experience" : "Resort experience"}
                      </span>
                      <h3>{item.title}</h3>
                      <p>{pageDescription(item)}</p>
                    </div>
                  </Link>
                );
              })()}
              <div className="site-experience-aside">
                {homepageSections.experiences.asideHeading && (
                  <h3>{homepageSections.experiences.asideHeading}</h3>
                )}
                <div className="site-experience-highlights">
                  {visibleExperienceHighlights.map((item) => {
                    const image = item.imageUrl;
                    return (
                      <Link
                        className="site-experience-highlight"
                        href={route(item.href.replace(/^\/+/, ""))}
                        key={item.id}
                      >
                        {image ? (
                          <img src={image} alt="" loading="lazy" />
                        ) : (
                          <span className="site-experience-icon-fallback">
                            <ResortIcon kind={item.type} />
                          </span>
                        )}
                        <strong>{item.title}</strong>
                        <small>{item.type.replaceAll("_", " ")}</small>
                      </Link>
                    );
                  })}
                </div>
                <Link className="site-gold-link" href={route(experiences[0].slug)}>
                  {homepageSections.experiences.actionLabel || "Explore experiences"}{" "}
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </div>
          </section>
        )}

        {isHome && homepageSections.facilities.enabled && resortAmenities.length > 0 && (
          <section className="site-home-section site-facilities">
            <div className="site-home-intro">
              {homepageSections.facilities.eyebrow && (
                <p className="site-kicker">{homepageSections.facilities.eyebrow}</p>
              )}
              {homepageSections.facilities.heading && (
                <h2>{homepageSections.facilities.heading}</h2>
              )}
              {homepageSections.facilities.description && (
                <p>{homepageSections.facilities.description}</p>
              )}
            </div>
            <div className="site-facility-list">
              {resortAmenities.map((item) => (
                <Link
                  className="site-facility"
                  href={route(item.href.replace(/^\/+/, ""))}
                  key={item.id}
                >
                  <span className="site-facility-icon" aria-hidden="true">
                    <ResortIcon kind={item.type} />
                  </span>
                  <div>
                    <h3>{item.title}</h3>
                    {item.description && <p>{item.description}</p>}
                  </div>
                  <span className="site-facility-arrow" aria-hidden="true">
                    ↗
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {isHome && homepageSections.offers.enabled && offers.length > 0 && (
          <section className="site-home-section site-offers">
            <div className="site-home-intro">
              {homepageSections.offers.eyebrow && (
                <p className="site-kicker">{homepageSections.offers.eyebrow}</p>
              )}
              {homepageSections.offers.heading && <h2>{homepageSections.offers.heading}</h2>}
              {homepageSections.offers.description && <p>{homepageSections.offers.description}</p>}
            </div>
            <div className="site-offer-grid">
              {offers.slice(0, 1).map((item) => {
                const image = offerImages.get(item.id);
                return (
                  <article className="site-offer-card" key={item.id}>
                    <div className="site-offer-media">
                      {image ? (
                        <img src={image} alt="" loading="lazy" />
                      ) : (
                        <div className="site-offer-placeholder" aria-hidden="true" />
                      )}
                    </div>
                    <div className="site-offer-copy">
                      <span className="site-offer-label">Exclusive offer</span>
                      <h3>{item.title}</h3>
                      <p>{pageDescription(item)}</p>
                      <Link className="site-text-link" href={route(item.slug)}>
                        {homepageSections.offers.actionLabel || "View this offer"}{" "}
                        <span aria-hidden="true">→</span>
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {data.page.slug === "contact" && (
          <section className="site-contact">
            <p className="site-kicker">WE WOULD LOVE TO HEAR FROM YOU</p>
            <h2>Let’s plan something memorable.</h2>
            {contactEmail && <a href={`mailto:${contactEmail}`}>{contactEmail}</a>}
            {contactPhone && <a href={`tel:${contactPhone}`}>{contactPhone}</a>}
            <ContactEnquiryForm resortSlug={data.resort.slug} />
          </section>
        )}

        {relatedPages.length > 0 && (
          <section className="site-related" aria-label="Explore more resort pages">
            <div className="site-related-heading">
              <div>
                <p className="site-kicker">EXPLORE THE COVE</p>
                <h2>Continue exploring</h2>
              </div>
              <p>Thoughtful stays, places to gather and moments to make your own.</p>
            </div>
            <div className="site-related-grid">
              {relatedPages.map(({ page, imageUrl }) => (
                <Link className="site-related-card" href={route(page.slug)} key={page.id}>
                  <img src={imageUrl} alt="" loading="lazy" decoding="async" />
                  <div className="site-related-copy">
                    <small>{page.type.replaceAll("_", " ")}</small>
                    <h3>{page.title}</h3>
                    <p>{page.excerpt || pageDescription(page)}</p>
                    <span>
                      Explore more <span aria-hidden="true">→</span>
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {(!isHome || (homepageSections.guestStories.enabled && guestStories.length > 0)) && (
          <section className="site-home-section site-guest-stories">
            <div className="site-home-intro">
              {homepageSections.guestStories.eyebrow && (
                <p className="site-kicker">{homepageSections.guestStories.eyebrow}</p>
              )}
              {homepageSections.guestStories.heading && (
                <h2>{homepageSections.guestStories.heading}</h2>
              )}
              <p>
                {homepageSections.guestStories.description ||
                  DEFAULT_HOMEPAGE_SECTIONS.guestStories.description}
              </p>
            </div>
            {guestStoryHref ? (
              <Link className="site-review-card" href={guestStoryHref} key={guestStory.id}>
                <img
                  className="site-review-avatar"
                  src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=320&q=80"
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  decoding="async"
                />
                <div className="site-review-copy">
                  <span
                    className="site-review-stars"
                    aria-label={`${pageReviewRating(guestStory)} out of 5 stars`}
                  >
                    {"★".repeat(pageReviewRating(guestStory))}
                    {"☆".repeat(5 - pageReviewRating(guestStory))}
                  </span>
                  <p>{pageDescription(guestStory)}</p>
                  <small>
                    {text(record(guestStory.content).reviewAuthor) ||
                      `${data.resort.name} guest story`}
                  </small>
                </div>
              </Link>
            ) : (
              <article className="site-review-card">
                <img
                  className="site-review-avatar"
                  src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=320&q=80"
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  decoding="async"
                />
                <div className="site-review-copy">
                  <span
                    className="site-review-stars"
                    aria-label={`${pageReviewRating(guestStory)} out of 5 stars`}
                  >
                    {"★".repeat(pageReviewRating(guestStory))}
                    {"☆".repeat(5 - pageReviewRating(guestStory))}
                  </span>
                  <p>{pageDescription(guestStory)}</p>
                  <small>
                    {text(record(guestStory.content).reviewAuthor) ||
                      `${data.resort.name} guest story`}
                  </small>
                </div>
              </article>
            )}
            <div className="site-review-awards-wrap">
              <ul className="site-review-awards" aria-label="Resort awards">
                <li className="site-review-award">
                  <span className="site-review-award-mark" aria-hidden="true">
                    ★
                  </span>
                  <strong>Travelers’ Choice</strong>
                  <span>2026 Winner</span>
                </li>
                <li className="site-review-award">
                  <span className="site-review-award-mark" aria-hidden="true">
                    5★
                  </span>
                  <strong>Forbes Travel Guide</strong>
                  <span>5-Star Rated</span>
                </li>
                <li className="site-review-award">
                  <span className="site-review-award-mark" aria-hidden="true">
                    ✓
                  </span>
                  <strong>Eco-Luxury</strong>
                  <span>Best All-Age Resort</span>
                </li>
              </ul>
            </div>
          </section>
        )}
      </main>

      <footer className="site-footer">
        <div className="site-footer-banner">
          <div>
            <p className="site-kicker">A NOTE FROM {data.resort.name.toUpperCase()}</p>
            <h2>Stay in touch with the resort.</h2>
          </div>
          {contactEmail ? (
            <FooterUpdateRequest resortName={data.resort.name} contactEmail={contactEmail} />
          ) : (
            <Link className="site-footer-contact-link" href={route("contact")}>
              Contact the resort <span aria-hidden="true">↗</span>
            </Link>
          )}
        </div>
        <div className="site-footer-columns">
          <div className="site-footer-brand-column">
            <Link
              className="site-brand footer-brand"
              href={route("home")}
              aria-label="Velora Cove home"
            >
              <img className="site-logo" src="/velora-cove-logo.svg" alt="Velora Cove" />
            </Link>
            <p>{text(branding.footerNote) || "Thoughtful stays, rooted in place."}</p>
          </div>
          {[
            { title: "The resort", items: navigation.slice(0, 3) },
            { title: "Explore", items: navigation.slice(3, 6) },
          ].map((group) => (
            <nav className="site-footer-link-group" aria-label={group.title} key={group.title}>
              <h3>{group.title}</h3>
              <div className="site-footer-links">
                {group.items.map((item, index) =>
                  item.label && item.href ? (
                    <Link key={`${item.href}-${index}`} href={route(item.href.replace(/^\/+/, ""))}>
                      {item.label}
                    </Link>
                  ) : null,
                )}
              </div>
            </nav>
          ))}
          <div className="site-footer-contact">
            <h3>Contact</h3>
            {contactPhone && <a href={`tel:${contactPhone}`}>{contactPhone}</a>}
            {contactEmail && <a href={`mailto:${contactEmail}`}>{contactEmail}</a>}
          </div>
          <div className="site-footer-social-column">
            <h3>Follow us</h3>
            <div className="site-socials">
              {Object.entries(record(settings?.socialLinks)).map(([label, url]) => {
                const safe = safeUrl(url);
                return safe ? (
                  <a
                    key={label}
                    href={safe}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={label}
                    title={label}
                  >
                    <SocialIcon name={label} />
                  </a>
                ) : null;
              })}
            </div>
          </div>
        </div>
        <small>
          © {new Date().getFullYear()} {data.resort.name}. All rights reserved.
        </small>
      </footer>
      <ConciergeWidget resortSlug={data.resort.slug} />
    </div>
  );
}
