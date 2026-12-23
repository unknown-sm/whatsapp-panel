import { Router } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { listBots, getBot, createBot, updateBot, deleteBot, addKeyword, removeKeyword, setDefault, testBot } from "../controllers/bot.controller";
import { listPromos, createPromo, updatePromo, deletePromo, uploadPromoImage, uploadPromoResource, searchStoreProducts } from "../controllers/promo.controller";
import { authMiddleware, requireAdmin } from "../middleware/auth";

const uploadsDir = path.resolve(process.cwd(), "uploads");
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
const promoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || ".jpg";
      cb(null, `promo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /^image\/(jpeg|jpg|png|webp)$/i.test(file.mimetype);
    cb(null, ok);
  },
});

const promoResourceUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().slice(0, 10) || ".bin";
      cb(null, `promo-res-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 16 * 1024 * 1024 }, // 16 MB = limite real de video en Meta Cloud API
  fileFilter: (_req, file, cb) => {
    const ok = /^(image\/(jpeg|jpg|png|webp)|video\/mp4|application\/pdf)$/i.test(file.mimetype);
    if (!ok) {
      return cb(new Error("Formato no soportado. Usá MP4, JPG, PNG, WEBP o PDF."));
    }
    cb(null, true);
  },
});

const router = Router();
router.use(authMiddleware);
router.use(requireAdmin);

router.get("/", listBots);
router.get("/store-products/search", searchStoreProducts);
router.get("/:id", getBot);
router.post("/", createBot);
router.put("/:id", updateBot);
router.delete("/:id", deleteBot);
router.post("/:id/keywords", addKeyword);
router.delete("/:id/keywords/:keywordId", removeKeyword);
router.get("/:id/promos", listPromos);
router.post("/:id/promos", createPromo);
router.post("/:id/promos/upload", promoUpload.single("file"), uploadPromoImage);
router.post("/:id/promos/upload-resource", (req, res, next) => {
  promoResourceUpload.single("file")(req, res, (err: any) => {
    if (err) {
      const msg =
        err?.code === "LIMIT_FILE_SIZE"
          ? "El archivo supera el máximo de 16 MB permitido por WhatsApp."
          : err?.message || "No se pudo subir el recurso.";
      return res.status(400).json({ error: msg });
    }
    next();
  });
}, uploadPromoResource);
router.put("/:id/promos/:promoId", updatePromo);
router.delete("/:id/promos/:promoId", deletePromo);
router.put("/:id/default", setDefault);
router.post("/:id/test", testBot);

export default router;