import { HoverCard, HoverCardContent, HoverCardTrigger, MediaRow } from "@skoop/ui";
import { useRef, useState } from "react";
import { Link } from "wouter";
import { Poster } from "@/shared/Poster";
import { language } from "@/shared/languages";
import { artOf, metaOf } from "@/library/card";
import type { Title } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { titlePath } from "@/routes";
import { type Connection, type Kind, sharing, connectionPath } from "./connections";
import { seedOf } from "./seed";

const PEEK_WIDTH = 300;

const HEADING: Record<Kind, (v: string) => string> = {
  cast: (v) => msg.title_more_with({ name: v }),
  director: (v) => msg.title_more_from({ name: v }),
  genre: (v) => msg.title_more_genre({ genre: v }),
  decade: (v) => msg.title_more_decade({ decade: v }),
  imdb: (v) => msg.title_more_rated({ score: v }),
  lang: (v) => msg.title_more_in({ language: language(v) ?? v }),
};

// An attribute of the title as a quiet link to the shelf of the others that
// share it; resting on it peeks at up to four of them. Plain text when nothing
// else shares it. `count` is for people, whose reach is the interesting part.
export const Conn = ({
  c,
  titles,
  self,
  count = false,
  side = "bottom",
  children,
}: {
  c: Connection;
  titles: Title[];
  self: string;
  count?: boolean;
  side?: "bottom" | "right";
  children: React.ReactNode;
}) => {
  const others = sharing(titles, self, c);
  const link = useRef<HTMLAnchorElement>(null);
  // Beside the list the link sits in, clear of its neighbours, when the
  // viewport has room for it there; else under the link.
  const [place, setPlace] = useState<{ side: "bottom" | "right"; offset: number }>({ side: "bottom", offset: 8 });
  const measure = (open: boolean) => {
    const box = link.current?.closest("dl")?.getBoundingClientRect();
    const own = link.current?.getBoundingClientRect();
    if (!open || side !== "right" || !box || !own) return;
    const room = window.innerWidth - box.right - 14 >= PEEK_WIDTH + 8;
    setPlace(room ? { side: "right", offset: box.right - own.right + 14 } : { side: "bottom", offset: 8 });
  };
  if (others.length === 0) return <span>{children}</span>;
  const href = connectionPath(c);
  return (
    <HoverCard openDelay={300} closeDelay={160} onOpenChange={measure}>
      <HoverCardTrigger asChild>
        <Link
          ref={link}
          href={href}
          className="bg-[linear-gradient(currentColor,currentColor)] bg-[length:0%_--spacing(0.25)] bg-left-bottom bg-no-repeat outline-none transition-[color,background-size] duration-(--duration-base) ease-out hover:text-foreground hover:bg-[length:100%_--spacing(0.25)] focus-visible:rounded-xs focus-visible:text-foreground focus-visible:bg-[length:100%_--spacing(0.25)] focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          {children}
          {count && (
            <>
              <sup aria-hidden className="ml-0.5 text-2xs text-faint">
                {others.length}
              </sup>
              <span className="sr-only">, {msg.title_n_more({ count: others.length })}</span>
            </>
          )}
        </Link>
      </HoverCardTrigger>
      <HoverCardContent
        side={place.side}
        align="start"
        sideOffset={place.offset}
        collisionPadding={8}
        className="w-75 p-2"
      >
        <div className="px-2 pt-1.5 pb-2 text-meta font-medium">
          {HEADING[c.kind](c.value)}
          <span className="font-normal text-faint"> · {msg.title_n_more({ count: others.length })}</span>
        </div>
        {others.slice(0, 4).map((t) => (
          <Link
            key={t.imdbId}
            href={titlePath(t.imdbId)}
            state={seedOf(t)}
            className="block rounded-lg p-1.5 outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <MediaRow
              thumb={<Poster imdbId={t.imdbId} title="" src={artOf(t)} className="aspect-video rounded-sm" />}
              title={t.title}
              meta={metaOf(t).join(" · ")}
            />
          </Link>
        ))}
        <Link
          href={href}
          className="block rounded-md p-2 text-meta text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent"
        >
          {others.length > 4 ? msg.title_see_all({ count: others.length }) : msg.title_open_shelf()} ›
        </Link>
      </HoverCardContent>
    </HoverCard>
  );
};
