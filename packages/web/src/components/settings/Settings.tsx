import {
  ArrowLeft,
  Captions,
  Download,
  FolderOpen,
  type LucideIcon,
  Radio,
  Search,
  Server,
  SlidersHorizontal,
  Tv,
  Users as UsersIcon,
} from "lucide-react";
import { useEffect } from "react";
import { Link } from "wouter";
import type { UserPrefs } from "@/api";
import { can } from "@/auth";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { m as msg } from "@/paraglide/messages";
import type { Prefs } from "@/prefs";
import { GeneralTab, SubtitlesTab } from "./Browser";
import { DevicesTab } from "./Devices";
import { DownloadsTab } from "./Downloads";
import { IndexersTab } from "./Indexers";
import { LibraryTab } from "./Library";
import { SystemTab } from "./System";
import { TrackersTab } from "./Trackers";
import { UsersTab } from "./Users";

// /settings/<tab>. The first two are the viewer's (this screen and their
// account); the rest change the daemon and show only to a session that may
// (the owner).
export const SETTINGS_TABS = [
  "general",
  "subtitles",
  "devices",
  "library",
  "downloads",
  "indexers",
  "trackers",
  "system",
  "users",
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const isSettingsTab = (s: string | undefined): s is SettingsTab => SETTINGS_TABS.some((t) => t === s);
export const settingsPath = (tab: SettingsTab = "general") => (tab === "general" ? "/settings" : `/settings/${tab}`);

type Entry = { id: SettingsTab; label: () => string; Icon: LucideIcon; scope?: string };
const NAV: { group: () => string; entries: Entry[] }[] = [
  {
    group: msg.settings_group_viewing,
    entries: [
      { id: "general", label: msg.general, Icon: SlidersHorizontal },
      { id: "subtitles", label: msg.subtitles, Icon: Captions },
      { id: "devices", label: msg.devices, Icon: Tv },
    ],
  },
  {
    group: () => "Skoop",
    entries: [
      { id: "library", label: msg.library, Icon: FolderOpen, scope: "settings:read" },
      { id: "downloads", label: msg.downloads, Icon: Download, scope: "settings:read" },
      { id: "indexers", label: msg.indexers, Icon: Search, scope: "settings:read" },
      { id: "trackers", label: msg.trackers, Icon: Radio, scope: "settings:read" },
      { id: "system", label: msg.system, Icon: Server, scope: "settings:read" },
      { id: "users", label: msg.users, Icon: UsersIcon, scope: "users:read" },
    ],
  },
];
export const canSee = (tab: SettingsTab) => {
  const e = NAV.flatMap((g) => g.entries).find((x) => x.id === tab);
  return e !== undefined && (e.scope === undefined || can(e.scope));
};

type Props = {
  tab: SettingsTab;
  onClose: () => void;
  prefs: Prefs;
  onChange: (patch: Partial<Prefs>) => void;
  players: string[];
  me: UserPrefs | undefined;
  onMe: (patch: Partial<UserPrefs>) => void;
  sdhDefault: boolean;
};

export const Settings = ({ tab, onClose, prefs, onChange, players, me, onMe, sdhDefault }: Props) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const groups = NAV.map((g) => ({ ...g, entries: g.entries.filter((e) => canSee(e.id)) })).filter(
    (g) => g.entries.length,
  );
  const current = NAV.flatMap((g) => g.entries).find((e) => e.id === tab);
  return (
    <>
      <div className="sticky top-0 z-30 border-b bg-background/55 glass">
        <div className="mx-auto flex h-12 max-w-5xl items-center px-4 sm:px-6">
          <Button size="sm" variant="ghost" className="-ml-2 gap-1.5 text-muted-foreground" onClick={onClose}>
            <ArrowLeft aria-hidden className="size-4" /> {msg.library()}
          </Button>
        </div>
      </div>
      <main id="main" className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:px-6" tabIndex={-1}>
        <h1 className="text-2xl font-semibold tracking-tight">{msg.settings()}</h1>
        <div className="mt-6 flex flex-col gap-8 sm:flex-row sm:gap-10">
          <nav aria-label={msg.settings()} className="sm:w-44 sm:shrink-0">
            <div className="-mx-4 flex gap-4 overflow-x-auto px-4 sm:mx-0 sm:flex-col sm:gap-5 sm:px-0">
              {groups.map((g) => (
                <div key={g.entries[0]?.id} className="flex shrink-0 gap-1 sm:flex-col">
                  <div className="hidden px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:block">
                    {g.group()}
                  </div>
                  {g.entries.map((e) => (
                    <Link
                      key={e.id}
                      href={settingsPath(e.id)}
                      aria-current={e.id === tab ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground",
                        e.id === tab && "bg-muted text-foreground",
                      )}
                    >
                      <e.Icon aria-hidden className="size-4" /> {e.label()}
                    </Link>
                  ))}
                </div>
              ))}
            </div>
          </nav>
          <section className="min-w-0 flex-1 sm:max-w-2xl" aria-labelledby="settings-tab">
            <h2 id="settings-tab" className="mb-6 text-lg font-medium">
              {current?.label()}
            </h2>
            {tab === "general" && (
              <GeneralTab prefs={prefs} onChange={onChange} players={players} me={me} onMe={onMe} />
            )}
            {tab === "subtitles" && (
              <SubtitlesTab prefs={prefs} onChange={onChange} me={me} onMe={onMe} sdhDefault={sdhDefault} />
            )}
            {tab === "devices" && <DevicesTab />}
            {tab === "library" && <LibraryTab />}
            {tab === "downloads" && <DownloadsTab />}
            {tab === "indexers" && <IndexersTab />}
            {tab === "trackers" && <TrackersTab />}
            {tab === "system" && <SystemTab />}
            {tab === "users" && <UsersTab />}
          </section>
        </div>
      </main>
    </>
  );
};
