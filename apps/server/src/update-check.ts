import { findUpdate } from "@urakle/update";
import { installation } from "./installation.ts";

const update = await findUpdate(installation);
if (update !== undefined) console.log(JSON.stringify(update));
