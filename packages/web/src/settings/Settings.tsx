import {
  Captions,
  Clapperboard,
  Download,
  FolderOpen,
  Gem,
  KeyRound,
  Laptop,
  Library,
  Network,
  type LucideIcon,
  Play,
  Radio,
  Search,
  Server,
  SlidersHorizontal,
  TextSearch,
  Tv,
  Users as UsersIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { can } from "@/auth/session";
import { desktop } from "@/player/native";
import { PHONE, Screen, Tabs, TabsContent, TabsList, TabsTrigger, Text, useMedia } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { GeneralTab, SubtitlesTab } from "./Browser";
import { DevicesTab } from "./Devices";
import { DownloadsTab } from "./Downloads";
import { IndexersHelp, IndexersTab } from "./Indexers";
import { LibraryTab } from "./Library";
import { MediaServersTab } from "./MediaServers";
import { MetadataTab } from "./Metadata";
import { NetworkTab } from "./Network";
import { PlaybackTab } from "./Playback";
import { QualityTab } from "./Quality";
import { ServerTab } from "./Server";
import { SignInTab } from "./SignIn";
import { SubtitleSearchTab } from "./SubtitleSearch";
import { SystemTab } from "./System";
import { TrackersHelp, TrackersTab } from "./Trackers";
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
  "metadata",
  "subtitle-search",
  "media-servers",
  "downloads",
  "quality",
  "playback",
  "indexers",
  "trackers",
  "users",
  "sign-in",
  "network",
  "system",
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
      { id: "metadata", label: msg.metadata, Icon: Clapperboard, scope: "settings:read" },
      { id: "subtitle-search", label: msg.subs_search, Icon: TextSearch, scope: "settings:read" },
      { id: "media-servers", label: msg.media_servers, Icon: Library, scope: "settings:read" },
      { id: "downloads", label: msg.downloads, Icon: Download, scope: "settings:read" },
      { id: "quality", label: msg.quality, Icon: Gem, scope: "settings:read" },
      { id: "playback", label: msg.playback, Icon: Play, scope: "settings:read" },
      { id: "indexers", label: msg.indexers, Icon: Search, scope: "settings:read" },
      { id: "trackers", label: msg.trackers, Icon: Radio, scope: "settings:read" },
    ],
  },
  {
    group: msg.server,
    entries: [
      { id: "users", label: msg.users, Icon: UsersIcon, scope: "users:read" },
      { id: "sign-in", label: msg.sign_in_tab, Icon: KeyRound, scope: "settings:read" },
      { id: "network", label: msg.network, Icon: Network, scope: "settings:read" },
      { id: "system", label: msg.system, Icon: Server, scope: "settings:read" },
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
  const narrow = useMedia(PHONE);
  const tab = isSettingsTab(wanted) && canSee(wanted) ? wanted : "general";
  useEffect(() => {
    if (tab !== wanted) navigate(settingsPath(), { replace: true });
  }, [tab, wanted, navigate]);
  // On a phone the tabs are one line, longer than the screen.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (narrow)
      list.current?.querySelector("[data-state=active]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [narrow, tab]);
  const groups = NAV.map((g) => ({ ...g, entries: g.entries.filter((e) => canSee(e.id)) })).filter(
    (g) => g.entries.length,
  );
  const current = NAV.flatMap((g) => g.entries).find((e) => e.id === tab);
  return (
    <Screen back={msg.back()} onClose={onClose} className="pt-8">
      <title>{msg.a11y_page_title({ page: msg.settings() })}</title>
      <h1 className="text-display-sm font-semibold">{msg.settings()}</h1>
      {/* Manual activation: each tab is a URL, and arrowing past one should not push it. */}
      <Tabs
        value={tab}
        onValueChange={(v) => isSettingsTab(v) && navigate(settingsPath(v))}
        orientation={narrow ? "horizontal" : "vertical"}
        activationMode="manual"
        className="mt-6 gap-8 sm:flex-row sm:gap-10"
      >
        <TabsList
          ref={list}
          label={msg.settings()}
          className="-mx-4 flex-row gap-4 overflow-x-auto px-4 sm:mx-0 sm:w-44 sm:shrink-0 sm:flex-col sm:gap-5 sm:px-0"
        >
          {groups.map((g) => (
            <div key={g.entries[0]?.id} className="flex shrink-0 gap-1 sm:flex-col">
              <Text as="div" variant="eyebrow" aria-hidden className="hidden px-3.5 pb-1 sm:block">
                {g.group()}
              </Text>
              {g.entries.map((e) => (
                <TabsTrigger key={e.id} value={e.id}>
                  <e.Icon aria-hidden /> {e.label()}
                </TabsTrigger>
              ))}
            </div>
          ))}
        </TabsList>
        <TabsContent value={tab} className="sm:max-w-2xl">
          <div className="mb-6 flex items-center gap-2">
            <h2 className="text-title font-medium">{current?.label()}</h2>
            {tab === "indexers" && <IndexersHelp />}
            {tab === "trackers" && <TrackersHelp />}
          </div>
          {tab === "general" && <GeneralTab />}
          {tab === "subtitles" && <SubtitlesTab />}
          {tab === "devices" && <DevicesTab />}
          {tab === "server" && <ServerTab />}
          {tab === "library" && <LibraryTab />}
          {tab === "metadata" && <MetadataTab />}
          {tab === "subtitle-search" && <SubtitleSearchTab />}
          {tab === "media-servers" && <MediaServersTab />}
          {tab === "downloads" && <DownloadsTab />}
          {tab === "quality" && <QualityTab />}
          {tab === "playback" && <PlaybackTab />}
          {tab === "indexers" && <IndexersTab titled />}
          {tab === "trackers" && <TrackersTab />}
          {tab === "sign-in" && <SignInTab />}
          {tab === "network" && <NetworkTab />}
          {tab === "system" && <SystemTab />}
          {tab === "users" && <UsersTab />}
        </TabsContent>
      </Tabs>
    </Screen>
  );
};
