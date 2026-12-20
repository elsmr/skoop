import { findServers } from "@skoop/api";
import { errAsync } from "@skoop/std/result";
import { type Command, EXIT, flag, print, usage } from "./main";
import { c } from "./style";

export const servers: Command = {
  name: "servers",
  summary: "Skoop servers announcing themselves on this network",
  description: "Browses mDNS for _skoop._tcp. A server is announced only when its daemon.listen is beyond loopback.",
  options: {
    timeout: { type: "string", description: "seconds to listen for answers", default: "2" },
  },
  examples: ["skoop servers", "skoop servers --json --timeout 5"],
  needsConfig: false,
  run: (ctx) => {
    const seconds = Number(flag(ctx, "timeout"));
    if (!(seconds > 0)) return errAsync(usage("--timeout takes a positive number of seconds"));
    return findServers(seconds * 1000).map((found) => {
      print(ctx.json, found, () =>
        found.length
          ? found
              .map((s) =>
                [
                  c.bold(s.name),
                  s.host,
                  `${s.address}:${s.port}`,
                  s.version ?? "",
                  s.api === undefined ? "" : `api ${s.api}`,
                  c.dim(s.id ?? ""),
                  s.url ? c.dim(s.url) : "",
                ]
                  .filter(Boolean)
                  .join("  "),
              )
              .join("\n")
          : "no Skoop server answered on this network",
      );
      return EXIT.ok;
    });
  },
};
