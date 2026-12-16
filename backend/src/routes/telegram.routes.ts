import { Router, Response } from "express";
import { authMiddleware, requireAdmin, AuthRequest } from "../middleware/auth";
import {
  detectTelegramChats,
  getPublicTelegramConfig,
  getRawTelegramConfig,
  getTelegramBotInfo,
  saveTelegramConfig,
  sendTelegramTest,
} from "../services/telegram.service";

const router = Router();
router.use(authMiddleware, requireAdmin);

function getOrgId(req: AuthRequest): string {
  const orgId = req.user?.orgId;
  if (!orgId) throw new Error("Usuario sin organizacion");
  return orgId;
}

router.get("/config", async (req: AuthRequest, res: Response) => {
  try {
    const config = await getPublicTelegramConfig(getOrgId(req));
    res.json(config);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put("/config", async (req: AuthRequest, res: Response) => {
  try {
    const updated = await saveTelegramConfig(getOrgId(req), req.body || {});
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/detect-chats", async (req: AuthRequest, res: Response) => {
  try {
    const orgId = getOrgId(req);
    const bodyToken = typeof req.body?.botToken === "string" ? req.body.botToken.trim() : "";
    const cfg = await getRawTelegramConfig(orgId);
    const token = bodyToken || cfg.botToken;
    if (!token) {
      return res.status(400).json({ error: "No hay token de Telegram configurado" });
    }
    const [bot, chats] = await Promise.all([
      getTelegramBotInfo(token),
      detectTelegramChats(token),
    ]);
    res.json({ bot, chats });
  } catch (err: any) {
    res.status(400).json({ error: err.message || "Error detectando chats de Telegram" });
  }
});

router.post("/test", async (req: AuthRequest, res: Response) => {
  try {
    const result = await sendTelegramTest(getOrgId(req), req.body);
    if (!result.ok) {
      return res.status(400).json({ error: result.errors[0] || "No se pudo enviar la prueba", ...result });
    }
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
