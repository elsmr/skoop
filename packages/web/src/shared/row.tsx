import { type ReactNode, useId } from "react";
import { Heading } from "@skoop/ui";
import { Link } from "wouter";
import { roving, rowKeyNav } from "@/keys";
import { m as msg } from "@/paraglide/messages";

// One horizontal shelf of cards (TV Shelf.kt): a heading that lights up while
// the row is active, and the way to all of it. Bleeds into the page's padding
// so a grown card is not clipped at the edge; the bottom padding is where the
// active card's caption appears.
export const Row = ({
  title,
  more,
  children,
}: {
  title: string;
  // Where "See all" goes.
  more?: string;
  // TitleCards.
  children: ReactNode;
}) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className="title-row-section">
      <div className="title-row-head flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <Heading id={id}>{title}</Heading>
        {more && (
          <Link
            href={more}
            className="title-row-all ml-auto rounded-sm text-meta text-muted-foreground opacity-0 outline-none hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-ring"
          >
            {msg.foundation_see_all()} ›
          </Link>
        )}
      </div>
      <ul
        data-row
        ref={roving}
        onKeyDown={rowKeyNav}
        className="title-row -mx-4 flex gap-(--card-gap) overflow-x-auto scroll-px-6 px-4 pb-6 sm:-mx-6 sm:px-6 sm:pb-18 lg:-mx-14 lg:scroll-px-14 lg:px-14"
      >
        {children}
      </ul>
    </section>
  );
};
