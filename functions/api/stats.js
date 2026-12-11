// /api/stats: the anonymous usage report of a visit (see functions/_lib/stats.js).
import { handleStats } from "../_lib/stats.js";

export const onRequestPost = (context) => handleStats(context);
