import type { Technique } from "../engine/types";
import { headerTechniques } from "./header";
import { restartTechniques } from "./restart";
import { scanTechniques } from "./scan";
import { tableTechniques } from "./tables";

export const TECHNIQUE_LIST: Technique[] = [
  ...scanTechniques, ...restartTechniques, ...tableTechniques, ...headerTechniques,
];
export const TECHNIQUES = new Map(TECHNIQUE_LIST.map((t) => [t.id, t]));
