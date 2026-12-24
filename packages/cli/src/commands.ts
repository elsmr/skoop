import { claim } from "./claim";
import { daemon } from "./daemon";
import { doctor } from "./doctor";
import { follow } from "./follow";
import { download } from "./download";
import { init } from "./init";
import { library } from "./library";
import type { Command } from "./main";
import { quality } from "./quality";
import { servers } from "./servers";
import { status } from "./status";

export const commands: Command[] = [download, follow, status, library, quality, init, claim, doctor, daemon, servers];
