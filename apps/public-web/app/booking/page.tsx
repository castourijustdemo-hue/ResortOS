import type { Metadata } from "next";
import { headers } from "next/headers";
import BookingJourney from "./journey";
import { configuredLocalResortSlug, isLocalHost } from "../site";

type PageProps = {
  searchParams: Promise<{
    hold?: string;
    checkIn?: string;
    checkOut?: string;
    adults?: string;
    children?: string;
    rooms?: string;
  }>;
};

export const metadata: Metadata = {
  title: "Book your stay",
  description: "Search live resort availability and reserve your stay.",
};

export default async function BookingPage({ searchParams }: PageProps) {
  const { hold, checkIn, checkOut, adults, children, rooms } = await searchParams;
  const host = (await headers()).get("host");
  const resortSlug = configuredLocalResortSlug(host);

  if (process.env.NODE_ENV !== "production" && isLocalHost(host) && !resortSlug) {
    return (
      <main className="booking-shell">
        <p>Set RESORT_SLUG in apps/public-web/.env.local, then restart the public website.</p>
      </main>
    );
  }

  return (
    <BookingJourney
      resortSlug={resortSlug}
      holdId={hold}
      initialCheckIn={checkIn}
      initialCheckOut={checkOut}
      initialAdults={adults}
      initialChildren={children}
      initialRooms={rooms}
    />
  );
}
