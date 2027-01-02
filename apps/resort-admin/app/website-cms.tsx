"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from "react";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;
type WebsitePage = {
  id: string;
  locale: string;
  type: string;
  slug: string;
  title: string;
  excerpt: string | null;
  content: unknown;
  heroImage: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  status: string;
  publishedAt: string | null;
};
type ContentBlock =
  | {
      type: "content";
      eyebrow: string;
      heading: string;
      body: string;
      imageUrl: string;
      imageAlt: string;
    }
  | { type: "gallery"; images: string[] };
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
type PageContent = {
  eyebrow: string;
  intro: string;
  caption: string;
  ctaLabel: string;
  ctaHref: string;
  blocks: ContentBlock[];
  homepageSections: HomepageSections;
  reviewRating: number;
  reviewAuthor: string;
};
type WebsiteAsset = {
  id: string;
  name: string;
  url: string;
  mediaType: string;
  altText: string | null;
};
type WebsiteSettings = {
  locale: string;
  supportedLocales: string[];
  template: string;
  branding: Record<string, unknown>;
  navigation: unknown;
  socialLinks: Record<string, unknown>;
  seoDefaults: Record<string, unknown>;
};
type WebsiteDraft = {
  id?: string;
  locale: string;
  type: string;
  slug: string;
  title: string;
  excerpt: string;
  content: PageContent;
  heroImage: string;
  seoTitle: string;
  seoDescription: string;
  status?: string;
};
type CmsData = {
  settings: WebsiteSettings | null;
  pages: WebsitePage[];
  assets: WebsiteAsset[];
};
type MediaTarget =
  | { kind: "hero" }
  | { kind: "content"; blockIndex: number }
  | { kind: "gallery"; blockIndex: number; imageIndex: number };

function isVideoUrl(value: string): boolean {
  try {
    return /\.(mp4|webm|mov)$/i.test(new URL(value, "https://media.invalid").pathname);
  } catch {
    return false;
  }
}

const emptyContent = (): PageContent => ({
  eyebrow: "",
  intro: "",
  caption: "",
  ctaLabel: "",
  ctaHref: "",
  blocks: [],
  homepageSections: defaultHomepageSections(),
  reviewRating: 5,
  reviewAuthor: "",
});

const HOMEPAGE_SECTION_DEFAULTS: HomepageSections = {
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

const HOMEPAGE_SECTION_EDITOR_ITEMS: {
  key: HomepageSectionKey;
  title: string;
  helper: string;
}[] = [
  {
    key: "accommodations",
    title: "Accommodations",
    helper: "Cards come from published room pages.",
  },
  {
    key: "experiences",
    title: "Experiences",
    helper: "Cards come from published activity and package pages.",
  },
  {
    key: "facilities",
    title: "Facilities",
    helper: "Items come from published facility, dining and wellness pages.",
  },
  {
    key: "offers",
    title: "Offers",
    helper: "The offer card comes from a published offer page.",
  },
  {
    key: "guestStories",
    title: "Guest stories",
    helper: "The latest published review page is shown as the homepage testimonial.",
  },
];

function defaultHomepageSections(): HomepageSections {
  return Object.fromEntries(
    Object.entries(HOMEPAGE_SECTION_DEFAULTS).map(([key, section]) => [key, { ...section }]),
  ) as HomepageSections;
}

function homepageSectionsFromValue(value: unknown): HomepageSections {
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const defaults = defaultHomepageSections();
  for (const key of Object.keys(defaults) as HomepageSectionKey[]) {
    const saved =
      raw[key] && typeof raw[key] === "object" && !Array.isArray(raw[key])
        ? (raw[key] as Record<string, unknown>)
        : {};
    const fallback = defaults[key];
    defaults[key] = {
      enabled: typeof saved.enabled === "boolean" ? saved.enabled : fallback.enabled,
      eyebrow: typeof saved.eyebrow === "string" ? saved.eyebrow : fallback.eyebrow,
      heading: typeof saved.heading === "string" ? saved.heading : fallback.heading,
      description: typeof saved.description === "string" ? saved.description : fallback.description,
      asideHeading:
        typeof saved.asideHeading === "string" ? saved.asideHeading : fallback.asideHeading,
      actionLabel: typeof saved.actionLabel === "string" ? saved.actionLabel : fallback.actionLabel,
      emptyMessage:
        typeof saved.emptyMessage === "string" ? saved.emptyMessage : fallback.emptyMessage,
    };
  }
  return defaults;
}

function contentFromValue(value: unknown): PageContent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return emptyContent();
  const raw = value as Record<string, unknown>;
  const blocks: ContentBlock[] = Array.isArray(raw.blocks)
    ? raw.blocks.flatMap((block): ContentBlock[] => {
        if (!block || typeof block !== "object" || Array.isArray(block)) return [];
        const item = block as Record<string, unknown>;
        if (item.type === "gallery") {
          return [
            {
              type: "gallery",
              images: Array.isArray(item.images)
                ? item.images.filter((image): image is string => typeof image === "string")
                : [],
            },
          ];
        }
        if (item.type === "content") {
          return [
            {
              type: "content",
              eyebrow: typeof item.eyebrow === "string" ? item.eyebrow : "",
              heading: typeof item.heading === "string" ? item.heading : "",
              body: typeof item.body === "string" ? item.body : "",
              imageUrl: typeof item.imageUrl === "string" ? item.imageUrl : "",
              imageAlt: typeof item.imageAlt === "string" ? item.imageAlt : "",
            },
          ];
        }
        return [];
      })
    : [];
  if (!Array.isArray(raw.blocks)) {
    if (Array.isArray(raw.sections)) {
      for (const section of raw.sections) {
        if (!section || typeof section !== "object" || Array.isArray(section)) continue;
        const item = section as Record<string, unknown>;
        blocks.push({
          type: "content",
          eyebrow: typeof item.eyebrow === "string" ? item.eyebrow : "",
          heading: typeof item.heading === "string" ? item.heading : "",
          body: typeof item.body === "string" ? item.body : "",
          imageUrl: typeof item.imageUrl === "string" ? item.imageUrl : "",
          imageAlt: typeof item.imageAlt === "string" ? item.imageAlt : "",
        });
      }
    }
    if (Array.isArray(raw.gallery)) {
      const images = raw.gallery.filter((image): image is string => typeof image === "string");
      if (images.length) blocks.push({ type: "gallery", images });
    }
  }
  return {
    eyebrow: typeof raw.eyebrow === "string" ? raw.eyebrow : "",
    intro: typeof raw.intro === "string" ? raw.intro : "",
    caption: typeof raw.caption === "string" ? raw.caption : "",
    ctaLabel: typeof raw.ctaLabel === "string" ? raw.ctaLabel : "",
    ctaHref: typeof raw.ctaHref === "string" ? raw.ctaHref : "",
    blocks,
    homepageSections: homepageSectionsFromValue(raw.homepageSections),
    reviewRating:
      typeof raw.reviewRating === "number" && raw.reviewRating >= 1 && raw.reviewRating <= 5
        ? raw.reviewRating
        : 5,
    reviewAuthor: typeof raw.reviewAuthor === "string" ? raw.reviewAuthor : "",
  };
}

