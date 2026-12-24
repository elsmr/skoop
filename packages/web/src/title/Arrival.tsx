import { percent } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";

// Rounded down, so a file a few bytes short never reads as 100%.
export const arrivingPlays = (share: number) => msg.arriving_plays({ percent: percent(Math.floor(share * 100) / 100) });
