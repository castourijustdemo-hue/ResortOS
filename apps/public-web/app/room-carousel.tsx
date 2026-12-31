"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

const API = `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api"}/v1`;
const DAY_MS = 86_400_000;

type AvailableRoom = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  maxOccupancy: number;
  availableRooms: number;
  bedConfiguration: string | null;
  ratePlans: Array<{
    id: string;
    name: string;
    quote: { total: number };
  }>;
};

type PublishedRoomPage = {
  id: string;
  title: string;
  href: string;
  excerpt: string | null;
  imageUrl: string | null;
};

type RoomCard = {
  id: string;
  title: string;
  href: string;
  description: string | null;
  imageUrl: string | null;
  availableRoom?: AvailableRoom;
};

type Availability = {
  resort: { currency: string };
  stay: { nights: number };
  roomTypes: AvailableRoom[];
};

function localDate(offset: number): string {
  const date = new Date(Date.now() + offset * DAY_MS);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function formatPrice(value: number, currency: string): string {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

export default function RoomCarousel({
  resortSlug,
  bookingHref,
  excludedImageUrls,
  publishedRooms,
}: {
  resortSlug: string;
  bookingHref: string;
  excludedImageUrls: string[];
  publishedRooms: PublishedRoomPage[];
}) {
  const checkIn = localDate(1);
  const checkOut = localDate(2);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const isHoveredRef = useRef(false);
  const isFocusedRef = useRef(false);
  const isPointerDownRef = useRef(false);
  const trackRef = useRef<HTMLDivElement>(null);

  const search = useCallback(
    async (nextCheckIn: string, nextCheckOut: string) => {
      setBusy(true);
      setError("");
      setAvailability(null);
      try {
        const params = new URLSearchParams({
          checkIn: nextCheckIn,
          checkOut: nextCheckOut,
          adults: "2",
          children: "0",
          rooms: "1",
          resort: resortSlug,
        });
        const response = await fetch(`${API}/booking/availability?${params}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`Room availability could not be loaded (HTTP ${response.status}).`);
        }
        const result = (await response.json()) as Availability;
        setAvailability(result);
      } catch (reason) {
        setAvailability(null);
        setError(
          reason instanceof Error ? reason.message : "Room availability could not be loaded.",
        );
      } finally {
        setBusy(false);
      }
    },
    [resortSlug],
  );

  useEffect(() => {
    void search(localDate(1), localDate(2));
  }, [search]);

  useEffect(() => {
    if (trackRef.current) trackRef.current.scrollLeft = 0;
  }, [availability]);

  const rooms = availability?.roomTypes ?? [];
  const availableRoomNames = new Set(rooms.map((room) => room.name.trim().toLocaleLowerCase()));
  const publishedOnlyRooms = publishedRooms.filter(
    (page) => !availableRoomNames.has(page.title.trim().toLocaleLowerCase()),
  );
  const bookingParams = new URLSearchParams({
    checkIn,
    checkOut,
    adults: "2",
    children: "0",
    rooms: "1",
  });
  const cards: RoomCard[] = [
    ...rooms.map((room) => {
      const page = publishedRooms.find(
        (candidate) =>
          candidate.title.trim().toLocaleLowerCase() === room.name.trim().toLocaleLowerCase(),
      );
      return {
        id: room.id,
        title: room.name,
        href: `${bookingHref}?${bookingParams.toString()}`,
        description: page?.excerpt || room.description,
        imageUrl: room.imageUrl || page?.imageUrl || null,
        availableRoom: room,
      };
    }),
    ...publishedOnlyRooms.map((page) => ({
      id: page.id,
      title: page.title,
      href: page.href,
      description: page.excerpt,
      imageUrl: page.imageUrl,
    })),
  ];
  const usedImageKeys = new Set(
    excludedImageUrls.map((image) => {
      const parsed = new URL(image, "https://castouri.invalid");
      return `${parsed.origin}${parsed.pathname}`;
    }),
  );
  const cardsWithUniqueImages = cards.map((card) => {
    if (!card.imageUrl) return card;
    const parsed = new URL(card.imageUrl, "https://castouri.invalid");
    const key = `${parsed.origin}${parsed.pathname}`;
    if (usedImageKeys.has(key)) return { ...card, imageUrl: null };
    usedImageKeys.add(key);
    return card;
  });

  useEffect(() => {
    if (cardsWithUniqueImages.length < 2) return;

    const interval = window.setInterval(() => {
      if (
        isHoveredRef.current ||
        isFocusedRef.current ||
        isPointerDownRef.current ||
        document.hidden ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        return;
      }

      const viewport = trackRef.current;
      if (!viewport) return;

      const maxScroll = viewport.scrollWidth - viewport.clientWidth;
      if (maxScroll <= 1) return;

      const firstCard = viewport.querySelector<HTMLElement>(".site-room-carousel-card");
      const track = viewport.querySelector<HTMLElement>(".site-room-carousel-track");
      const gap = track ? Number.parseFloat(window.getComputedStyle(track).gap) || 0 : 0;
      const step = (firstCard?.getBoundingClientRect().width || viewport.clientWidth) + gap;
      const nextScroll =
        viewport.scrollLeft >= maxScroll - 2 ? 0 : Math.min(viewport.scrollLeft + step, maxScroll);

      viewport.scrollTo({ left: nextScroll, behavior: "smooth" });
    }, 5000);

    return () => window.clearInterval(interval);
  }, [cardsWithUniqueImages.length]);

  return (
    <>
      {busy && !availability && (
        <p className="site-room-carousel-message" role="status">
          Checking available rooms...
        </p>
      )}
      {!busy && error && (
        <p className="site-room-carousel-message" role="alert">
          {error}
        </p>
      )}
      {!busy && availability && rooms.length === 0 && (
        <p className="site-room-carousel-message" role="status">
          {publishedRooms.length
            ? "No rooms are bookable for those dates. Explore our published room options below."
            : "No rooms are available for those dates. Try another stay."}
        </p>
      )}

      {!busy && cards.length > 0 && (
        <section
          className="site-room-carousel"
          aria-label="Resort room options"
          aria-roledescription={cards.length > 1 ? "carousel" : undefined}
          onMouseEnter={() => {
            isHoveredRef.current = true;
          }}
          onMouseLeave={() => {
            isHoveredRef.current = false;
          }}
          onFocusCapture={() => {
            isFocusedRef.current = true;
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) isFocusedRef.current = false;
          }}
          onPointerDown={() => {
            isPointerDownRef.current = true;
          }}
          onPointerUp={() => {
            isPointerDownRef.current = false;
          }}
          onPointerCancel={() => {
            isPointerDownRef.current = false;
          }}
        >
          <div
            className={`site-room-carousel-viewport ${cards.length > 1 ? "is-carousel" : "is-static"}`}
            ref={trackRef}
          >
            <div
              className={`site-room-carousel-track ${cards.length > 1 ? "is-carousel" : "is-static"}`}
            >
              {cardsWithUniqueImages.map((card, index) => {
                const room = card.availableRoom;
                const rate = room?.ratePlans[0];
                return (
                  <article
                    className="site-room-carousel-card"
                    aria-roledescription="slide"
                    aria-label={`${index + 1} of ${cards.length}`}
                    key={card.id}
                  >
                    {card.imageUrl ? (
                      <img src={card.imageUrl} alt={card.title} />
                    ) : (
                      <div className="site-room-carousel-placeholder" aria-hidden="true" />
                    )}
                    <div className="site-room-carousel-copy">
                      <p className="site-kicker">
                        {room
                          ? `${room.availableRooms} ${room.availableRooms === 1 ? "room" : "rooms"} available`
                          : "Published room"}
                      </p>
                      <h3>{card.title}</h3>
                      {card.description && <p>{card.description}</p>}
                      {room && (
                        <p className="site-room-carousel-meta">
                          {room.bedConfiguration ? `${room.bedConfiguration} · ` : ""}
                          Up to {room.maxOccupancy} guests
                        </p>
                      )}
                      {rate && availability && (
                        <p className="site-room-carousel-price">
                          Total for {availability.stay.nights}{" "}
                          {availability.stay.nights === 1 ? "night" : "nights"}:{" "}
                          {formatPrice(rate.quote.total, availability.resort.currency)}
                        </p>
                      )}
                      <Link className="site-card-link" href={card.href}>
                        {room ? "Reserve this room" : "View room details"}{" "}
                        <span aria-hidden="true">→</span>
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
          {cards.length > 3 && (
            <div className="site-room-carousel-controls" aria-label="Room carousel controls">
              <button
                type="button"
                aria-label="Previous rooms"
                onClick={() =>
                  trackRef.current?.scrollBy({
                    left: -trackRef.current.clientWidth,
                    behavior: "smooth",
                  })
                }
              >
                ←
              </button>
              <span>{cards.length} room options</span>
              <button
                type="button"
                aria-label="Next rooms"
                onClick={() =>
                  trackRef.current?.scrollBy({
                    left: trackRef.current.clientWidth,
                    behavior: "smooth",
                  })
                }
              >
                →
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}
