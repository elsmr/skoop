import {
  Captions,
  Download,
  FolderOpen,
  Laptop,
  type LucideIcon,
  Play,
  Radio,
  Search,
  Server,
  SlidersHorizontal,
  Tv,
  Users as UsersIcon,
} from "lucide-react";
import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { can } from "@/auth/session";
import { desktop } from "@/player/native";
import { Eyebrow } from "@/shared/ui/eyebrow";
import { Screen } from "@/shared/ui/screen";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";
import { GeneralTab, SubtitlesTab } from "./Browser";
import { DevicesTab } from "./Devices";
import { DownloadsTab } from "./Downloads";
import { IndexersTab } from "./Indexers";
import { LibraryTab } from "./Library";
import { PlaybackTab } from "./Playback";
import { ServerTab } from "./Server";
import { SystemTab } from "./System";
import { TrackersTab } from "./Trackers";
import { UsersTab } from "./Users";

// /settings/<tab>. The first four are the viewer's (this screen, their
// account, and in the desktop shell which server it uses); the rest change
// the daemon and show only to a session that may (the owner).
export const SETTINGS_TABS = [
  "general",
  "subtitles",
  "devices",
  "server",
  "library",
  "downloads",
  "playback",
  "indexers",
  "trackers",
  "system",
  "users",
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const isSettingsTab = (s: string | undefined): s is SettingsTab => SETTINGS_TABS.some((t) => t === s);
export const settingsPath = (tab: SettingsTab = "general") => (tab === "general" ? "/settings" : `/settings/${tab}`);

type Entry = { id: SettingsTab; label: () => string; Icon: LucideIcon; scope?: string; shell?: boolean };
const NAV: { group: () => string; entries: Entry[] }[] = [
  {
    group: msg.settings_group_viewing,
    entries: [
      { id: "general", label: msg.general, Icon: SlidersHorizontal },
      { id: "subtitles", label: msg.subtitles, Icon: Captions },
      { id: "devices", label: msg.devices, Icon: Tv },
      { id: "server", label: msg.server, Icon: Laptop, shell: true },
    ],
  },
  {
    group: msg.skoop,
    entries: [
      { id: "library", label: msg.library, Icon: FolderOpen, scope: "settings:read" },
      { id: "downloads", label: msg.downloads, Icon: Download, scope: "settings:read" },
      { id: "playback", label: msg.playback, Icon: Play, scope: "settings:read" },
      { id: "indexers", label: msg.indexers, Icon: Search, scope: "settings:read" },
      { id: "trackers", label: msg.trackers, Icon: Radio, scope: "settings:read" },
      { id: "system", label: msg.system, Icon: Server, scope: "settings:read" },
      { id: "users", label: msg.users, Icon: UsersIcon, scope: "users:read" },
    ],
  },
];
export const canSee = (tab: SettingsTab) => {
  const e = NAV.flatMap((g) => g.entries).find((x) => x.id === tab);
  return e !== undefined && (e.scope === undefined || can(e.scope)) && (!e.shell || desktop() !== undefined);
};

type Props = { tab: string; onClose: () => void };

// An unknown or not-permitted tab lands on General.
export const Settings = ({ tab: wanted, onClose }: Props) => {
  const [, navigate] = useLocation();
  const tab = isSettingsTab(wanted) && canSee(wanted) ? wanted : "general";
  useEffect(() => {
    if (tab !== wanted) navigate(settingsPath(), { replace: true });
  }, [tab, wanted, navigate]);
  const groups = NAV.map((g) => ({ ...g, entries: g.entries.filter((e) => canSee(e.id)) })).filter(
    (g) => g.entries.length,
  );
  const current = NAV.flatMap((g) => g.entries).find((e) => e.id === tab);
  return (
    <Screen back={msg.library()} onClose={onClose} className="pt-8">
      <h1 className="text-2xl font-semibold tracking-tight">{msg.settings()}</h1>
      <div className="mt-6 flex flex-col gap-8 sm:flex-row sm:gap-10">
        <nav aria-label={msg.settings()} className="sm:w-44 sm:shrink-0">
          <div className="-mx-4 flex gap-4 overflow-x-auto px-4 sm:mx-0 sm:flex-col sm:gap-5 sm:px-0">
            {groups.map((g) => (
              <div key={g.entries[0]?.id} className="flex shrink-0 gap-1 sm:flex-col">
                <Eyebrow asChild className="hidden px-2 pb-1 sm:block">
                  <div>{g.group()}</div>
                </Eyebrow>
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
          {tab === "general" && <GeneralTab />}
          {tab === "subtitles" && <SubtitlesTab />}
          {tab === "devices" && <DevicesTab />}
          {tab === "server" && <ServerTab />}
          {tab === "library" && <LibraryTab />}
          {tab === "downloads" && <DownloadsTab />}
          {tab === "playback" && <PlaybackTab />}
          {tab === "indexers" && <IndexersTab />}
          {tab === "trackers" && <TrackersTab />}
          {tab === "system" && <SystemTab />}
          {tab === "users" && <UsersTab />}
        </section>
      </div>
    </Screen>
  );
};
