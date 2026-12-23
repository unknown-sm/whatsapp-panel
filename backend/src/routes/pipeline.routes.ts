import { Router } from "express";
import { authenticate, requireAdmin } from "../middleware/auth";
import * as ctrl from "../controllers/pipeline.controller";

const router = Router();

// Pipelines
router.get("/", authenticate, ctrl.getPipelines);
router.post("/", authenticate, requireAdmin, ctrl.createPipeline);
router.get("/revenue/summary", authenticate, ctrl.getRevenueSummary);
router.get("/unlinked-gps", authenticate, ctrl.getUnlinkedGpsContacts);
router.post("/unlinked-gps/recover", authenticate, ctrl.recoverUnlinkedGpsDeals);
router.get("/contacts/:contactId/latest-deal", authenticate, ctrl.getLatestDealForContact);
router.post("/contacts/:contactId/outcome", authenticate, ctrl.resolveContactSaleOutcome);
router.get("/:id", authenticate, ctrl.getPipelineById);
router.patch("/:id", authenticate, requireAdmin, ctrl.updatePipeline);
router.delete("/:id", authenticate, requireAdmin, ctrl.deletePipeline);
router.get("/:id/stats", authenticate, ctrl.getPipelineStats);

// Stages
router.post("/stages", authenticate, requireAdmin, ctrl.createStage);
router.patch("/stages/:id", authenticate, requireAdmin, ctrl.updateStage);
router.delete("/stages/:id", authenticate, requireAdmin, ctrl.deleteStage);

// Deals
router.get("/deals/all", authenticate, ctrl.getDeals);
router.post("/deals", authenticate, ctrl.createDeal);
router.get("/deals/:id", authenticate, ctrl.getDealById);
router.patch("/deals/:id", authenticate, ctrl.updateDeal);
router.patch("/deals/:id/order-stage", authenticate, ctrl.updateDealOrderStage);
router.patch("/deals/:id/reschedule", authenticate, ctrl.rescheduleDeal);
router.post("/deals/:id/notify-customer", authenticate, ctrl.notifyDealCustomer);
router.delete("/deals/:id", authenticate, requireAdmin, ctrl.deleteDeal);
router.post("/deals/move", authenticate, ctrl.moveDeal);

export default router;
