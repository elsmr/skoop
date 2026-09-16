import { expect, test } from "bun:test";
import { parseSize, rssItems } from "./rss";

const FEED = `<rss><channel>
<item>
  <title><![CDATA[Harbor.Lights.2017.1080p.WEB &amp; more]]></title>
  <link>magnet:?xt=urn:btih:abc</link>
  <enclosure url="http://x/dl.torrent" length="1234" type="application/x-bittorrent"/>
  <torznab:attr name="seeders" value="12"/>
  <x:infoHash>ABC</x:infoHash>
</item>
</channel></rss>`;

test("rss items: tags, attributes, torznab attrs", () => {
  const [item] = rssItems(FEED);
  expect(item?.title).toBe("Harbor.Lights.2017.1080p.WEB & more");
  expect(item?.link).toBe("magnet:?xt=urn:btih:abc");
  expect(item?.enclosure).toBe("http://x/dl.torrent");
  expect(item?.size).toBe("1234");
  expect(item?.attr("seeders")).toBe("12");
  expect(item?.get("x:infoHash")).toBe("ABC");
});

test("parseSize", () => {
  expect(parseSize("1234")).toBe(1234);
  expect(parseSize("1.5 GiB")).toBe(Math.round(1.5 * 1024 ** 3));
  expect(parseSize("700 MB")).toBe(700e6);
  expect(parseSize("x")).toBeUndefined();
});
