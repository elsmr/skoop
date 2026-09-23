import { claim } from "./claim";
import { daemon } from "./daemon";
import { doctor } from "./doctor";
import { enrich } from "./enrich";
import { follow } from "./follow";
import { download } from "./download";
import { import_ } from "./import";
import { init } from "./init";
import type { Command } from "./main";
import { organize } from "./organize";
import { quality } from "./quality";
import { status } from "./status";

const library: Command = {
  name: "library",
  summary: "organize, enrich or import media already on disk",
  subcommands: [organize, enrich, import_],
};

export const commands: Command[] = [download, follow, status, library, quality, init, claim, doctor, daemon];
