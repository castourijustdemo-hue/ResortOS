import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebsitePageView } from "./site";

const availableRoomTypes = [
  {
    id: "available-room-1",
    name: "Ocean villa",
    description: "A private terrace beside the water.",
    imageUrl: "https://images.example.test/available-room.jpg",
    maxOccupancy: 4,
    availableRooms: 2,
    bedConfiguration: "King bed",
    ratePlans: [{ id: "rate-1", name: "Flexible", quote: { total: 420 } }],
  },
  {
    id: "available-room-2",
    name: "Garden suite",
    description: "A quiet suite surrounded by greenery.",
    imageUrl: "https://images.example.test/garden-suite.jpg",
    maxOccupancy: 3,
    availableRooms: 1,
    bedConfiguration: "Queen bed",
    ratePlans: [{ id: "rate-2", name: "Flexible", quote: { total: 320 } }],
  },
  {
    id: "available-room-3",
    name: "Pool villa",
    description: "A private villa with a garden pool.",
    imageUrl: "https://images.example.test/pool-villa.jpg",
    maxOccupancy: 4,
    availableRooms: 3,
    bedConfiguration: "King bed",
    ratePlans: [{ id: "rate-3", name: "Flexible", quote: { total: 510 } }],
  },
  {
    id: "available-room-4",
    name: "Coastal suite",
    description: "A spacious suite with a quiet sea view.",
    imageUrl: "https://images.example.test/coastal-suite.jpg",
    maxOccupancy: 4,
    availableRooms: 2,
    bedConfiguration: "Twin beds",
    ratePlans: [{ id: "rate-4", name: "Flexible", quote: { total: 390 } }],
  },
];

function mockAvailability(roomTypes = availableRoomTypes) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        resort: { currency: "USD" },
        stay: { nights: 1 },
        roomTypes,
      }),
    }),
  );
}

beforeEach(() => mockAvailability([]));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const demoSite = {
  resort: {
    id: "resort-id",
    name: "Harbour House",
    slug: "harbour-house",
    timezone: "UTC",
    currency: "USD",
  },
  settings: {
    locale: "en",
    supportedLocales: ["en"],
    template: "coastal-editorial",
    branding: { accentColor: "#a26949" },
    navigation: [{ label: "Our story", href: "/about" }],
    socialLinks: {},
    seoDefaults: {},
  },
  page: {
    locale: "en",
    type: "home",
    slug: "home",
    title: "Where the day finds its own pace",
    excerpt: "An easy escape beside the water.",
    content: { ctaLabel: "Find your stay" },
    heroImage: "https://images.example.test/coast.jpg",
    seoTitle: "Harbour House",
    seoDescription: null,
  },
  featuredPages: [],
};

