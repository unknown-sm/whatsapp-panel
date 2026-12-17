import { Router, Response } from "express";
import { authMiddleware, requireAdmin, AuthRequest } from "../middleware/auth";
import {
  confirmAgentTelegramLink,
  createAgentTelegramLink,
  detectTelegramChatsWithHistory,
  getAgentTelegramStatus,
  getPublicTelegramConfig,
  getRawTelegramConfig,
  getTelegramBotInfo,
  saveTelegramConfig,
  sendTelegramTest,
} from "../services/telegram.service";

const router = Router();
router.use(authMiddleware);

function getOrgId(req: AuthRequest): string {
  const orgId = req.user?.orgId;
  if (!orgId) throw new Error("Usuario sin organizacion");
  return orgId;
}

/* ── Auto-vinculacion por vendedora (ADMIN o AGENT) ─────── */

router.get("/agent-status", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Usuario requerido" });
    const status = await getAgentTelegramStatus(getOrgId(req), userId);
    res.json(status);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/agent-link", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Usuario requerido" });
    const result = await createAgentTelegramLink(getOrgId(req), userId, req.user?.email || "Vendedora");
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/agent-confirm", async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Usuario requerido" });
    const code = typeof req.body?.code === "string" ? req.body.code : "";
    const result = await confirmAgentTelegramLink(getOrgId(req), userId, code);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.use(requireAdmin);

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
    const channel = req.body?.channel === "orders" ? "orders" : "alerts";
    const bodyToken = typeof req.body?.botToken === "string" ? req.body.botToken.trim() : "";
    const cfg = await getRawTelegramConfig(orgId);
    const token = bodyToken || (channel === "orders" ? cfg.ordersBotToken : cfg.botToken);
    if (!token) {
      return res.status(400).json({
        error: channel === "orders" ? "No hay token del Bot de Pedidos configurado" : "No hay token de Telegram configurado",
      });
    }
    const [bot, chats] = await Promise.all([
      getTelegramBotInfo(token),
      detectTelegramChatsWithHistory(orgId, bodyToken || undefined, fetch, channel),
    ]);
    res.json({ bot, chats });
  } catch (err: any) {
    res.status(400).json({ error: err.message || "Error detectando chats de Telegram" });
  }
});

router.post("/test", async (req: AuthRequest, res: Response) => {
  try {
    const channel = req.body?.channel === "orders" ? "orders" : "alerts";
    const result = await sendTelegramTest(getOrgId(req), { ...req.body, channel });
    if (!result.ok) {
      return res.status(400).json({ error: result.errors[0] || "No se pudo enviar la prueba", ...result });
    }
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
