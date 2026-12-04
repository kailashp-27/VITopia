import { VtopClient } from "../lib/vtop.js";
import { sealSession, unsealSession } from "../lib/session.js";
import { prepare, readBody, sendError } from "../lib/http.js";
import { rateLimit } from "../lib/rate-limit.js";
import { AppError } from "../lib/errors.js";
import { fetchBiometricHistory, fetchBiometricRange } from "../lib/biometric.js";

export default async function handler(req, res) {
  try {
    if (prepare(req, res, "POST")) return;
    rateLimit(req, "biometric", res);
    const body = await readBody(req);
    const session = unsealSession(body?.token);
    if (!session.authorizedID) {
      throw new AppError(
        "SESSION_EXPIRED",
        "Sync your account first to fetch biometric records from VTOP.",
        401,
      );
    }
    const client = new VtopClient(session);
    const searchMeta =
      body?.searchMeta && typeof body.searchMeta === "object"
        ? body.searchMeta
        : null;
    const biometric = Array.isArray(body?.dates)
      ? await fetchBiometricRange(client, body.dates, searchMeta)
      : await fetchBiometricHistory(client, body?.date, searchMeta);
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        biometric,
        token: sealSession(client.snapshot()),
      }),
    );
  } catch (error) {
    sendError(res, error);
  }
}
