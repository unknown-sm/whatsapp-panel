import { Router } from "express";
import { listConfigs, createConfig, updateConfig, deleteConfig, setDefault, testGenerate, suggestResponses, getHandoffSettings, updateHandoffSettings, getDeliveryZones, updateDeliveryZones, getOrderAutoWin, updateOrderAutoWin } from "../controllers/ai.controller";
import { authMiddleware, requireAdmin } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);

// AI config management and test generation are admin only. The list stays
// available to authenticated users (BotEditor picker) but returns masked keys.
router.get("/", listConfigs);
router.get("/handoff-settings", getHandoffSettings);
router.put("/handoff-settings", requireAdmin, updateHandoffSettings);
router.get("/delivery-zones", getDeliveryZones);
router.put("/delivery-zones", requireAdmin, updateDeliveryZones);
router.get("/order-auto-win", getOrderAutoWin);
router.put("/order-auto-win", requireAdmin, updateOrderAutoWin);
router.post("/", requireAdmin, createConfig);
router.put("/:id", requireAdmin, updateConfig);
router.delete("/:id", requireAdmin, deleteConfig);
router.put("/:id/default", requireAdmin, setDefault);
router.post("/test-generate", requireAdmin, testGenerate);
router.post("/suggest-responses", suggestResponses);

export default router;
