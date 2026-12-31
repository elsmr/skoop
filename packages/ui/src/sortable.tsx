import * as React from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, GripVertical } from "lucide-react";
import { type DragControls, Reorder, useDragControls } from "motion/react";
import { IconButton } from "./button";
import { cn } from "./utils";

type Ctx = { axis: "x" | "y"; values: readonly string[]; move: (value: string, by: -1 | 1) => void };
const SortableContext = React.createContext<Ctx | null>(null);
const ItemContext = React.createContext<{ value: string; controls: DragControls } | null>(null);
const DropContext = React.createContext<(value: string) => void>(() => {});

// A list the user puts in order. Three ways, same result: the move buttons,
// Alt+arrow on anything focused inside an item, or dragging its grip.
// `children` draws one item, a SortableItem, per value: during a drag the
// list is drawn in the order being dragged, not yet in `values`.
// `onValuesChange` hears each finished move (a drop, a press), never the
// steps of a drag. `announce` says where an item landed, for screen readers.
function Sortable<T extends string>({
  label,
  values,
  onValuesChange,
  announce,
  axis = "y",
  className,
  children,
}: {
  label: string;
  values: readonly T[];
  onValuesChange: (values: T[]) => void;
  announce: (value: T, position: number, count: number) => string;
  axis?: "x" | "y";
  className?: string;
  children: (value: T) => React.ReactNode;
}) {
  const [dragging, setDragging] = React.useState<T[]>();
  const [said, setSaid] = React.useState("");
  // Reordering keyed nodes can drop focus from the one that moved.
  const refocus = React.useRef<HTMLElement | null>(null);
  const order: T[] = dragging ?? [...values];

  React.useLayoutEffect(() => {
    const el = refocus.current;
    refocus.current = null;
    if (el && el.isConnected && document.activeElement !== el) el.focus();
  }, [values]);

  const settle = (next: T[], value: T) => {
    setSaid(announce(value, next.indexOf(value) + 1, next.length));
    onValuesChange(next);
  };

  const move = (value: string, by: -1 | 1) => {
    const from = values.findIndex((v) => v === value);
    const to = from + by;
    const moved = values[from];
    const other = values[to];
    if (moved === undefined || other === undefined) return;
    const next = values.map((v, i) => (i === from ? other : i === to ? moved : v));
    refocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    settle(next, moved);
  };

  const drop = (value: string) => {
    const moved = dragging?.find((v) => v === value);
    if (dragging && moved !== undefined && dragging.some((v, i) => v !== values[i])) settle(dragging, moved);
    setDragging(undefined);
  };

  return (
    <SortableContext.Provider value={{ axis, values: order, move }}>
      <DropContext.Provider value={drop}>
        <Reorder.Group
          as="ul"
          axis={axis}
          values={order}
          onReorder={setDragging}
          aria-label={label}
          className={cn("flex gap-1", axis === "y" && "flex-col", className)}
        >
          {order.map((v) => (
            <React.Fragment key={v}>{children(v)}</React.Fragment>
          ))}
        </Reorder.Group>
        <div aria-live="polite" className="sr-only">
          {said}
        </div>
      </DropContext.Provider>
    </SortableContext.Provider>
  );
}

const useSortable = () => {
  const ctx = React.useContext(SortableContext);
  const item = React.useContext(ItemContext);
  if (!ctx || !item) return undefined;
  const index = ctx.values.indexOf(item.value);
  return { ...ctx, ...item, index, first: index === 0, last: index === ctx.values.length - 1 };
};

const BACK = new Set(["ArrowUp", "ArrowLeft"]);
const FORWARD = new Set(["ArrowDown", "ArrowRight"]);

const step = (e: React.KeyboardEvent) => (BACK.has(e.key) ? -1 : FORWARD.has(e.key) ? 1 : undefined);

// One entry, `value` from the list's `values`. The grip leads; everything
// else is the caller's. With `grip={false}` so is the grip, a SortableGrip or
// none, and Alt+arrow stays with the fields inside.
function SortableItem({
  value,
  grip = true,
  className,
  children,
}: {
  value: string;
  grip?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const ctx = React.useContext(SortableContext);
  const drop = React.useContext(DropContext);
  const controls = useDragControls();
  return (
    <ItemContext.Provider value={{ value, controls }}>
      <Reorder.Item
        value={value}
        dragListener={false}
        dragControls={controls}
        // Animating its size too would stretch what is inside.
        layout="position"
        // Motion's own keys move an item without a drop, so the move would never be heard.
        tabIndex={undefined}
        onDragEnd={() => drop(value)}
        onKeyDown={(e: React.KeyboardEvent) => {
          const by = step(e);
          if (!grip || !e.altKey || !ctx || !by) return;
          e.preventDefault();
          ctx.move(value, by);
        }}
        className={cn(
          "relative flex items-center gap-2 rounded-lg bg-muted px-2 py-1.5 text-body data-[dragging]:z-(--z-raised) data-[dragging]:shadow-lift",
          className,
        )}
      >
        {grip && (
          <span
            aria-hidden
            onPointerDown={(e) => controls.start(e)}
            className="flex cursor-grab touch-none items-center text-muted-foreground active:cursor-grabbing"
          >
            <GripVertical className="size-4" />
          </span>
        )}
        {children}
      </Reorder.Item>
    </ItemContext.Provider>
  );
}

// The grip as a button: dragged, or the arrow keys once it has focus.
function SortableGrip({ label, className }: { label: string; className?: string }) {
  const s = useSortable();
  if (!s) return null;
  return (
    <IconButton
      size="sm"
      label={label}
      onPointerDown={(e) => s.controls.start(e)}
      onKeyDown={(e) => {
        const by = step(e);
        if (!by) return;
        e.preventDefault();
        s.move(s.value, by);
      }}
      className={cn("cursor-grab touch-none text-muted-foreground active:cursor-grabbing", className)}
    >
      <GripVertical />
    </IconButton>
  );
}

const ICONS = {
  x: { back: ChevronLeft, forward: ChevronRight },
  y: { back: ChevronUp, forward: ChevronDown },
};

// Moves its item one place. At the end it points to it is aria-disabled
// rather than disabled, so the focus a press carried there is not dropped.
function SortableMove({ direction, label }: { direction: "back" | "forward"; label: string }) {
  const s = useSortable();
  if (!s) return null;
  const Icon = ICONS[s.axis][direction];
  const end = direction === "back" ? s.first : s.last;
  return (
    <IconButton
      size="sm"
      label={label}
      aria-disabled={end}
      onClick={() => {
        if (!end) s.move(s.value, direction === "back" ? -1 : 1);
      }}
      className="aria-disabled:opacity-35 aria-disabled:hover:bg-transparent"
    >
      <Icon />
    </IconButton>
  );
}

export { Sortable, SortableGrip, SortableItem, SortableMove };
