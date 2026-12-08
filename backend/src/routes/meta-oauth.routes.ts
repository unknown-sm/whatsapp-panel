import { Router } from "express";
import { authenticate, requireAdmin } from "../middleware/auth";
import * as metaOAuthController from "../controllers/meta-oauth.controller";

const router = Router();
router.use(authenticate);

router.get("/config", metaOAuthController.getCurrentConfig);
router.get("/signup-config", requireAdmin, metaOAuthController.signupConfig);
router.post("/exchange", requireAdmin, metaOAuthController.exchangeCode);
router.post("/wabas", requireAdmin, metaOAuthController.listWABAs);
router.post("/phone-numbers", requireAdmin, metaOAuthController.listPhoneNumbers);
router.post("/complete-signup", requireAdmin, metaOAuthController.completeSignup);
router.post("/disconnect", requireAdmin, metaOAuthController.disconnect);

// Meta Conversions API (WhatsApp CTWA) auto-config & test
router.get("/meta-capi/config", metaOAuthController.getMetaCapiConfig);
router.post("/meta-capi/connect", requireAdmin, metaOAuthController.connectMetaCapi);
router.put("/meta-capi/config", requireAdmin, metaOAuthController.updateMetaCapiConfig);
router.post("/meta-capi/test", requireAdmin, metaOAuthController.testMetaCapi);

export default router;