import { okAsync } from "@skoop/std/result";
import { Button, IconButton, Radio, RadioGroup, Select } from "@skoop/ui";
import { FolderPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { LibraryView } from "@skoop/contract";
import { roots } from "@/api/settings";
import { type PickedRoot, pickFolders, shellServer } from "@/player/native";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { type Fresh, KINDS, libraryOf, settable } from "./onboarding";
import { PathInput } from "./PathInput";

const NAME = { movies: msg.movies, series: msg.series };
type Choice = "fresh" | "media";

const Option = ({ value, title, hint }: { value: Choice; title: string; hint: string }) => (
  <Radio
    value={value}
    className="items-start rounded-lg bg-muted px-4 py-3 [&>button]:mt-0.5 transition-colors hover:bg-accent has-data-[state=checked]:bg-accent"
  >
    <span className="min-w-0">
      <span className="block text-body font-medium">{title}</span>
      <span className="mt-0.5 block text-2xs wrap-anywhere text-muted-foreground">{hint}</span>
    </span>
  </Radio>
);

const Picked = ({ rows, onChange }: { rows: PickedRoot[]; onChange: (next: PickedRoot[]) => void }) => (
  <ul className="space-y-2">
    {rows.map((root, i) => (
      <li key={root.path} className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-body break-all">{root.path}</span>
          <Select
            size="sm"
            className="w-28"
            aria-label={msg.kind_of_folder({ path: root.path })}
            value={root.kind}
            onChange={(e) =>
              onChange(rows.with(i, { ...root, kind: e.target.value === "series" ? "series" : "movies" }))
            }
          >
            <option value="movies">{msg.movies()}</option>
            <option value="series">{msg.series()}</option>
          </Select>
          <IconButton
            size="sm"
            className="text-muted-foreground hover:text-destructive"
            label={msg.remove_name({ name: root.path })}
            onClick={() => onChange(rows.toSpliced(i, 1))}
          >
            <Trash2 className="size-4" />
          </IconButton>
        </div>
        {root.copies && <p className="text-2xs text-muted-foreground">{msg.imports_copied()}</p>}
      </li>
    ))}
  </ul>
);

type Props = { library: LibraryView; onSaved: (now: LibraryView) => void; onSkip: () => void };

// The folders chosen here before, for someone who comes back to the step.
const chosen = (library: LibraryView, fresh: Fresh): PickedRoot[] => {
  const picked = KINDS.flatMap((kind) =>
    library[kind].source === "web" ? library[kind].paths.map((path) => ({ path, kind, copies: false })) : [],
  );
  return picked.every((r) => r.path === fresh[r.kind]) ? [] : picked;
};

type FootProps = { disabled: boolean; saving: boolean; onSave: () => void; onSkip: () => void };
const Foot = ({ disabled, saving, onSave, onSkip }: FootProps) => (
  <div className="space-y-3">
    <p className="text-meta text-muted-foreground">{msg.setup_no_folders()}</p>
    <div className="grid grid-cols-2 gap-3">
      <Button size="lg" variant="secondary" className="h-11 text-body" onClick={onSkip}>
        {msg.setup_skip()}
      </Button>
      <Button size="lg" className="h-11 text-body" disabled={disabled} loading={saving} onClick={onSave}>
        {msg.continue()}
      </Button>
    </div>
  </div>
);

const Native = ({ fresh, library, onSaved, onSkip }: Props & { fresh: Fresh }) => {
  const [picked, setPicked] = useState(() => chosen(library, fresh));
  const [choice, setChoice] = useState<Choice>(picked.length > 0 ? "media" : "fresh");
  const [picking, pick] = useTask();
  const [saving, save] = useTask();
  const add = () =>
    pick(pickFolders, (found) =>
      setPicked((was) => [...was, ...found.filter((r) => !was.some((x) => x.path === r.path))]),
    );
  const open = KINDS.filter((k) => settable(library[k]));
  // Set outside the app: not for this page to change, nor to put a folder in.
  const fixed = KINDS.filter((kind) => !open.includes(kind)).flatMap((kind) =>
    library[kind].paths.map((path) => ({ path, kind, copies: false })),
  );
  const mine = picked.filter((r) => open.includes(r.kind));
  const start = libraryOf(fresh, fixed);
  const folders = choice === "media" ? libraryOf(fresh, [...fixed, ...mine]) : start;
  const choose = (next: string) => {
    setChoice(next === "media" ? "media" : "fresh");
    if (next === "media" && picked.length === 0) void add();
  };
  return (
    <>
      <p className="text-body text-muted-foreground">{msg.your_media_lede()}</p>
      <RadioGroup label={msg.your_media()} value={choice} onValueChange={choose}>
        <Option
          value="fresh"
          title={msg.start_fresh()}
          hint={msg.start_fresh_hint({ movies: start.movies.join(", "), series: start.series.join(", ") })}
        />
        <Option value="media" title={msg.i_have_media()} hint={msg.i_have_media_hint()} />
      </RadioGroup>
      {choice === "media" && (
        <div className="space-y-3">
          <Picked rows={picked} onChange={setPicked} />
          {mine.length > 0 &&
            open
              .filter((k) => !mine.some((r) => r.kind === k))
              .map((k) => (
                <p key={k} className="text-meta wrap-anywhere text-muted-foreground">
                  {folders[k][0] === undefined ? (
                    msg.setup_kind_needs({ kind: NAME[k]() })
                  ) : (
                    <>
                      {msg.setup_kind_goes({ kind: NAME[k]() })}{" "}
                      <span className="text-foreground">{folders[k][0]}</span>
                    </>
                  )}
                </p>
              ))}
          <Button size="sm" variant="secondary" icon={<FolderPlus />} loading={picking} onClick={() => void add()}>
            {msg.add_folders()}
          </Button>
        </div>
      )}
      <Foot
        disabled={(choice === "media" && mine.length === 0) || open.some((k) => folders[k].length === 0)}
        saving={saving}
        onSave={() => void save(() => roots.set(Object.fromEntries(open.map((k) => [k, folders[k]]))), onSaved)}
        onSkip={onSkip}
      />
    </>
  );
};

// Paths on the server, which a browser cannot pick from.
const Typed = ({ library, onSaved, onSkip }: Props) => {
  const open = KINDS.filter((k) => settable(library[k]));
  const [paths, setPaths] = useState({ movies: library.movies.paths, series: library.series.paths });
  const [saving, save] = useTask();
  const entered = open.map((k) => [k, paths[k].map((p) => p.trim()).filter(Boolean)] as const);
  return (
    <>
      <p className="text-body text-muted-foreground">{msg.your_media_lede()}</p>
      {open.map((k) => (
        <div key={k} className="space-y-1.5">
          <span aria-hidden className="block text-body">
            {NAME[k]()}
          </span>
          {paths[k].map((path, i) => (
            <PathInput
              key={i}
              label={msg.kind_folder({ kind: NAME[k]() }) + (paths[k].length > 1 ? ` ${i + 1}` : "")}
              value={path}
              onChange={(next) => setPaths((was) => ({ ...was, [k]: was[k].with(i, next) }))}
            />
          ))}
        </div>
      ))}
      <Foot
        disabled={entered.some(([, all]) => all.length === 0)}
        saving={saving}
        onSave={() => void save(() => roots.set(Object.fromEntries(entered)), onSaved)}
        onSkip={onSkip}
      />
    </>
  );
};

// Where the library lives. The desktop app on its own server picks folders natively and knows
// where new ones go; anywhere else they are typed.
export const YourMedia = (props: Props) => {
  const [shell] = useFetched(() =>
    shellServer()
      .map((s) => ({ fresh: s?.local ? s.fresh : undefined }))
      .orElse(() => okAsync({ fresh: undefined })),
  );
  if (!shell) return null;
  return shell.fresh ? <Native {...props} fresh={shell.fresh} /> : <Typed {...props} />;
};
