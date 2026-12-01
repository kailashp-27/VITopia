import { VtopClient } from "../lib/vtop.js";
import { sealSession } from "../lib/session.js";
import { prepare, sendError } from "../lib/http.js";
import { rateLimit } from "../lib/rate-limit.js";
export default async function handler(req, res) {
  try {
    if (prepare(req, res, "GET")) return;
    rateLimit(req, "captcha", res);
    // Validate configuration before creating an upstream session.
    sealSession({});
    let client, image;
    for (let attempt = 0; attempt < 3; attempt++) {
      client = new VtopClient();
      try {
        image = await client.captcha();
        break;
      } catch (err) {
        if (err?.code !== "GOOGLE_VERIFICATION_REQUIRED" || attempt === 2)
          throw err;
      }
    }
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        image,
        token: sealSession(client.snapshot()),
        expiresAt: Date.now() + 300000,
      }),
    );
  } catch (error) {
    sendError(res, error);
  }
}
