/**
 * Home — a personalized feed, not a fixed page.
 *
 * This view holds no recommendation logic of its own: sections come from
 * lib/recs (profile → candidates → section builder → feed hook), and each
 * section self-describes its title, subtitle, layout and items. The view's
 * whole job is to render whatever the engine chose — new section types and
 * reorderings appear without touching this file.
 *
 * Visual language follows the reference layouts: quick-resume tiles, square
 * album/track cards, circular artist cards, mix cards with name bands, and
 * pastel radio tiles with contextual "reason" subtitles.
 */
import { ArrowRight, Crown, Download, Play, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { AlbumCard, ArtistCard, HomeShelfView, TrackCard } from "../components/Cards";
import { Crate } from "../components/Crate";
import { EyebrowHeader, MixCard, RadioCard, SideCard, TrackColumns, homeTrackMenu } from "../components/recCards";
import { Artwork, Shelf, ShelfScroller, ShelfSkeleton } from "../components/primitives";
import { FitText } from "../components/FitText";
import { shortTitle } from "../lib/format";
import { useHomeFeed } from "../lib/recs/feed";
import { useDrag } from "../lib/dnd";
import { historyMenuItems } from "../lib/trackActions";
import type { HomeSection } from "../lib/recs/sections";
import { useHomeEngagement } from "../stores/homeEngagement";
import { usePlayer } from "../stores/player";
import { tintHoverHandlers, useUI } from "../stores/ui";
import { usePremium } from "../stores/premium";
import type { Track } from "../types";

/** Quick-resume tiles — the compact 2×3 grid straight from history. Hovering
    a tile shows its artwork in the panel's glow (components/CoverGlow), and
    every tile is a drag source for the library. */
function QuickTile({ track }: { track: Track }) {
  const playQueue = usePlayer((s) => s.playQueue);
  const drag = useDrag({ track });
  const open = (): void => playQueue([track], 0);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        useUI.getState().openContextMenu(e.clientX, e.clientY, historyMenuItems(track));
      }}
      {...tintHoverHandlers(track.thumb)}
      {...drag.props}
      className={`fit-host group flex items-center gap-3 h-16 pr-3 rounded-lg bg-ink-hi/[0.03] text-left hover:bg-ink-hi/[0.08] transition-all overflow-hidden cursor-pointer select-none ${
        drag.dragging ? "opacity-40" : ""
      }`}
    >
      <Artwork src={track.thumb} className="h-16 w-16 rounded-none shrink-0" iconClassName="w-5 h-5" alt="" />
      <div className="min-w-0 flex-1">
        <FitText
          lines={2}
          text={shortTitle(track.title)}
          full={track.title}
          className="text-[13px] font-medium leading-[1.3] text-ink group-hover:text-ink-hi transition-colors"
        />
        <FitText text={track.artist} className="text-xs text-ink-faint mt-0.5" />
      </div>
      <span className="w-9 h-9 rounded-full bg-primary text-on-primary grid place-items-center shadow-elev opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
        <Play className="w-4 h-4 fill-current ml-0.5" />
      </span>
    </div>
  );
}

/** Cold-start browse chips — the honest fallback while taste is unknown. */
function MoodChips({ moods }: { moods: string[] }) {
  const setQuery = useUI((s) => s.setSearchQuery);
  const navigate = useUI((s) => s.navigate);
  return (
    <div className="flex flex-wrap gap-2">
      {moods.map((mood) => (
        <button
          key={mood}
          onClick={() => {
            setQuery(mood);
            navigate({ name: "search" });
          }}
          className="px-4 py-2 rounded-full bg-ink-hi/[0.05] text-[13px] font-medium text-ink hover:bg-ink-hi/[0.09] hover:text-ink-hi transition-colors duration-150"
        >
          {mood}
        </button>
      ))}
    </div>
  );
}

/**
 * Renders one section however it asks to be rendered. Adding a new section
 * type = a new entry in the builder + (only if genuinely new) a new case here.
 */
function SectionView({ section }: { section: HomeSection }) {
  const navigate = useUI((s) => s.navigate);

  const eyebrow = section.eyebrow;
  const openArtist = eyebrow ? () => navigate({ name: "artist", param: eyebrow.artistId }) : undefined;

  if (section.layout === "yt-shelf" && section.shelf) {
    return <HomeShelfView shelf={section.shelf} />;
  }
  if (section.layout === "crate" && section.playlists) {
    return <Crate title={section.title} playlists={section.playlists} className="animate-slide-up" />;
  }

  const body = (() => {
    if (section.layout === "tiles") {
      const tileTracks = section.items.flatMap((it) => (it.style === "track" ? [it.track] : []));
      return (
        <div className="tile-host">
          <div className="tile-grid">
            {tileTracks.map((t) => (
              <QuickTile key={t.id} track={t} />
            ))}
          </div>
        </div>
      );
    }
    if (section.layout === "moods") {
      return <MoodChips moods={section.moods ?? []} />;
    }
    if (section.layout === "list") {
      return <TrackColumns items={section.items.flatMap((it) => (it.style === "track" ? [it] : []))} />;
    }
    return (
      <ShelfScroller>
        {section.items.map((item, i) => {
          const key = `${section.id}-${item.style}-${i}`;
          switch (item.style) {
            case "track":
              return <TrackCard key={key} track={item.track} menu={() => homeTrackMenu(item.track)} />;
            case "album":
              return <AlbumCard key={key} album={item.album} />;
            case "artist":
              return <ArtistCard key={key} artist={item.artist} />;
            case "mix":
              return <MixCard key={key} item={item} />;
            case "side":
              return <SideCard key={key} item={item} />;
            case "radio":
              return <RadioCard key={key} item={item} />;
            default:
              return null;
          }
        })}
      </ShelfScroller>
    );
  })();

  return (
    <section className="animate-slide-up">
      {eyebrow ? (
        <>
          <EyebrowHeader eyebrow={eyebrow} onOpen={openArtist as () => void} />
          {body}
        </>
      ) : (
        <Shelf title={section.title} subtitle={section.subtitle}>
          {body}
        </Shelf>
      )}
    </section>
  );
}

