// Signs release files in place with Skoop's own certificate (README, "Is it really Skoop?"):
//   bun packaging/codesign.ts <.exe | .dll | Mach-O | .app | .dmg>...
// SKOOP_CODESIGN_P12 is the PKCS#12 file with key and certificate, SKOOP_CODESIGN_PASSWORD its
// password. Without them the files stay as they are, so anyone can build.
// These two tools rather than signtool and codesign: they run on any host, as the release
// cross-compiles, and need neither a certificate the system trusts nor a keychain.
import { $ } from "bun";

const { SKOOP_CODESIGN_P12: p12 } = process.env;
if (!p12) {
  console.log("codesign: no SKOOP_CODESIGN_P12, not signed");
  process.exit(0);
}

const RCODESIGN = "apple-codesign-0.29.0";
const ARCHIVES: Record<string, { triple: string; sha256: string }> = {
  "darwin-arm64": {
    triple: "aarch64-apple-darwin",
    sha256: "d1a532150adaf90048260d76359261aa716abafc45c53c5dc18845029184334a",
  },
  "linux-x64": {
    triple: "x86_64-unknown-linux-musl",
    sha256: "dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002",
  },
};

// Homebrew and apt don't have it.
const rcodesign = async (): Promise<string> => {
  const installed = Bun.which("rcodesign");
  if (installed) return installed;
  const archive = ARCHIVES[`${process.platform}-${process.arch}`];
  if (!archive) {
    console.error("codesign: rcodesign is not on PATH (cargo install apple-codesign)");
    process.exit(1);
  }
  const cache = `${import.meta.dir}/../node_modules/.cache/${RCODESIGN}`;
  const name = `${RCODESIGN}-${archive.triple}`;
  const tool = `${cache}/${name}/rcodesign`;
  if (await Bun.file(tool).exists()) return tool;
  const res = await fetch(
    `https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/${name}.tar.gz`,
  );
  const body = await res.arrayBuffer();
  const got = new Bun.CryptoHasher("sha256").update(body).digest("hex");
  if (got !== archive.sha256) {
    console.error(`codesign: ${name}: HTTP ${res.status}, sha256 ${got}, expected ${archive.sha256}`);
    process.exit(1);
  }
  await $`mkdir -p ${cache} && tar xz -C ${cache} < ${new Response(body)}`;
  return tool;
};

// The password goes in through stdin, as arguments show in `ps`, and through sh, as Bun's
// own stdin is a socket, which osslsigncode can't read it from.
const signed = (...command: string[]) => $`sh -c ${'printf %s "$SKOOP_CODESIGN_PASSWORD" | "$@"'} sh ${command}`;
const TIMESTAMPS = ["-ts", "http://timestamp.digicert.com", "-ts", "http://timestamp.sectigo.com"];

// Not by name: NSIS hands over the uninstaller as makensis<random>, and ignores a failure.
const isWindows = async (path: string) => !path.endsWith(".app") && (await Bun.file(path).slice(0, 2).text()) === "MZ";

for (const path of process.argv.slice(2)) {
  if (await isWindows(path)) {
    const out = `${path}.signed`;
    await signed(
      "osslsigncode",
      "sign",
      "-pkcs12",
      p12,
      "-readpass",
      "/dev/stdin",
      "-n",
      "Skoop",
      ...TIMESTAMPS,
      "-in",
      path,
      "-out",
      out,
    );
    await $`mv ${out} ${path}`;
  } else {
    await signed(await rcodesign(), "sign", "--p12-file", p12, "--p12-password-file", "/dev/stdin", path);
  }
}
