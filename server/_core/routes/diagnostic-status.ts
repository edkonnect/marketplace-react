import type { Express } from "express";
import { SignJWT } from "jose";
import { authenticateRequest } from "../services/authService";

export function registerDiagnosticStatus(app: Express) {
  app.get("/api/diagnostic-status", async (req, res) => {
    const secret = process.env.SSO_SECRET;
    if (!secret) return res.status(503).json({ error: "Not configured" });

    let email = "";
    try {
      const user = await authenticateRequest(req);
      email = user.email || "";
    } catch {
      return res.status(401).json({ error: "Unauthorized" });
    }
    if (!email) return res.status(400).json({ error: "No email" });

    try {
      const token = await new SignJWT({ email, purpose: "diagnostic-status" })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setExpirationTime("1m")
        .sign(new TextEncoder().encode(secret));

      const base = process.env.TEST_PLATFORM_URL || "https://test.edkonnect-academy.com";
      const response = await fetch(`${base}/api/diagnostic-status`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`Test platform returned ${response.status}`);

      return res.json(await response.json());
    } catch (err) {
      console.error("[DiagnosticStatus] Failed:", err);
      return res.status(502).json({ error: "Unavailable" });
    }
  });
}
