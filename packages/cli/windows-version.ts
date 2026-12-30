// Writes Skoop's name, version and icon over Bun's in a compiled skoop.exe:
// Windows Firewall, Task Manager and Explorer show what the file says of itself.
//   bun windows-version.ts <skoop.exe>
// Bun's own --windows-* flags work only when it compiles on Windows. The new
// resources go in the old ones' place, so nothing else in the file moves.
import pkg from "./package.json";

const RT = { ICON: 3, GROUP_ICON: 14, VERSION: 16 };

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const aligned = (n: number) => (n + 3) & ~3;

// A node of a version resource: https://learn.microsoft.com/windows/win32/menurc/vs-versioninfo
type Node = { key: string; text: boolean; value: Uint8Array; children: Node[] };

const read = (b: Uint8Array): Node => {
  const [valueLength, type] = [view(b).getUint16(2, true), view(b).getUint16(4, true)];
  const chars = Array.from({ length: (b.length - 6) >> 1 }, (_, i) => view(b).getUint16(6 + i * 2, true));
  const key = String.fromCharCode(...chars.slice(0, chars.indexOf(0)));
  const at = aligned(6 + (key.length + 1) * 2);
  const end = at + valueLength * (type === 1 ? 2 : 1);
  return { key, text: type === 1, value: b.slice(at, end), children: readAll(b.subarray(aligned(end))) };
};
const readAll = (b: Uint8Array): Node[] => {
  const length = b.length < 6 ? 0 : view(b).getUint16(0, true);
  return length < 6 ? [] : [read(b.subarray(0, length)), ...readAll(b.subarray(aligned(length)))];
};

const utf16 = (s: string) => new Uint8Array(Buffer.from(`${s}\0`, "utf16le"));
const padded = (b: Uint8Array) => Buffer.concat([b, new Uint8Array(aligned(b.length) - b.length)]);
const write = (n: Node): Uint8Array => {
  const head = padded(Buffer.concat([new Uint8Array(6), utf16(n.key)]));
  const body = Buffer.concat([padded(n.value), ...n.children.map((c) => padded(write(c)))]);
  // A node's own length leaves out the padding after it.
  const out = Buffer.concat([head, n.children.length ? body : n.value]);
  out.writeUInt16LE(out.length, 0);
  out.writeUInt16LE(n.text ? n.value.length / 2 : n.value.length, 2);
  out.writeUInt16LE(n.text ? 1 : 0, 4);
  return out;
};

const stringNodes = (n: Node): Node[] =>
  n.key === "StringFileInfo" ? n.children.flatMap((table) => table.children) : n.children.flatMap(stringNodes);
export const strings = (resource: Uint8Array): Record<string, string> =>
  Object.fromEntries(
    stringNodes(read(resource)).map((s) => [s.key, Buffer.from(s.value).toString("utf16le").replace(/\0+$/, "")]),
  );

export const rebranded = (resource: Uint8Array, version: string): Uint8Array => {
  const ours: Record<string, string> = {
    FileDescription: "Skoop",
    ProductName: "Skoop",
    CompanyName: "Skoop",
    InternalName: "skoop",
    OriginalFilename: "skoop.exe",
    LegalCopyright: "MIT License",
    FileVersion: version,
    ProductVersion: version,
  };
  const [major = 0, minor = 0, patch = 0] = version.split(/[.-]/).map(Number);
  const fixed = (value: Uint8Array) => {
    const out = value.slice();
    // dwFileVersion and dwProductVersion of VS_FIXEDFILEINFO, high half first.
    [8, 16].forEach((at) => {
      view(out).setUint32(at, major * 0x10000 + minor, true);
      view(out).setUint32(at + 4, patch * 0x10000, true);
    });
    return out;
  };
  const rename = (n: Node): Node => {
    const text = n.text ? ours[n.key] : undefined;
    return {
      ...n,
      value: text === undefined ? (n.key === "VS_VERSION_INFO" ? fixed(n.value) : n.value) : utf16(text),
      children: n.children.map(rename),
    };
  };
  return write(rename(read(resource)));
};

