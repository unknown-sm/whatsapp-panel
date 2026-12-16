import { Router } from "express";
import { authenticate, requireAdmin } from "../middleware/auth";
import * as labController from "../controllers/lab.controller";

// Lab runs consume AI credits from the global config — admin only
const router = Router();
router.use(authenticate, requireAdmin);

router.get("/personas", labController.getPersonas);
router.get("/runs", labController.getRecentRuns);
router.get("/runs/:id", labController.getRun);
router.post("/runs", labController.createRun);
router.post("/suggestions/apply", labController.applySuggestion);

router.get("/learning/reports", labController.getSalesLearningReports);
router.post("/learning/analyze", labController.analyzeSalesLearning);
router.post("/learning/suggestions/apply", labController.applySalesLearningSuggestion);
router.post("/learning/suggestions/dismiss", labController.dismissSalesLearningSuggestion);
router.post("/learning/send-digest", labController.sendSalesLearningDigest);

export default router;