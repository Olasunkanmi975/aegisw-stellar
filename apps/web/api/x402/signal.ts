import type { IncomingMessage, ServerResponse } from "node:http";
import { handleX402SignalRequest } from "../../server/x402Handler.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  await handleX402SignalRequest(req, res);
}