// Where a type's first resource is in the file, and the field with its size.
const locate = (exe: Uint8Array, type: number) => {
  const v = view(exe);
  const pe = v.getUint32(0x3c, true);
  const optional = pe + 24;
  const sections = Array.from({ length: v.getUint16(pe + 6, true) }, (_, i) => {
    const at = optional + v.getUint16(pe + 20, true) + i * 40;
    return { rva: v.getUint32(at + 12, true), size: v.getUint32(at + 16, true), raw: v.getUint32(at + 20, true) };
  });
  const offset = (rva: number) => {
    const s = sections.find((x) => rva >= x.rva && rva < x.rva + x.size);
    return s && rva - s.rva + s.raw;
  };
  // The third data directory of a 64-bit image.
  const root = offset(v.getUint32(optional + 112 + 16, true));
  if (root === undefined) return undefined;
  const entries = (dir: number) =>
    Array.from({ length: v.getUint16(dir + 12, true) + v.getUint16(dir + 14, true) }, (_, i) => ({
      id: v.getUint32(dir + 16 + i * 8, true),
      at: root + (v.getUint32(dir + 20 + i * 8, true) & 0x7fffffff),
    }));
  const name = entries(root).find((e) => e.id === type);
  const language = name && entries(name.at)[0];
  const data = language && entries(language.at)[0];
  const at = data && offset(v.getUint32(data.at, true));
  return data && at !== undefined ? { at, size: v.getUint32(data.at + 4, true), sizeAt: data.at + 4 } : undefined;
};

// Undefined when the file does not carry the resources Bun is known to give it.
export const patched = (exe: Uint8Array, version: string, icon: Uint8Array): Uint8Array | undefined => {
  const [info, image, group] = [locate(exe, RT.VERSION), locate(exe, RT.ICON), locate(exe, RT.GROUP_ICON)];
  if (!info || !image || !group) return undefined;
  const old = exe.subarray(info.at, info.at + info.size);
  if (strings(old).FileDescription !== "Bun") return undefined;
  const next = rebranded(old, version);
  if (Object.values(strings(next)).some((s) => /\b(bun|oven)\b/i.test(s))) return undefined;
  // One image, 256 pixels wide (written as 0).
  const single = view(exe).getUint16(group.at + 4, true) === 1 && exe[group.at + 6] === 0;
  if (next.length > info.size || icon.length > image.size || !single) return undefined;
  const out = exe.slice();
  [
    { ...info, data: next },
    { ...image, data: icon },
  ].forEach(({ at, size, sizeAt, data }) => {
    out.fill(0, at, at + size);
    out.set(data, at);
    view(out).setUint32(sizeAt, data.length, true);
  });
  view(out).setUint32(group.at + 6 + 8, icon.length, true);
  return out;
};

// The 256 pixel image of an .ico, its last.
const largest = (ico: Uint8Array) => {
  const entry = 6 + (view(ico).getUint16(4, true) - 1) * 16;
  const at = view(ico).getUint32(entry + 12, true);
  return ico.slice(at, at + view(ico).getUint32(entry + 8, true));
};

if (import.meta.main) {
  const path = process.argv[2] ?? "";
  const ico = await Bun.file(`${import.meta.dir}/../desktop/icons/icon.ico`).bytes();
  const exe = patched(await Bun.file(path).bytes(), pkg.version, largest(ico));
  const info = exe && locate(exe, RT.VERSION);
  if (!exe || !info) {
    console.error(`windows-version: ${path} does not carry the version info and icon Bun gives a compiled exe`);
    process.exit(1);
  }
  await Bun.write(path, exe);
  console.log(path, strings(exe.subarray(info.at, info.at + info.size)));
}
