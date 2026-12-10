// /api/spaces/**: the encrypted spaces of share links and shared folders (see functions/_lib/spaces.js).
import { handleSpaces } from "../../_lib/spaces.js";

export const onRequest = (context) => handleSpaces(context);
