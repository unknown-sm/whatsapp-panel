import { Router } from "express";
import { authenticate, requireAdmin } from "../middleware/auth";
import * as playbookController from "../controllers/playbook.controller";

const router = Router();

// A/B Tests & Stages & Conversions (antes de /:id para evitar colision en Express)
router.post("/tests", authenticate, requireAdmin, playbookController.createABTest);
router.get("/tests", authenticate, playbookController.getABTests);
router.get("/tests/:testId", authenticate, playbookController.getTestResults);
router.post("/tests/:testId/complete", authenticate, requireAdmin, playbookController.completeTest);
router.post("/conversions", authenticate, playbookController.markConversion);
router.put("/stages/:stageId", authenticate, requireAdmin, playbookController.updateStage);
router.delete("/stages/:stageId", authenticate, requireAdmin, playbookController.deleteStage);

// Playbooks
router.post("/", authenticate, requireAdmin, playbookController.createPlaybook);
router.get("/", authenticate, playbookController.getPlaybooks);
router.get("/:id", authenticate, playbookController.getPlaybook);
router.put("/:id", authenticate, requireAdmin, playbookController.updatePlaybook);
router.delete("/:id", authenticate, requireAdmin, playbookController.deletePlaybook);
router.put("/:id/default", authenticate, requireAdmin, playbookController.setDefault);

export default router;
