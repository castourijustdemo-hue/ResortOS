import type { Metadata } from "next";
import { loadWebsite, WebsitePageView } from "./site";

type PageProps = {
  searchParams: Promise<{ locale?: string }>;
};

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const params = await searchParams;
  const { data } = await loadWebsite("/", params.locale);
  if (!data) return { title: "Resort stays" };
  const defaults = data.settings?.seoDefaults ?? {};
  const seoDefaults = defaults as { title?: string; description?: string };
  return {
    title: data.page.seoTitle || seoDefaults.title || `${data.page.title} | ${data.resort.name}`,
    description:
      data.page.seoDescription || seoDefaults.description || data.page.excerpt || undefined,
  };
}

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: PageProps) {
  const params = await searchParams;
  const result = await loadWebsite("/", params.locale);
  return <WebsitePageView data={result.data} error={result.error} />;
}
