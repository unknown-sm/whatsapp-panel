import { Router } from "express";
import {
  listConversations, getConversation, sendMessage, sendTemplate, assignAgent,
  updateStatus, addNote, addTag, removeTag, listContacts, exportContacts,
  sendMedia, upload, importContacts, updateContactName, deleteContact, resetBot,
  listConversationPromoResources, sendConversationPromoResource, postSaleHandoff,
} from "../controllers/conversation.controller";
import { authMiddleware, requireAdmin } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);

// Static routes FIRST (before /:id)
router.get("/", listConversations);
router.get("/contacts", listContacts);
router.get("/contacts/export", requireAdmin, exportContacts);
router.post("/contacts/import", requireAdmin, importContacts);
router.patch("/contacts/:id", updateContactName);
router.delete("/contacts/:id", requireAdmin, deleteContact);

// Dynamic routes AFTER static routes
router.get("/:id", getConversation);
router.post("/:id/messages", sendMessage);
router.post("/:id/template", sendTemplate);
router.post("/:id/media", (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || "Archivo rechazado" });
    next();
  });
}, sendMedia);
router.get("/:id/promo-resources", listConversationPromoResources);
router.post("/:id/promo-resources/send", sendConversationPromoResource);
router.put("/:id/agent", assignAgent);
router.put("/:id/status", updateStatus);
router.post("/:id/post-sale", postSaleHandoff);
router.post("/:id/reset-bot", requireAdmin, resetBot);
router.post("/:contactId/notes", addNote);
router.post("/:contactId/tags", addTag);
router.delete("/:contactId/tags/:tagId", removeTag);

export default router;