const emptyContentBlock = (): ContentBlock => ({
  type: "content",
  eyebrow: "",
  heading: "",
  body: "",
  imageUrl: "",
  imageAlt: "",
});

const emptyDraft = (): WebsiteDraft => ({
  locale: "en",
  type: "page",
  slug: "",
  title: "",
  excerpt: "",
  content: emptyContent(),
  heroImage: "",
  seoTitle: "",
  seoDescription: "",
});

let apiCsrfToken = "";

function csrfToken() {
  if (apiCsrfToken) return apiCsrfToken;
  const name = "castouri_csrf=";
  return (
    document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith(name))
      ?.slice(name.length) ?? ""
  );
}

function rememberCsrfToken(response: Response) {
  const token = response.headers.get("x-csrf-token");
  if (token) apiCsrfToken = token;
}

async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (data !== undefined) headers["Content-Type"] = "application/json";
  if (!["GET", "HEAD"].includes(method)) headers["x-csrf-token"] = csrfToken();
  const response = await fetch(`${API}${path}`, {
    method,
    credentials: "include",
    headers,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  rememberCsrfToken(response);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message ?? `Request failed (${response.status})`);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export default function WebsiteCms({ onBack }: { onBack: () => void }) {
  const [cms, setCms] = useState<CmsData>({ settings: null, pages: [], assets: [] });
  const [draft, setDraft] = useState<WebsiteDraft>(emptyDraft());
  const [selectedId, setSelectedId] = useState("");
  const [activeTab, setActiveTab] = useState<"pages" | "design" | "media">("pages");
  const [brandJson, setBrandJson] = useState("{}");
  const [navigationJson, setNavigationJson] = useState("[]");
  const [socialJson, setSocialJson] = useState("{}");
  const [seoJson, setSeoJson] = useState("{}");
  const [locales, setLocales] = useState("en");
  const [template, setTemplate] = useState("coastal-editorial");
  const [locale, setLocale] = useState("en");
  const [file, setFile] = useState<File | null>(null);
  const [altText, setAltText] = useState("");
  const [fileInputKey, setFileInputKey] = useState(0);
  const [mediaTarget, setMediaTarget] = useState<MediaTarget | null>(null);
  const [preview, setPreview] = useState<WebsitePage | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadCms = useCallback(async () => {
    const data = await api<CmsData>("/website/cms");
    setCms(data);
    if (data.settings) {
      setBrandJson(JSON.stringify(data.settings.branding ?? {}, null, 2));
      setNavigationJson(JSON.stringify(data.settings.navigation ?? [], null, 2));
      setSocialJson(JSON.stringify(data.settings.socialLinks ?? {}, null, 2));
      setSeoJson(JSON.stringify(data.settings.seoDefaults ?? {}, null, 2));
      setLocales(data.settings.supportedLocales?.join(", ") || "en");
      setTemplate(data.settings.template || "coastal-editorial");
      setLocale(data.settings.locale || "en");
    }
  }, []);

  useEffect(() => {
    void loadCms().catch((reason) =>
      setError(reason instanceof Error ? reason.message : "Could not load CMS"),
    );
  }, [loadCms]);

  function showError(reason: unknown) {
    setError(reason instanceof Error ? reason.message : "Request failed");
    setMessage("");
  }

  async function submit(event: FormEvent<HTMLFormElement>, action: () => Promise<void>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (reason) {
      showError(reason);
    } finally {
      setBusy(false);
    }
  }

  function editPage(page: WebsitePage) {
    setSelectedId(page.id);
    setPreview(null);
    setDraft({
      id: page.id,
      locale: page.locale,
      type: page.type,
      slug: page.slug,
      title: page.title,
      excerpt: page.excerpt ?? "",
      content: contentFromValue(page.content),
      heroImage: page.heroImage ?? "",
      seoTitle: page.seoTitle ?? "",
      seoDescription: page.seoDescription ?? "",
      status: page.status,
    });
  }

  function addContentBlock(type: "content" | "gallery") {
    const block: ContentBlock =
      type === "gallery" ? { type: "gallery", images: [""] } : emptyContentBlock();
    setDraft((current) => ({
      ...current,
      content: { ...current.content, blocks: [...current.content.blocks, block] },
    }));
  }

  function removeContentBlock(index: number) {
    setDraft((current) => ({
      ...current,
      content: {
        ...current.content,
        blocks: current.content.blocks.filter((_, blockIndex) => blockIndex !== index),
      },
    }));
  }

  function moveContentBlock(index: number, direction: -1 | 1) {
    setDraft((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.content.blocks.length) return current;
      const blocks = [...current.content.blocks];
      [blocks[index], blocks[target]] = [blocks[target], blocks[index]];
      return { ...current, content: { ...current.content, blocks } };
    });
  }

  function updateContentBlock(
    index: number,
    update: Partial<Extract<ContentBlock, { type: "content" }>>,
  ) {
    setDraft((current) => ({
      ...current,
      content: {
        ...current.content,
        blocks: current.content.blocks.map((block, blockIndex) =>
          blockIndex === index && block.type === "content" ? { ...block, ...update } : block,
        ),
      },
    }));
  }

  function updateGalleryImage(blockIndex: number, imageIndex: number, url: string) {
    setDraft((current) => ({
      ...current,
      content: {
        ...current.content,
        blocks: current.content.blocks.map((block, index) =>
          index === blockIndex && block.type === "gallery"
            ? {
                ...block,
                images: block.images.map((image, itemIndex) =>
                  itemIndex === imageIndex ? url : image,
                ),
              }
            : block,
        ),
      },
    }));
  }

  function addGalleryImage(blockIndex: number) {
    setDraft((current) => ({
      ...current,
      content: {
        ...current.content,
        blocks: current.content.blocks.map((block, index) =>
          index === blockIndex && block.type === "gallery"
            ? { ...block, images: [...block.images, ""] }
            : block,
        ),
      },
    }));
  }

  function removeGalleryImage(blockIndex: number, imageIndex: number) {
    setDraft((current) => ({
      ...current,
      content: {
        ...current.content,
        blocks: current.content.blocks.map((block, index) =>
          index === blockIndex && block.type === "gallery"
            ? { ...block, images: block.images.filter((_, itemIndex) => itemIndex !== imageIndex) }
            : block,
        ),
      },
    }));
  }

  function updateHomepageSection(key: HomepageSectionKey, update: Partial<HomepageSectionContent>) {
    setDraft((current) => ({
      ...current,
      content: {
        ...current.content,
        homepageSections: {
          ...current.content.homepageSections,
          [key]: {
            ...current.content.homepageSections[key],
            ...update,
          },
        },
      },
    }));
  }

  async function savePage() {
    const body = {
      locale: draft.locale,
      type: draft.type,
      slug: draft.slug,
      title: draft.title,
      excerpt: draft.excerpt || null,
      content: {
        eyebrow: draft.content.eyebrow,
        intro: draft.content.intro,
        caption: draft.content.caption,
        ctaLabel: draft.content.ctaLabel,
        ctaHref: draft.content.ctaHref,
        blocks: draft.content.blocks,
        ...(draft.type === "home" ? { homepageSections: draft.content.homepageSections } : {}),
        ...(draft.type === "review"
          ? {
              reviewRating: draft.content.reviewRating,
              reviewAuthor: draft.content.reviewAuthor,
            }
          : {}),
      },
      heroImage: draft.heroImage || null,
      seoTitle: draft.seoTitle || null,
      seoDescription: draft.seoDescription || null,
    };
    const saved = draft.id
      ? await api<WebsitePage>(`/website/cms/pages/${draft.id}`, "PATCH", body)
      : await api<WebsitePage>("/website/cms/pages", "POST", body);
    setSelectedId(saved.id);
    setDraft({ ...draft, id: saved.id, status: saved.status });
    await loadCms();
    setMessage(
      saved.status === "published"
        ? "Published page updated; changes are live on the public website."
        : "Page saved as a draft. Preview it before publishing.",
    );
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    await submit(event, async () => {
      const settings = await api<WebsiteSettings>("/website/cms/settings", "PUT", {
        locale,
        supportedLocales: locales
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
        template,
        branding: JSON.parse(brandJson),
        navigation: JSON.parse(navigationJson),
        socialLinks: JSON.parse(socialJson),
        seoDefaults: JSON.parse(seoJson),
      });
      setCms((current) => ({ ...current, settings }));
      setMessage("Website design, navigation and SEO settings saved.");
    });
  }

  async function uploadMedia(fileToUpload: File, description: string) {
    const formData = new FormData();
    formData.set("file", fileToUpload);
    formData.set("altText", description);
    const response = await fetch(`${API}/website/cms/assets`, {
      method: "POST",
      credentials: "include",
      headers: { "x-csrf-token": csrfToken() },
      body: formData,
    });
    rememberCsrfToken(response);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.message ?? `Upload failed (${response.status})`);
    }
    await loadCms();
    setMessage("Media uploaded to the resort’s configured storage.");
  }

  async function uploadFile(event: FormEvent<HTMLFormElement>) {
    await submit(event, async () => {
      if (!file) throw new Error("Choose an image or video file first.");
      await uploadMedia(file, altText);
      setFile(null);
      setAltText("");
      setFileInputKey((key) => key + 1);
    });
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.currentTarget.files?.[0] ?? null);
  }

  function openMediaPicker(target: MediaTarget) {
    setError("");
    setMediaTarget(target);
  }

  function selectMedia(asset: WebsiteAsset) {
    if (!mediaTarget) return;
    if (mediaTarget.kind === "hero") {
      setDraft((current) => ({ ...current, heroImage: asset.url }));
    } else if (mediaTarget.kind === "content") {
      updateContentBlock(mediaTarget.blockIndex, { imageUrl: asset.url });
    } else {
      updateGalleryImage(mediaTarget.blockIndex, mediaTarget.imageIndex, asset.url);
    }
    setMediaTarget(null);
    setMessage(
      `${asset.mediaType === "video" ? "Video" : "Image"} selected. Save the page to apply it.`,
    );
  }

  return (
    <main className="cms-shell">
      <header className="cms-header">
        <div>
          <a className="brand cms-brand" href="/" aria-label="Velora Cove Resort admin home">
            <img src="/velora-cove-logo.svg" alt="Velora Cove" />
            <span>RESORT ADMIN</span>
          </a>
          <button className="cms-back" onClick={onBack}>
            ← Resort dashboard
          </button>
          <p className="eyebrow">WEBSITE STUDIO</p>
          <h1>Shape your resort website.</h1>
          <p>Every change is saved to this resort. Preview drafts before publishing.</p>
        </div>
        <a
          className="button secondary"
          href="http://localhost:3000/"
          target="_blank"
          rel="noreferrer"
        >
          View website ↗
        </a>
      </header>

      <div className="cms-tabs" role="tablist" aria-label="Website management">
        {(
          [
            ["pages", "Pages & content"],
            ["media", "Media library"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className={activeTab === id ? "active" : ""}
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {activeTab === "pages" && (
        <div className="cms-layout">
          <aside className="cms-sidebar card">
            <div className="cms-sidebar-title">
              <h2>Content</h2>
              <button
                className="button"
                onClick={() => {
                  setSelectedId("");
                  setPreview(null);
                  setDraft(emptyDraft());
                }}
              >
                + New page
              </button>
            </div>
            {cms.pages.length === 0 && (
              <p className="muted">No pages yet. Create a page to get started.</p>
            )}
            <ul className="cms-page-list">
              {cms.pages.map((page) => (
                <li key={page.id}>
                  <button
                    className={selectedId === page.id ? "selected" : ""}
                    onClick={() => editPage(page)}
                  >
                    <span>{page.title}</span>
                    <small>
                      {page.type} · {page.locale} · {page.status}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <section className="card cms-editor">
            <div className="cms-editor-heading">
              <div>
                <p className="eyebrow">
                  {draft.status === "published" ? "PUBLISHED" : "DRAFT EDITOR"}
                </p>
                <h2>{draft.id ? "Edit page" : "Create a page"}</h2>
              </div>
              {draft.id && (
                <button
                  className="button secondary"
                  onClick={() =>
                    void submit({ preventDefault() {} } as FormEvent<HTMLFormElement>, async () => {
                      setPreview(await api<WebsitePage>(`/website/cms/pages/${draft.id}/preview`));
                    })
                  }
                >
                  Preview
                </button>
              )}
            </div>
            {draft.status === "published" && (
              <p className="cms-published-warning">
                This page is published. Saving content changes updates the public page immediately.
              </p>
            )}
            <form onSubmit={(event) => void submit(event, savePage)}>
              <div className="cms-fields two">
                <label>
                  Page title
                  <input
                    value={draft.title}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                    required
                    maxLength={180}
                  />
                </label>
                <label>
                  Page slug
                  <input
                    value={draft.slug}
                    onChange={(event) => setDraft({ ...draft, slug: event.target.value })}
                    placeholder="our-story"
                    pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                    required
                  />
                </label>
                <label>
                  Content type
                  <select
                    value={draft.type}
                    onChange={(event) => setDraft({ ...draft, type: event.target.value })}
                  >
                    {[
                      "home",
                      "page",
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
                    ].map((type) => (
                      <option key={type} value={type}>
                        {type.replaceAll("_", " ")}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Language
                  <input
                    value={draft.locale}
                    onChange={(event) => setDraft({ ...draft, locale: event.target.value })}
                    placeholder="en"
                    required
                  />
                </label>
              </div>
              <label>
                Short introduction
                <textarea
                  rows={2}
                  value={draft.excerpt}
                  onChange={(event) => setDraft({ ...draft, excerpt: event.target.value })}
                />
              </label>
              <div className="cms-media-control">
                <label>
                  Hero image or video URL
                  <input
                    value={draft.heroImage}
                    onChange={(event) => setDraft({ ...draft, heroImage: event.target.value })}
                    placeholder="Choose media or paste a URL"
                  />
                </label>
                <button
                  className="button secondary"
                  type="button"
                  onClick={() => openMediaPicker({ kind: "hero" })}
                >
                  Choose media
                </button>
              </div>
              {draft.heroImage && (
                <div className="cms-media-current">
                  {isVideoUrl(draft.heroImage) ? (
                    <video src={draft.heroImage} controls preload="metadata" />
                  ) : (
                    <img src={draft.heroImage} alt="" />
                  )}
                  <small>{isVideoUrl(draft.heroImage) ? "Selected video" : "Selected image"}</small>
                </div>
              )}
              <label>
                Hero eyebrow
                <input
                  value={draft.content.eyebrow}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      content: { ...draft.content, eyebrow: event.target.value },
                    })
                  }
                />
              </label>
              <label>
                Page introduction
                <textarea
                  rows={3}
                  value={draft.content.intro}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      content: { ...draft.content, intro: event.target.value },
                    })
                  }
                />
              </label>
              <div className="cms-fields two">
                <label>
                  Hero button label
                  <input
                    value={draft.content.ctaLabel}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        content: { ...draft.content, ctaLabel: event.target.value },
                      })
                    }
                    placeholder="Find your stay"
                  />
                </label>
                <label>
                  Hero button destination
                  <input
                    value={draft.content.ctaHref}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        content: { ...draft.content, ctaHref: event.target.value },
                      })
                    }
                    placeholder="booking"
                  />
                </label>
              </div>
              <label>
                Hero image caption
                <input
                  value={draft.content.caption}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      content: { ...draft.content, caption: event.target.value },
                    })
                  }
                />
              </label>
              {draft.type === "review" && (
                <div className="cms-fields two">
                  <label>
                    Guest rating
                    <select
                      value={draft.content.reviewRating}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          content: {
                            ...draft.content,
                            reviewRating: Number(event.target.value),
                          },
                        })
                      }
                    >
                      {[5, 4, 3, 2, 1].map((rating) => (
                        <option key={rating} value={rating}>
                          {rating} {rating === 1 ? "star" : "stars"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Guest attribution
                    <input
                      value={draft.content.reviewAuthor}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          content: { ...draft.content, reviewAuthor: event.target.value },
                        })
                      }
                      placeholder="A guest"
                    />
                  </label>
                </div>
              )}
              {draft.type === "home" && (
                <section className="cms-block-builder" aria-label="Homepage sections">
                  <div className="cms-block-builder-heading">
                    <div>
                      <h3>Homepage sections</h3>
                      <p>
                        Edit section copy and visibility. Section cards use published pages of the
                        matching type.
                      </p>
                    </div>
                  </div>
                  {HOMEPAGE_SECTION_EDITOR_ITEMS.map((item) => {
                    const section = draft.content.homepageSections[item.key];
                    return (
                      <article className="cms-block-card" key={item.key}>
                        <div className="cms-block-card-heading">
                          <div>
                            <strong>{item.title}</strong>
                            <p className="cms-home-section-helper">{item.helper}</p>
                          </div>
                          <label className="cms-home-section-toggle">
                            <input
                              type="checkbox"
                              checked={section.enabled}
                              onChange={(event) =>
                                updateHomepageSection(item.key, { enabled: event.target.checked })
                              }
                            />
                            Show section
                          </label>
                        </div>
                        <div className="cms-fields two">
                          <label>
                            Eyebrow
                            <input
                              value={section.eyebrow}
                              onChange={(event) =>
                                updateHomepageSection(item.key, { eyebrow: event.target.value })
                              }
                            />
                          </label>
                          <label>
                            Heading
                            <input
                              value={section.heading}
                              onChange={(event) =>
                                updateHomepageSection(item.key, { heading: event.target.value })
                              }
                            />
                          </label>
                          <label>
                            Introduction
                            <textarea
                              rows={2}
                              value={section.description}
                              onChange={(event) =>
                                updateHomepageSection(item.key, {
                                  description: event.target.value,
                                })
                              }
                            />
                          </label>
                          {item.key === "accommodations" && (
                            <>
                              <label>
                                View-all link label
                                <input
                                  value={section.actionLabel}
                                  onChange={(event) =>
                                    updateHomepageSection(item.key, {
                                      actionLabel: event.target.value,
                                    })
                                  }
                                />
                              </label>
                              <label>
                                Empty accommodation message
                                <input
                                  value={section.emptyMessage}
                                  onChange={(event) =>
                                    updateHomepageSection(item.key, {
                                      emptyMessage: event.target.value,
                                    })
                                  }
                                />
                              </label>
                            </>
                          )}
                          {item.key === "experiences" && (
                            <>
                              <label>
                                Highlight heading
                                <input
                                  value={section.asideHeading}
                                  onChange={(event) =>
                                    updateHomepageSection(item.key, {
                                      asideHeading: event.target.value,
                                    })
                                  }
                                />
                              </label>
                              <label>
                                Explore link label
                                <input
                                  value={section.actionLabel}
                                  onChange={(event) =>
                                    updateHomepageSection(item.key, {
                                      actionLabel: event.target.value,
                                    })
                                  }
                                />
                              </label>
                            </>
                          )}
                          {item.key === "offers" && (
                            <label>
                              Offer button label
                              <input
                                value={section.actionLabel}
                                onChange={(event) =>
                                  updateHomepageSection(item.key, {
                                    actionLabel: event.target.value,
                                  })
                                }
                              />
                            </label>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </section>
              )}
              <div className="cms-block-builder">
                <div className="cms-block-builder-heading">
                  <div>
                    <h3>Page blocks</h3>
                    <p>Add content or gallery blocks, then arrange them in display order.</p>
                  </div>
                  <div className="cms-block-add-actions">
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => addContentBlock("content")}
                    >
                      + Content block
                    </button>
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => addContentBlock("gallery")}
                    >
                      + Gallery block
                    </button>
                  </div>
                </div>
                {draft.content.blocks.length === 0 && (
                  <p className="cms-block-empty">No blocks yet. Add a content or gallery block.</p>
                )}
                {draft.content.blocks.map((block, index) => (
                  <article className="cms-block-card" key={`${block.type}-${index}`}>
                    <div className="cms-block-card-heading">
                      <strong>
                        {block.type === "gallery" ? "Gallery block" : "Content block"} {index + 1}
                      </strong>
                      <div className="cms-block-controls">
                        <button
                          className="button secondary"
                          type="button"
                          onClick={() => moveContentBlock(index, -1)}
                          disabled={index === 0}
                          aria-label={`Move block ${index + 1} up`}
                        >
                          Move up
                        </button>
                        <button
                          className="button secondary"
                          type="button"
                          onClick={() => moveContentBlock(index, 1)}
                          disabled={index === draft.content.blocks.length - 1}
                          aria-label={`Move block ${index + 1} down`}
                        >
                          Move down
                        </button>
                        <button
                          className="cms-danger"
                          type="button"
                          onClick={() => removeContentBlock(index)}
                          aria-label={`Remove block ${index + 1}`}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                    {block.type === "content" ? (
                      <div className="cms-block-fields">
                        <label>
                          Eyebrow
                          <input
                            value={block.eyebrow}
                            onChange={(event) =>
                              updateContentBlock(index, { eyebrow: event.target.value })
                            }
                          />
                        </label>
                        <label>
                          Heading
                          <input
                            value={block.heading}
                            onChange={(event) =>
                              updateContentBlock(index, { heading: event.target.value })
                            }
                          />
                        </label>
                        <label>
                          Text
                          <textarea
                            rows={4}
                            value={block.body}
                            onChange={(event) =>
                              updateContentBlock(index, { body: event.target.value })
                            }
                          />
                        </label>
                        <div className="cms-media-control">
                          <label>
                            Image or video URL (optional)
                            <input
                              value={block.imageUrl}
                              onChange={(event) =>
                                updateContentBlock(index, { imageUrl: event.target.value })
                              }
                              placeholder="Choose media or paste a URL"
                            />
                          </label>
                          <button
                            className="button secondary"
                            type="button"
                            onClick={() => openMediaPicker({ kind: "content", blockIndex: index })}
                          >
                            Choose media
                          </button>
                        </div>
                        {block.imageUrl && (
                          <div className="cms-media-current">
                            {isVideoUrl(block.imageUrl) ? (
                              <video src={block.imageUrl} controls preload="metadata" />
                            ) : (
                              <img src={block.imageUrl} alt="" />
                            )}
                            <small>
                              {isVideoUrl(block.imageUrl) ? "Selected video" : "Selected image"}
                            </small>
                          </div>
                        )}
                        <label>
                          Image alternative text
                          <input
                            value={block.imageAlt}
                            onChange={(event) =>
                              updateContentBlock(index, { imageAlt: event.target.value })
                            }
                          />
                        </label>
                      </div>
                    ) : (
                      <div className="cms-gallery-images">
                        {block.images.map((image, imageIndex) => (
                          <div className="cms-gallery-image-row" key={imageIndex}>
                            <div className="cms-media-control">
                              <label>
                                Image or video URL
                                <input
                                  value={image}
                                  onChange={(event) =>
                                    updateGalleryImage(index, imageIndex, event.target.value)
                                  }
                                  placeholder="Choose media or paste a URL"
                                />
                              </label>
                              <button
                                className="button secondary"
                                type="button"
                                onClick={() =>
                                  openMediaPicker({
                                    kind: "gallery",
                                    blockIndex: index,
                                    imageIndex,
                                  })
                                }
                              >
                                Choose media
                              </button>
                            </div>
                            <button
                              className="cms-danger"
                              type="button"
                              onClick={() => removeGalleryImage(index, imageIndex)}
                              aria-label={`Remove gallery image ${imageIndex + 1}`}
                            >
                              Remove image
                            </button>
                            {image && (
                              <div className="cms-media-current">
                                {isVideoUrl(image) ? (
                                  <video src={image} controls preload="metadata" />
                                ) : (
                                  <img src={image} alt="" />
                                )}
                                <small>
                                  {isVideoUrl(image) ? "Selected video" : "Selected image"}
                                </small>
                              </div>
                            )}
                          </div>
                        ))}
                        <button
                          className="button secondary"
                          type="button"
                          onClick={() => addGalleryImage(index)}
                        >
                          + Add gallery image
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
              <div className="cms-fields two">
                <label>
                  SEO title
                  <input
                    value={draft.seoTitle}
                    onChange={(event) => setDraft({ ...draft, seoTitle: event.target.value })}
                    maxLength={180}
                  />
                </label>
                <label>
                  SEO description
                  <textarea
                    rows={2}
                    value={draft.seoDescription}
                    onChange={(event) => setDraft({ ...draft, seoDescription: event.target.value })}
                    maxLength={320}
                  />
                </label>
              </div>
              <div className="cms-actions">
                <button className="button" disabled={busy}>
                  {busy ? "Saving…" : draft.status === "published" ? "Save changes" : "Save draft"}
                </button>
                {draft.id && (
                  <button
                    className="button secondary"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void submit(
                        { preventDefault() {} } as FormEvent<HTMLFormElement>,
                        async () => {
                          if (draft.status === "published") {
                            await api(`/website/cms/pages/${draft.id}/unpublish`, "POST", {});
                            setMessage("Page unpublished.");
                          } else {
                            await api(`/website/cms/pages/${draft.id}/publish`, "POST", {});
                            setMessage("Page published.");
                          }
                          await loadCms();
                        },
                      )
                    }
                  >
                    {draft.status === "published" ? "Unpublish" : "Publish"}
                  </button>
                )}
                {draft.id && (
                  <button
                    className="cms-danger"
                    type="button"
                    onClick={() =>
                      void submit(
                        { preventDefault() {} } as FormEvent<HTMLFormElement>,
                        async () => {
                          await api(`/website/cms/pages/${draft.id}`, "DELETE");
                          setDraft(emptyDraft());
                          setSelectedId("");
                          setPreview(null);
                          await loadCms();
                          setMessage("Page archived.");
                        },
                      )
                    }
                  >
                    Archive page
                  </button>
                )}
              </div>
            </form>

            {preview && (
              <article className="cms-preview">
                <p className="eyebrow">PRIVATE PREVIEW · NOT PUBLIC</p>
                <h2>{preview.title}</h2>
                <p>{preview.excerpt}</p>
                <p>
                  <strong>/{preview.slug}</strong> · {preview.locale} · {preview.status}
                </p>
                {contentFromValue(preview.content).blocks.map((block, index) => (
                  <section className="cms-preview-block" key={`${block.type}-${index}`}>
                    {block.type === "content" ? (
                      <>
                        <strong>{block.heading || "Content block"}</strong>
                        {block.body && <p>{block.body}</p>}
                        {block.imageUrl && <small>Image: {block.imageUrl}</small>}
                      </>
                    ) : (
                      <strong>Gallery block · {block.images.length} images</strong>
                    )}
                  </section>
                ))}
              </article>
            )}
          </section>
        </div>
      )}

      {activeTab === "design" && (
        <section className="card cms-settings">
          <p className="eyebrow">YOUR RESORT, YOUR IDENTITY</p>
          <h2>Brand, navigation and search appearance</h2>
          <form onSubmit={(event) => void saveSettings(event)}>
            <div className="cms-fields two">
              <label>
                Website template
                <select value={template} onChange={(event) => setTemplate(event.target.value)}>
                  <option value="coastal-editorial">Coastal Editorial</option>
                  <option value="garden-retreat">Garden Retreat</option>
                  <option value="modern-minimal">Modern Minimal</option>
                </select>
              </label>
              <label>
                Default language
                <input
                  value={locale}
                  onChange={(event) => setLocale(event.target.value)}
                  placeholder="en"
                />
              </label>
              <label>
                Supported languages
                <input
                  value={locales}
                  onChange={(event) => setLocales(event.target.value)}
                  placeholder="en, fr, de"
                />
              </label>
            </div>
            <label>
              Branding settings (JSON)
              <textarea
                className="code-input"
                rows={9}
                value={brandJson}
                onChange={(event) => setBrandJson(event.target.value)}
                spellCheck={false}
              />
            </label>
            <label>
              Navigation menu (JSON)
              <textarea
                className="code-input"
                rows={8}
                value={navigationJson}
                onChange={(event) => setNavigationJson(event.target.value)}
                spellCheck={false}
              />
            </label>
            <label>
              Social media links (JSON)
              <textarea
                className="code-input"
                rows={5}
                value={socialJson}
                onChange={(event) => setSocialJson(event.target.value)}
                spellCheck={false}
              />
            </label>
            <label>
              Default SEO metadata (JSON)
              <textarea
                className="code-input"
                rows={5}
                value={seoJson}
                onChange={(event) => setSeoJson(event.target.value)}
                spellCheck={false}
              />
            </label>
            <button className="button" disabled={busy}>
              Save website settings
            </button>
          </form>
          <p className="cms-hint">
            Branding JSON accepts <code>logoUrl</code>, <code>heroImage</code>,{" "}
            <code>accentColor</code>, <code>inkColor</code>, <code>backgroundColor</code>,{" "}
            <code>announcement</code>, <code>contactEmail</code> and <code>contactPhone</code>.
            Color values are limited to hex colors.
          </p>
        </section>
      )}

      {activeTab === "media" && (
        <section className="card cms-settings">
          <p className="eyebrow">IMAGE & VIDEO LIBRARY</p>
          <h2>Upload resort media</h2>
          <p>
            Images and videos up to 20 MB are stored in the resort’s configured media bucket.
            Uploaded media appears in this resort’s library and can be selected in page content.
          </p>
          <form className="cms-upload" onSubmit={(event) => void uploadFile(event)}>
            <label>
              Image or video
              <input
                key={fileInputKey}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime"
                onChange={(event) => void chooseFile(event)}
                required
              />
            </label>
            <label>
              Alternative text (for images)
              <input value={altText} onChange={(event) => setAltText(event.target.value)} />
            </label>
            <button className="button" disabled={busy || !file}>
              {busy ? "Uploading…" : "Upload media"}
            </button>
          </form>
          <div className="cms-media-grid">
            {cms.assets.map((asset) => (
              <article className="cms-media" key={asset.id}>
                {asset.mediaType === "image" ? (
                  <img src={asset.url} alt={asset.altText || asset.name} />
                ) : (
                  <video src={asset.url} controls preload="metadata" />
                )}
                <div>
                  <strong>{asset.name}</strong>
                  <small>
                    {asset.mediaType} · {asset.altText || "No alt text"}
                  </small>
                </div>
                <button
                  className="text-button"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(asset.url)
                      .then(() => setMessage("Media URL copied."))
                      .catch(showError)
                  }
                >
                  Copy URL
                </button>
                <button
                  className="cms-danger"
                  onClick={() =>
                    void submit({ preventDefault() {} } as FormEvent<HTMLFormElement>, async () => {
                      await api(`/website/cms/assets/${asset.id}`, "DELETE");
                      await loadCms();
                      setMessage("Media record archived.");
                    })
                  }
                >
                  Remove
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      {mediaTarget && (
        <div
          className="cms-media-picker-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setMediaTarget(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setMediaTarget(null);
          }}
        >
          <section
            className="cms-media-picker"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cms-media-picker-title"
          >
            <header className="cms-media-picker-heading">
              <div>
                <p className="eyebrow">RESORT MEDIA LIBRARY</p>
                <h2 id="cms-media-picker-title">Choose an image or video</h2>
                <p>Select an existing asset or upload new media for this resort.</p>
              </div>
              <button
                className="cms-media-picker-close"
                type="button"
                aria-label="Close media library"
                autoFocus
                onClick={() => setMediaTarget(null)}
              >
                ×
              </button>
            </header>
            <form className="cms-picker-upload" onSubmit={(event) => void uploadFile(event)}>
              <label>
                Upload image or video
                <input
                  key={`picker-${fileInputKey}`}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime"
                  onChange={(event) => void chooseFile(event)}
                />
              </label>
              <label>
                Alternative text (for images)
                <input value={altText} onChange={(event) => setAltText(event.target.value)} />
              </label>
              <button className="button" disabled={busy || !file}>
                {busy ? "Uploading…" : "Upload to library"}
              </button>
            </form>
            {error && (
              <p className="error cms-picker-error" role="alert">
                {error}
              </p>
            )}
            {cms.assets.length ? (
              <div className="cms-picker-grid">
                {cms.assets.map((asset) => (
                  <article className="cms-media cms-picker-asset" key={asset.id}>
                    {asset.mediaType === "image" ? (
                      <img src={asset.url} alt={asset.altText || asset.name} />
                    ) : (
                      <video src={asset.url} controls preload="metadata" />
                    )}
                    <div>
                      <strong>{asset.name}</strong>
                      <small>
                        {asset.mediaType} · {asset.altText || "No alternative text"}
                      </small>
                    </div>
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => selectMedia(asset)}
                    >
                      Select {asset.mediaType}
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <p className="cms-picker-empty">
                No media uploaded yet. Upload an image or video above to get started.
              </p>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
