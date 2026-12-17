import { Router, Response } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { authMiddleware, requireAdmin, AuthRequest } from "../middleware/auth";
import {
  addEncomiendaProofItem,
  deleteEncomiendaProofItem,
  getEncomiendaProofConfig,
  saveEncomiendaProofSettings,
  updateEncomiendaProofItem,
} from "../services/encomienda-proof.service";

const uploadsDir = path.resolve(process.cwd(), "uploads");
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const proofUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || ".jpg";
      cb(null, `encomienda-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /^image\/(jpeg|jpg|png|webp)$/i.test(file.mimetype);
    cb(null, ok);
  },
});

const router = Router();
router.use(authMiddleware);

function getOrgId(req: AuthRequest): string {
  const orgId = req.user?.orgId;
  if (!orgId) throw new Error("Usuario sin organizacion");
  return orgId;
}

router.get("/", async (req: AuthRequest, res: Response) => {
  try {
    const config = await getEncomiendaProofConfig(getOrgId(req));
    res.json(config);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put("/settings", requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const config = await saveEncomiendaProofSettings(getOrgId(req), req.body || {});
    res.json(config);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/upload", requireAdmin, proofUpload.single("file"), async (req: AuthRequest, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "Archivo de imagen inválido o faltante (JPG, PNG o WEBP)" });
    }
    const imageUrl = `/uploads/${req.file.filename}`;
    const city = typeof req.body?.city === "string" ? req.body.city : undefined;
    const caption = typeof req.body?.caption === "string" ? req.body.caption : undefined;
    const result = await addEncomiendaProofItem(getOrgId(req), { imageUrl, city, caption });
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.put("/:itemId", requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const config = await updateEncomiendaProofItem(getOrgId(req), req.params.itemId, req.body || {});
    res.json(config);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

router.delete("/:itemId", requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const config = await deleteEncomiendaProofItem(getOrgId(req), req.params.itemId);
    res.json(config);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
