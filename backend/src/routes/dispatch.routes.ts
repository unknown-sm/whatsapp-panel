import { Router, Response } from "express";
import { authMiddleware, requireAdmin, AuthRequest } from "../middleware/auth";
import {
  getDailyDispatchPreview,
  getDispatchConfig,
  getDispatchWindowStatus,
  markDispatchClosedToday,
  reopenDispatchToday,
  saveDispatchConfig,
  sendDailyDispatchNow,
} from "../services/dispatch.service";

const router = Router();
router.use(authMiddleware);

function getOrgId(req: AuthRequest): string {
  const orgId = req.user?.orgId;
  if (!orgId) throw new Error("Usuario sin organizacion");
  return orgId;
}

router.get("/status", async (req: AuthRequest, res: Response) => {
  try {
    const config = await getDispatchConfig(getOrgId(req));
    res.json({ config, status: getDispatchWindowStatus(config) });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/close-today", async (req: AuthRequest, res: Response) => {
  try {
    const promoteReconfirmed = req.body?.promoteReconfirmed !== false;
    const notifyCustomers = Boolean(req.body?.notifyCustomers);
    const messageTemplate = typeof req.body?.messageTemplate === "string" ? req.body.messageTemplate : undefined;
    const result = await markDispatchClosedToday(getOrgId(req), {
      promoteReconfirmed,
      notifyCustomers,
      messageTemplate,
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/reopen-today", async (req: AuthRequest, res: Response) => {
  try {
    const result = await reopenDispatchToday(getOrgId(req));
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/preview", async (req: AuthRequest, res: Response) => {
  try {
    const preview = await getDailyDispatchPreview(getOrgId(req));
    res.json(preview);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/send-now", async (req: AuthRequest, res: Response) => {
  try {
    const result = await sendDailyDispatchNow(getOrgId(req), { isScheduled: false });
    if (!result.ok) {
      return res.status(400).json({
        error: result.errors[0] || "No se pudo enviar la planilla a Telegram.",
        ...result,
      });
    }
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/config", requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const cfg = await getDispatchConfig(getOrgId(req));
    res.json(cfg);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put("/config", requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const updated = await saveDispatchConfig(getOrgId(req), req.body || {});
    res.json({ ...updated, status: getDispatchWindowStatus(updated) });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