describe("Public resort website", () => {
  it("renders a database-backed resort brand, content and navigation", () => {
    const { container } = render(<WebsitePageView data={demoSite} />);

    expect(screen.getByRole("heading", { name: "Where the day finds its own pace" })).toBeVisible();
    expect(screen.getAllByRole("link", { name: "Our story" })[0]).toHaveAttribute("href", "/about");
    expect(screen.getByRole("link", { name: "Find your stay" })).toHaveAttribute(
      "href",
      "/booking",
    );
    expect(screen.getAllByRole("link", { name: "Velora Cove home" })).toHaveLength(2);
    expect(container.querySelectorAll('.site-logo[src="/velora-cove-logo.svg"]')).toHaveLength(2);
  });

  it("renders an editorial home hero with distinct room images and the luxury copy defaults", async () => {
    mockAvailability(availableRoomTypes.slice(0, 2));
    const data = {
      ...demoSite,
      page: {
        ...demoSite.page,
        title: "",
        excerpt: null,
        content: {},
      },
      featuredPages: [
        {
          id: "published-ocean-villa",
          type: "room",
          slug: "ocean-view-villa",
          title: "Ocean-view villa",
          excerpt: "A private terrace beside the water.",
          heroImage: "https://images.example.test/ocean-view-villa.jpg",
          content: {},
        },
      ],
      roomTypes: [
        {
          id: "editorial-room-1",
          name: "Garden suite",
          description: "A thoughtfully designed retreat.",
          imageUrl: availableRoomTypes[1].imageUrl,
        },
        {
          id: "editorial-room-2",
          name: "Ocean suite",
          description: "A serene space with natural light.",
          imageUrl: "https://images.example.test/editorial-room-2.jpg",
        },
      ],
    };
    const { container } = render(<WebsitePageView data={data} />);

    expect(screen.getByRole("heading", { name: "Where Luxury Meets Serenity" })).toBeVisible();
    expect(screen.getByText("AN EXCEPTIONAL ESCAPE")).toBeVisible();
    expect(
      screen.getByText(
        "Discover a world of refined comfort, breathtaking surroundings, and unforgettable resort experiences.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: /Explore Our Resort/ })).toHaveAttribute(
      "href",
      "/booking",
    );
    expect(screen.getByRole("link", { name: /Discover Our Rooms/ })).toHaveAttribute(
      "href",
      "#discover",
    );
    expect(container.querySelectorAll(".site-hero-editorial-item")).toHaveLength(3);
    expect(container.querySelector(".site-hero-editorial")).toHaveTextContent("The Art of Living");
    expect(container.querySelector(".site-hero-editorial")).toHaveTextContent("Luxury Suites");
    expect(container.querySelector(".site-hero-editorial")).toHaveTextContent("Serene Spaces");

    await screen.findByRole("heading", { name: "Garden suite" });
    expect(
      container.querySelector('.site-room-carousel-card img[alt="Garden suite"]'),
    ).toHaveAttribute("src", availableRoomTypes[1].imageUrl);
    expect(
      container.querySelector('.site-room-carousel-card img[alt="Ocean-view villa"]'),
    ).toHaveAttribute("src", "https://images.example.test/ocean-view-villa.jpg");
    const imageSources = Array.from(container.querySelectorAll("img[src]:not(.site-logo)")).map(
      (image) => image.getAttribute("src"),
    );
    expect(new Set(imageSources).size).toBe(imageSources.length);
  });

  it("renders content and gallery blocks in the configured order", () => {
    const data = {
      ...demoSite,
      page: {
        ...demoSite.page,
        type: "about",
        slug: "about",
        content: {
          blocks: [
            { type: "content", heading: "First section", body: "First body" },
            { type: "gallery", images: ["https://images.example.test/gallery.jpg"] },
            { type: "content", heading: "Last section", body: "Last body" },
          ],
        },
      },
    };
    const { container } = render(<WebsitePageView data={data} />);
    const blocks = container.querySelector(".site-sections");

    expect(blocks).toHaveClass("site-inner-cms-sections");
    expect(blocks?.children).toHaveLength(3);
    expect(blocks?.children[0]).toHaveTextContent("First section");
    expect(blocks?.children[0].querySelector("img")).toHaveAttribute(
      "src",
      "https://images.unsplash.com/photo-1445019980597-93fa8acb246c?auto=format&fit=crop&w=1200&q=80",
    );
    expect(blocks?.children[1]).toHaveClass("site-gallery");
    expect(blocks?.children[2]).toHaveTextContent("Last section");
  });

  it("renders selected video media in hero, content, and gallery fields", () => {
    const data = {
      ...demoSite,
      page: {
        ...demoSite.page,
        heroImage: "https://media.example.test/hero.mp4",
        content: {
          blocks: [
            {
              type: "content",
              heading: "The story",
              imageUrl: "https://media.example.test/story.webm",
            },
            {
              type: "gallery",
              images: [
                "https://media.example.test/gallery.mov",
                "https://media.example.test/gallery-photo.jpg",
              ],
            },
          ],
        },
      },
    };
    const { container } = render(<WebsitePageView data={data} />);

    expect(container.querySelector(".site-hero video")).toHaveAttribute(
      "src",
      "https://media.example.test/hero.mp4",
    );
    expect(container.querySelector(".site-section video")).toHaveAttribute(
      "src",
      "https://media.example.test/story.webm",
    );
    expect(container.querySelector(".site-gallery video")).toHaveAttribute(
      "src",
      "https://media.example.test/gallery.mov",
    );
    expect(container.querySelector(".site-gallery img")).toHaveAttribute(
      "src",
      "https://media.example.test/gallery-photo.jpg",
    );
  });

  it("keeps rendering legacy section and gallery content", () => {
    const data = {
      ...demoSite,
      page: {
        ...demoSite.page,
        type: "about",
        slug: "about",
        content: {
          sections: [{ heading: "Legacy section", body: "Existing content" }],
          gallery: ["https://images.example.test/legacy-gallery.jpg"],
        },
      },
    };
    const { container } = render(<WebsitePageView data={data} />);
    const blocks = container.querySelector(".site-sections");

    expect(blocks?.children).toHaveLength(2);
    expect(blocks?.children[0]).toHaveTextContent("Legacy section");
    expect(blocks?.children[1]).toHaveClass("site-gallery");
  });

  it("renders a compact topic-specific inner hero and related resort pages", () => {
    const data = {
      ...demoSite,
      page: {
        ...demoSite.page,
        type: "dining",
        slug: "dining",
        title: "Gather, taste, linger",
        excerpt: "Seasonal ingredients and meals made for conversation.",
        heroImage: null,
        content: { eyebrow: "DINING AT THE COVE" },
      },
      featuredPages: [
        {
          id: "room-related",
          type: "room",
          slug: "ocean-view-villa",
          title: "Ocean-view villa",
          excerpt: "A restful retreat beside the water.",
          heroImage: "https://images.example.test/ocean-villa.jpg",
          content: {},
        },
        {
          id: "wellness-related",
          type: "wellness",
          slug: "wellness",
          title: "Make space to restore",
          excerpt: "Time to pause and feel renewed.",
          heroImage: "https://images.example.test/wellness.jpg",
          content: {},
        },
        {
          id: "activity-related",
          type: "activity",
          slug: "activities",
          title: "Follow your curiosity",
          excerpt: "Gentle adventures at your own pace.",
          heroImage: "https://images.example.test/coastal-walk.jpg",
          content: {},
        },
      ],
    };
    const { container } = render(<WebsitePageView data={data} />);

    expect(container.querySelector(".site-hero-inner .site-hero-image")).toHaveAttribute(
      "src",
      "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1800&q=80",
    );
    expect(container.querySelectorAll(".site-related-card")).toHaveLength(2);
    expect(container.querySelector(".site-related-card")).toHaveAttribute("href", "/activities");
    expect(container.querySelector(".site-related-card img")).toHaveAttribute(
      "src",
      "https://images.example.test/coastal-walk.jpg",
    );
    expect(container.querySelector(".site-guest-stories")).toBeInTheDocument();
    expect(container.querySelector("main")?.lastElementChild).toHaveClass("site-guest-stories");
    expect(container.querySelector(".site-review-copy p")).toHaveTextContent(
      "A thoughtful welcome, a peaceful room and time to properly unwind.",
    );
    expect(container.querySelectorAll(".site-review-award")).toHaveLength(3);
  });

  it("renders a resort homepage with live available rooms, experience, offer, and review cards", async () => {
    mockAvailability();
    const data = {
      ...demoSite,
      page: {
        ...demoSite.page,
        content: {
          ...demoSite.page.content,
          blocks: [{ type: "content", heading: "Editorial story", body: "A CMS story block." }],
          homepageSections: {
            accommodations: {
              eyebrow: "STAYS FROM THE CMS",
              heading: "Your resort stays",
              description: "Published from Website Studio.",
            },
            offers: { actionLabel: "See this offer" },
            guestStories: { description: "Stories shared by our guests." },
          },
        },
      },
      featuredPages: [
        {
          id: "room",
          type: "room",
          slug: "ocean-villa",
          title: "Ocean villa",
          excerpt: "A quiet stay beside the water.",
          heroImage: "https://images.example.test/room.jpg",
          content: {},
        },
        {
          id: "experience",
          type: "activity",
          slug: "coastal-walk",
          title: "Coastal walk",
          excerpt: "Explore the shoreline with our guide.",
          heroImage: "https://images.example.test/walk.jpg",
          content: {},
        },
        {
          id: "offer",
          type: "offer",
          slug: "long-stay",
          title: "Stay a little longer",
          excerpt: "Enjoy more time at the resort.",
          heroImage: "https://images.example.test/offer.jpg",
          content: {},
        },
        {
          id: "review",
          type: "review",
          slug: "guest-stories",
          title: "A memorable stay",
          excerpt: "A warm welcome and a beautiful setting.",
          heroImage: null,
          content: { reviewRating: 3, reviewAuthor: "Returning guest" },
        },
      ],
    };
    const { container } = render(<WebsitePageView data={data} />);
    await screen.findByRole("heading", { name: "Ocean villa" });

    expect(container.querySelector('form[aria-label="Search stays"]')).toHaveAttribute(
      "action",
      "/booking",
    );
    expect(container.querySelector('[name="checkIn"]')).toBeRequired();
    expect(container.querySelector('[name="checkOut"]')).toBeRequired();
    expect(container.querySelector('[name="adults"]')).toBeInTheDocument();
    expect(container.querySelector('[name="children"]')).toBeInTheDocument();
    expect(container.querySelector('[name="rooms"]')).toBeInTheDocument();
    expect(container.querySelectorAll(".site-room-carousel-card")).toHaveLength(4);
    expect(container.querySelector(".site-home-cms-sections")).toHaveTextContent("Editorial story");
    expect(container.querySelector(".site-accommodations .site-kicker")).toHaveTextContent(
      "STAYS FROM THE CMS",
    );
    expect(container.querySelector(".site-accommodations h2")).toHaveTextContent(
      "Your resort stays",
    );
    expect(container.querySelector(".site-room-carousel")).toHaveTextContent("2 rooms available");
    expect(container.querySelector(".site-room-carousel-track")).toHaveClass("is-carousel");
    expect(container.querySelector(".site-room-carousel-price")).toHaveTextContent(
      "Total for 1 night: $420",
    );
    expect(container.querySelector(".site-room-carousel img")).toHaveAttribute(
      "src",
      "https://images.example.test/available-room.jpg",
    );
    expect(await screen.findByRole("heading", { name: "Garden suite" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pool villa" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next rooms" })).toBeInTheDocument();
    const carouselViewport = container.querySelector(".site-room-carousel-viewport");
    const scrollBy = vi.fn();
    Object.defineProperty(carouselViewport, "clientWidth", { value: 500 });
    Object.defineProperty(carouselViewport, "scrollBy", { value: scrollBy });
    fireEvent.click(screen.getByRole("button", { name: "Next rooms" }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 500, behavior: "smooth" });
    expect(container.querySelector('a[href="/coastal-walk"]')).toBeInTheDocument();
    expect(container.querySelector('a[href="/guest-stories"]')).toBeInTheDocument();
    expect(container.querySelector('a[href="/long-stay"]')).toBeInTheDocument();
    expect(container.querySelectorAll(".site-footer-link-group")).toHaveLength(2);
    expect(container.querySelector(".site-footer-contact")).toBeInTheDocument();
    expect(container.querySelector(".site-review-stars")).toHaveTextContent("★★★☆☆");
    expect(container.querySelector(".site-review-stars")).toHaveAttribute(
      "aria-label",
      "3 out of 5 stars",
    );
    expect(container.querySelector(".site-review-avatar")).toHaveAttribute(
      "src",
      "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=320&q=80",
    );
    expect(container.querySelector(".site-guest-stories .site-home-intro")).toHaveTextContent(
      "Stories shared by our guests.",
    );
    expect(container.querySelector(".site-review-card small")).toHaveTextContent("Returning guest");
    expect(container.querySelectorAll(".site-review-award")).toHaveLength(3);
    expect(container.querySelector(".site-review-award > strong")).toHaveTextContent(
      "Travelers’ Choice",
    );
    expect(container.querySelector(".site-review-award > span:last-child")).toHaveTextContent(
      "2026 Winner",
    );
    expect(container.querySelectorAll(".site-review-award strong")[1]).toHaveTextContent(
      "Forbes Travel Guide",
    );
    expect(container.querySelector(".site-offer-media img")).toHaveAttribute(
      "src",
      "https://images.example.test/offer.jpg",
    );
    expect(container.querySelector(".site-offer-copy .site-text-link")).toHaveTextContent(
      "See this offer",
    );
  });

  it("uses a responsive carousel for three rooms without desktop controls", async () => {
    mockAvailability(availableRoomTypes.slice(0, 3));
    const { container } = render(<WebsitePageView data={demoSite} />);

    await screen.findByRole("heading", { name: "Ocean villa" });

    expect(container.querySelectorAll(".site-room-carousel-card")).toHaveLength(3);
    expect(container.querySelector(".site-room-carousel-track")).toHaveClass("is-carousel");
    expect(container.querySelector(".site-room-search")).not.toBeInTheDocument();
    expect(container.querySelector('[aria-label="Next rooms"]')).not.toBeInTheDocument();
  });

  it("automatically advances rooms and pauses while hovered", async () => {
    mockAvailability();
    vi.useFakeTimers();

    const { container } = render(<WebsitePageView data={demoSite} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const viewport = container.querySelector<HTMLElement>(".site-room-carousel-viewport");
    const carousel = container.querySelector(".site-room-carousel");
    if (!viewport || !carousel || !screen.queryByRole("heading", { name: "Coastal suite" })) {
      throw new Error("Room carousel did not render.");
    }
    Object.defineProperty(viewport, "clientWidth", { configurable: true, value: 500 });
    Object.defineProperty(viewport, "scrollWidth", { configurable: true, value: 1200 });
    const scrollTo = vi.fn();
    Object.defineProperty(viewport, "scrollTo", { configurable: true, value: scrollTo });

    fireEvent.mouseEnter(carousel);
    act(() => vi.advanceTimersByTime(5000));
    expect(scrollTo).not.toHaveBeenCalled();

    fireEvent.mouseLeave(carousel);
    act(() => vi.advanceTimersByTime(5000));
    expect(scrollTo).toHaveBeenCalledWith({ left: 500, behavior: "smooth" });
  });

  it("does not flash published room cards while availability is loading", async () => {
    let resolveAvailability!: (response: { ok: boolean; json: () => Promise<unknown> }) => void;
    const pendingResponse = new Promise<{
      ok: boolean;
      json: () => Promise<unknown>;
    }>((resolve) => {
      resolveAvailability = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => pendingResponse),
    );

    const data = {
      ...demoSite,
      featuredPages: [
        {
          id: "published-room",
          type: "room",
          slug: "ocean-view-villa",
          title: "Ocean-view villa",
          excerpt: "A private terrace with a view of the water.",
          heroImage: "https://images.example.test/ocean-villa.jpg",
          content: {},
        },
      ],
    };
    const { container } = render(<WebsitePageView data={data} />);

    expect(screen.getByRole("status")).toHaveTextContent("Checking available rooms");
    expect(container.querySelectorAll(".site-room-carousel-card")).toHaveLength(0);

    resolveAvailability({
      ok: true,
      json: async () => ({
        resort: { currency: "USD" },
        stay: { nights: 1 },
        roomTypes: availableRoomTypes.slice(0, 1),
      }),
    });

    await screen.findByRole("heading", { name: "Ocean villa" });
    expect(container.querySelectorAll(".site-room-carousel-card")).toHaveLength(2);
  });

  it("shows published room pages even when they have no matching bookable inventory", async () => {
    mockAvailability([]);
    const data = {
      ...demoSite,
      featuredPages: [
        {
          id: "published-room",
          type: "room",
          slug: "ocean-view-villa",
          title: "Ocean-view villa",
          excerpt: "A private terrace with a view of the water.",
          heroImage: "https://images.example.test/ocean-villa.jpg",
          content: {},
        },
      ],
    };
    const { container } = render(<WebsitePageView data={data} />);

    await screen.findByRole("heading", { name: "Ocean-view villa" });

    expect(container.querySelector(".site-room-carousel-card")).toHaveTextContent("Published room");
    expect(container.querySelector(".site-room-carousel-card img")).toHaveAttribute(
      "src",
      "https://images.example.test/ocean-villa.jpg",
    );
    expect(screen.getByRole("link", { name: /View room details/ })).toHaveAttribute(
      "href",
      "/ocean-view-villa",
    );
    expect(container.querySelector(".site-room-carousel-card")).not.toHaveTextContent("available");
  });

  it("adds a published room page alongside unrelated currently available room types", async () => {
    mockAvailability(availableRoomTypes.slice(0, 1));
    const data = {
      ...demoSite,
      featuredPages: [
        {
          id: "published-room",
          type: "room",
          slug: "ocean-view-villa",
          title: "Ocean-view villa",
          excerpt: "A private terrace with a view of the water.",
          heroImage: null,
          content: {},
        },
      ],
    };
    const { container } = render(<WebsitePageView data={data} />);

    await screen.findByRole("heading", { name: "Ocean villa" });
    await screen.findByRole("heading", { name: "Ocean-view villa" });

    expect(container.querySelectorAll(".site-room-carousel-card")).toHaveLength(2);
    expect(container.querySelectorAll(".site-room-carousel-card")[0]).toHaveTextContent(
      "2 rooms available",
    );
    expect(container.querySelectorAll(".site-room-carousel-card")[1]).toHaveTextContent(
      "Published room",
    );
    expect(container.querySelectorAll(".site-room-carousel-card")[1]).toHaveTextContent(
      "View room details",
    );
  });

  it("uses configured resort navigation to fill the amenities overview when no amenity pages are published", () => {
    const data = {
      ...demoSite,
      settings: {
        ...demoSite.settings,
        navigation: [
          { label: "Stay", href: "/rooms" },
          { label: "Dining", href: "/dining" },
          { label: "Wellness", href: "/wellness" },
          { label: "Experiences", href: "/experiences" },
        ],
      },
      featuredPages: [
        {
          id: "package",
          type: "package",
          slug: "resort-package",
          title: "A resort escape",
          excerpt: "Stay a little longer.",
          heroImage: null,
          content: {},
        },
        {
          id: "activity",
          type: "activity",
          slug: "coastal-walk",
          title: "Coastal walk",
          excerpt: "Explore the shoreline.",
          heroImage: null,
          content: {},
        },
      ],
    };
    const { container } = render(<WebsitePageView data={data} />);

    expect(container.querySelector(".site-facilities")).toBeInTheDocument();
    expect(container.querySelector('.site-facilities a[href="/dining"]')).toBeInTheDocument();
    expect(container.querySelectorAll(".site-highlight")).toHaveLength(5);
    expect(container.querySelectorAll(".site-facility")).toHaveLength(4);
    expect(container.querySelectorAll(".site-experience-highlight")).toHaveLength(3);
    expect(container.querySelectorAll(".site-icon-svg").length).toBeGreaterThanOrEqual(12);
  });

  it("omits a homepage section disabled in the published CMS page", () => {
    const data = {
      ...demoSite,
      page: {
        ...demoSite.page,
        content: {
          ...demoSite.page.content,
          homepageSections: { facilities: { enabled: false } },
        },
      },
      featuredPages: [
        {
          id: "facility",
          type: "facility",
          slug: "pool",
          title: "Pool",
          excerpt: "An outdoor pool.",
          heroImage: null,
          content: {},
        },
      ],
    };
    const { container } = render(<WebsitePageView data={data} />);

    expect(container.querySelector(".site-facilities")).not.toBeInTheDocument();
  });

  it("renders the resort contact CTA and branded footer", () => {
    const data = {
      ...demoSite,
      settings: {
        ...demoSite.settings,
        branding: { ...demoSite.settings.branding, contactEmail: "stay@example.test" },
      },
    };
    const { container } = render(<WebsitePageView data={data} />);

    expect(container.querySelector(".site-footer-banner h2")).toHaveTextContent(
      "Stay in touch with the resort.",
    );
    expect(
      container.querySelector('form[aria-label="Request resort updates"]'),
    ).toBeInTheDocument();
    expect(container.querySelector("#footer-updates-email")).toBeRequired();
    expect(container.querySelector(".site-footer-signup button")).toHaveTextContent(
      "Request updates",
    );
    expect(container.querySelector(".site-footer-brand-column p")).toHaveTextContent(
      "Thoughtful stays, rooted in place.",
    );
  });

  it("asks local development to use its configured resort instead of a URL slug", () => {
    render(<WebsitePageView data={null} error={{ type: "tenant-not-configured" }} />);

    expect(screen.getByRole("heading", { name: "Choose a local resort" })).toBeVisible();
    expect(screen.getByText(/RESORT_SLUG/)).toBeVisible();
    expect(screen.queryByLabelText("Resort website slug")).not.toBeInTheDocument();
  });

  it("explains that the API must be running instead of rendering a misleading resort placeholder", () => {
    const { container } = render(<WebsitePageView data={null} error={{ type: "unreachable" }} />);

    expect(screen.getByRole("heading", { name: "ResortOS API is not reachable" })).toBeVisible();
    expect(screen.getByText(/pnpm dev:api/)).toBeVisible();
    expect(within(container).queryByLabelText("Resort website slug")).not.toBeInTheDocument();
  });

  it("explains how to configure the API URL for a deployed public website", () => {
    render(<WebsitePageView data={null} error={{ type: "api-not-configured" }} />);

    expect(
      screen.getByRole("heading", { name: "ResortOS API URL is not configured" }),
    ).toBeVisible();
    expect(screen.getAllByText("NEXT_PUBLIC_API_URL")).toHaveLength(2);
    expect(screen.getByText(/ending in/)).toBeVisible();
  });
});