function HomePremiumBanner() {
  const pricing = usePremium((s) => s.pricing);
  const entitlement = usePremium((s) => s.entitlement);
  const openModal = usePremium((s) => s.openModal);

  const isLifetime = entitlement?.isLifetime && entitlement?.active;
  const isLaunch = pricing?.isLaunchActive ?? false;
  const price = pricing?.currentLifetimePrice ?? (isLaunch ? 149 : 199);
  const regular = pricing?.regularLifetimePrice ?? 199;
  const discount = pricing?.lifetimeDiscount ?? 50;

  if (isLifetime) {
    return (
      <div className="relative overflow-hidden rounded-2xl border border-amber-500/20 bg-gradient-to-r from-amber-500/10 via-amber-950/10 to-transparent p-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-amber-500/20 text-amber-400 grid place-items-center">
            <Crown className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-ink-hi">PRAVIX Lifetime VIP Member</span>
              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[11px] font-bold">ACTIVE</span>
            </div>
            <p className="text-xs text-ink-faint mt-0.5">Permanent offline downloads, ultra bitrate, and VIP leaderboard status.</p>
          </div>
        </div>
        <button
          onClick={openModal}
          className="px-3.5 py-1.5 rounded-lg bg-ink-hi/[0.08] hover:bg-ink-hi/[0.14] text-xs font-medium text-ink-hi transition-colors"
        >
          Membership Details
        </button>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-500/15 via-rose-500/10 to-purple-600/15 p-5 md:p-6 shadow-elev">
      {/* Decorative ambient background glow */}
      <div className="absolute -top-16 -right-16 w-56 h-56 rounded-full bg-amber-500/15 blur-3xl pointer-events-none" />
      <div className="absolute -bottom-16 -left-16 w-56 h-56 rounded-full bg-purple-500/15 blur-3xl pointer-events-none" />

      <div className="relative flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-bold tracking-wide uppercase">
              <Sparkles className="w-3.5 h-3.5 animate-pulse" />
              {isLaunch ? "Special Launch Offer" : "Special Premium Access"}
            </span>
            {isLaunch && (
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                Save ₹{discount}
              </span>
            )}
            {isLaunch && pricing?.launchEndAtIst && (
              <span className="text-[11px] text-amber-200/80 font-medium">
                Ends: {pricing.launchEndAtIst}
              </span>
            )}
          </div>

          <div>
            <h2 className="text-xl md:text-2xl font-bold tracking-tight text-white flex items-center gap-2">
              <span>Upgrade to PRAVIX Lifetime Premium</span>
              <Crown className="w-5 h-5 text-amber-400 inline" />
            </h2>
            <p className="text-xs md:text-sm text-neutral-300 mt-1 max-w-xl">
              Pay once, enjoy forever. Unlock high-quality song downloads for offline playback, ad-free listening, and exclusive leaderboard perks.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-300 font-medium">
            <span className="flex items-center gap-1.5 text-amber-200">
              <Download className="w-3.5 h-3.5" /> High-Quality Downloads
            </span>
            <span className="flex items-center gap-1.5 text-amber-200">
              <Zap className="w-3.5 h-3.5" /> Ultra Bitrate Audio
            </span>
            <span className="flex items-center gap-1.5 text-amber-200">
              <ShieldCheck className="w-3.5 h-3.5" /> Permanent Access
            </span>
          </div>
        </div>

        <div className="flex md:flex-col items-center md:items-end justify-between w-full md:w-auto gap-4 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-ink-hi/10">
          <div className="text-left md:text-right">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl md:text-3xl font-extrabold text-amber-300">₹{price}</span>
              {isLaunch && (
                <span className="text-base text-neutral-400 line-through">₹{regular}</span>
              )}
            </div>
            <span className="text-[11px] text-neutral-400 block font-medium">One-time payment</span>
          </div>

          <button
            onClick={openModal}
            className="group px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 text-black font-bold text-sm shadow-lg hover:shadow-amber-500/25 hover:brightness-105 active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
          >
            <span>{isLaunch ? `Claim Offer — ₹${price}` : `Get Lifetime — ₹${price}`}</span>
            <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function HomeView() {
  const { sections, profile } = useHomeFeed();

  return (
    <div className="relative">
      <h1 className="sr-only">Home</h1>
      <div className="relative space-y-8">
        <HomePremiumBanner />

        {sections.map((section) => (
          // A press inside a row counts for its kind: the rows you play from rise on your next visit.
          <div
            key={section.id}
            onClickCapture={(e) => {
              if ((e.target as HTMLElement).closest("button, [role='button'], a")) useHomeEngagement.getState().tap(section.kind);
            }}
          >
            <SectionView section={section} />
          </div>
        ))}

        {/* Stats still loading on a cold app launch — hold the layout. */}
        {!profile && (
          <div className="space-y-10">
            <ShelfSkeleton />
            <ShelfSkeleton />
          </div>
        )}
      </div>
    </div>
  );
}
