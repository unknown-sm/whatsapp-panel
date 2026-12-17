import { Router } from "express";
import { authenticate, requireAdmin } from "../middleware/auth";
import * as templateController from "../controllers/template.controller";

const router = Router();
router.use(authenticate);

router.get("/", templateController.listTemplates);
router.get("/approved", templateController.listApproved);
router.get("/starter-pack", requireAdmin, templateController.getStarterPack);
router.post("/starter-pack", requireAdmin, templateController.installStarterPack);
router.get("/sync", requireAdmin, templateController.syncWithMeta);
router.post("/sync", requireAdmin, templateController.syncWithMeta);
router.get("/:id", templateController.getTemplate);
router.post("/", requireAdmin, templateController.createTemplate);
router.post("/:id/submit", requireAdmin, templateController.submitToMeta);
router.put("/:id", requireAdmin, templateController.updateTemplate);
router.delete("/:id", requireAdmin, templateController.deleteTemplate);
router.post("/:id/send", templateController.sendTemplate);

export default router;