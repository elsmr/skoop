import { compile } from "@inlang/paraglide-js";

// messages/*.json → src/paraglide (gitignored). dev.ts, build.ts and the
// typecheck all run this first; the generated modules are what src imports.
export const compileMessages = () =>
  compile({
    project: "./project.inlang",
    outdir: "./src/paraglide",
    // A stored choice beats the browser's, which beats English. Nothing writes
    // localStorage yet — a picker only makes sense once there is a second locale.
    strategy: ["localStorage", "preferredLanguage", "baseLocale"],
    outputStructure: "locale-modules",
    emitTsDeclarations: true,
    emitReadme: false,
    emitPrettierIgnore: false,
  });

if (import.meta.main) await compileMessages();
