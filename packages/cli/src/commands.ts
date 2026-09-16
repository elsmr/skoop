import { claim } from "./claim";
import { daemon } from "./daemon";
import { doctor } from "./doctor";
import { enrich } from "./enrich";
import { extension } from "./extension";
import { follow } from "./follow";
import { get } from "./get";
import { init } from "./init";
import { hook, process_, rm } from "./jobs";
import type { Command } from "./main";
import { organize } from "./organize";
import { profile } from "./profile";
import { service } from "./service";
import { status } from "./status";

export const commands: Command[] = [
  init,
  claim,
  get,
  follow,
  status,
  profile,
  process_,
  daemon,
  service,
  extension,
  rm,
  organize,
  enrich,
  hook,
  doctor,
];
