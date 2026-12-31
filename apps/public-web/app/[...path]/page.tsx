import type { Metadata } from "next";
import { loadWebsite, WebsitePageView } from "../site";

type PageProps = {
  params: Promise<{ path: string[] }>;
  searchParams: Promise<{ locale?: string }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const [{ path }, query] = await Promise.all([params, searchParams]);
  const { data } = await loadWebsite(`/${path.join("/")}`, query.locale);
  if (!data) return { title: "Resort stays" };
  const seo = (data.settings?.seoDefaults ?? {}) as { title?: string; description?: string };
  return {
    title: data.page.seoTitle || seo.title || `${data.page.title} | ${data.resort.name}`,
    description: data.page.seoDescription || seo.description || data.page.excerpt || undefined,
  };
}

export default async function ContentPage({ params, searchParams }: PageProps) {
  const [{ path }, query] = await Promise.all([params, searchParams]);
  const result = await loadWebsite(`/${path.join("/")}`, query.locale);
  return <WebsitePageView data={result.data} error={result.error} />;
}
