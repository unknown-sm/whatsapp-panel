import { Router } from "express";
import { authenticate, requireAdmin } from "../middleware/auth";
import * as metaOAuthController from "../controllers/meta-oauth.controller";
import * as whatsappController from "../controllers/whatsapp.controller";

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
router.get("/meta-capi/config", requireAdmin, metaOAuthController.getMetaCapiConfig);
router.post("/meta-capi/connect", requireAdmin, metaOAuthController.connectMetaCapi);
router.put("/meta-capi/config", requireAdmin, metaOAuthController.updateMetaCapiConfig);
router.post("/meta-capi/test", requireAdmin, metaOAuthController.testMetaCapi);

// Switch entre perfiles guardados (Produccion / Pruebas)
router.get("/profiles", requireAdmin, metaOAuthController.listWhatsappProfiles);
router.post("/profiles/discover", requireAdmin, metaOAuthController.discoverWhatsappNumbers);
router.post("/profiles/connect-discovered", requireAdmin, metaOAuthController.connectDiscoveredWhatsappNumber);
router.post("/profiles/save-current", requireAdmin, metaOAuthController.saveCurrentWhatsappProfile);
router.post("/profiles/:profileId/activate", requireAdmin, metaOAuthController.activateWhatsappProfile);
router.delete("/profiles/:profileId", requireAdmin, metaOAuthController.deleteWhatsappProfile);

// Recuperacion manual de chats sin respuesta del bot
router.get("/unanswered", requireAdmin, whatsappController.getUnansweredChats);
router.post("/recover-unanswered", requireAdmin, whatsappController.recoverUnansweredChats);

export default router;