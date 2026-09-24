import type { BunRequest } from "bun";
import { IMAGE_BACKDROPS, IMAGE_CACHE, IMAGE_POSTERS, IMAGE_THUMBS, type Images, type ImageStore } from "@skoop/core";
import { failure, served } from "./http";
import type { Ctx } from "./api";

// An image URL names a file written once, so it is immutable too; private,
// since it is served to a signed-in user. A trickplay sheet is regenerated
// when the file behind its key is replaced, so it revalidates daily (a 304).
export const IMAGE_HEADERS = "private, max-age=31536000, immutable, no-transform";
// The image types a client names in Accept, which pick the stored variant it
// gets (images.ts). `image/*` is a promise about nothing in particular.
export const acceptedImages = (req: Request): Set<string> =>
  new Set(
    (req.headers.get("accept") ?? "")
      .split(",")
      .map((part) => part.split(";")[0]?.trim() ?? "")
      .filter((type) => type.startsWith("image/") && !type.endsWith("/*")),
  );
// Images live outside /api: they are files, named by what they are.
export const IMAGES = "/images";
// A stored image's name, as images.ts writes them; anything else in an image field is a provider URL.
export const STORED_NAME = /^tt\d+-[0-9a-f]{8}$/;
// Rewrites every image reference a payload carries to a path on this origin,
// so the browser only ever talks to here. A stored `poster`, `backdrop` or
// `thumb` names a file; a backdrop's small cut stands in as `thumb` for a
// title without one. A provider URL there, or in `still`, goes through the lazy cache, which drops what is not one of the
// providers'. Runs on SSE payloads too.
export const localizer = (pictures: Images) => {
  const cached = (url: unknown) => {
    const key = typeof url === "string" ? pictures.cache(url) : undefined;
    return key ? `${IMAGES}/${IMAGE_CACHE}/${key}` : undefined;
  };
  const stored = (store: ImageStore, name: unknown) =>
    typeof name === "string" && STORED_NAME.test(name) ? `${IMAGES}/${store}/${name}` : undefined;
  const localize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(localize);
    if (value === null || typeof value !== "object") return value;
    // Only plain objects are walked; Temporal values and the like serialise
    // themselves and have no own enumerable keys to rebuild from.
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    return Object.fromEntries(
      Object.entries(value).flatMap(([k, x]): [string, unknown][] => {
        if (k === "poster" || k === "thumb")
          return [[k, stored(k === "poster" ? IMAGE_POSTERS : IMAGE_THUMBS, x) ?? cached(x)]];
        if (k === "backdrop") {
          const thumb = "thumb" in value && value.thumb !== undefined ? undefined : stored(IMAGE_THUMBS, x);
          const pair: [string, unknown][] = thumb ? [["thumb", thumb]] : [];
          return [[k, stored(IMAGE_BACKDROPS, x) ?? cached(x)], ...pair];
        }
        if (k === "still") return [[k, cached(x)]];
        return [[k, localize(x)]];
      }),
    );
  };
  return localize;
};

export const imageRoutes = ({ guard }: Ctx, pictures: Images) => ({
  // Images take the media scope and a query token too: a Cast receiver
  // shows the poster from a URL it cannot add a header to.
  ...Object.fromEntries(
    ([IMAGE_POSTERS, IMAGE_BACKDROPS, IMAGE_THUMBS] as const).map((store) => [
      `${IMAGES}/${store}/:name`,
      {
        GET: guard(
          "media:read",
          (req: BunRequest<`${typeof IMAGES}/${typeof store}/:name`>) =>
            pictures
              .path(store, req.params.name, acceptedImages(req))
              .andThen((path) => served(req, path, IMAGE_HEADERS, "image", "Accept"))
              .match((r) => r, failure),
          { query: true },
        ),
      },
    ]),
  ),
  [`${IMAGES}/${IMAGE_CACHE}/:key`]: {
    GET: guard(
      "media:read",
      (req: BunRequest<`${typeof IMAGES}/${typeof IMAGE_CACHE}/:key`>) =>
        pictures
          .cachedPath(req.params.key, acceptedImages(req))
          .andThen((path) => served(req, path, IMAGE_HEADERS, "image", "Accept"))
          .match((r) => r, failure),
      { query: true },
    ),
  },
});
