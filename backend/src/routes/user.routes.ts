import { Router, Response } from "express";
import { z } from "zod";
import { authMiddleware, requireAdmin, AuthRequest } from "../middleware/auth";
import { requireOrgId } from "../lib/tenant";
import {
  createOrgUser,
  deleteOrgUser,
  listOrgUsers,
  updateOrgUser,
} from "../services/user.service";

const router = Router();
router.use(authMiddleware, requireAdmin);

function formatUserError(err: any): { status: number; message: string } {
  if (err instanceof z.ZodError) {
    return { status: 400, message: err.errors[0]?.message || "Datos inválidos" };
  }
  const message = err?.message || "Error procesando usuario";
  if (message === "Usuario no encontrado") return { status: 404, message };
  return { status: 400, message };
}

router.get("/", async (req: AuthRequest, res: Response) => {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const users = await listOrgUsers(orgId);
    res.json({ users });
  } catch (err: any) {
    const { status, message } = formatUserError(err);
    res.status(status).json({ error: message });
  }
});

router.post("/", async (req: AuthRequest, res: Response) => {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const user = await createOrgUser(orgId, req.body || {});
    res.status(201).json({ user });
  } catch (err: any) {
    const { status, message } = formatUserError(err);
    res.status(status).json({ error: message });
  }
});

router.put("/:id", async (req: AuthRequest, res: Response) => {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const actorId = req.user?.id || "";
    const user = await updateOrgUser(orgId, actorId, req.params.id, req.body || {});
    res.json({ user });
  } catch (err: any) {
    const { status, message } = formatUserError(err);
    res.status(status).json({ error: message });
  }
});

router.delete("/:id", async (req: AuthRequest, res: Response) => {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const actorId = req.user?.id || "";
    await deleteOrgUser(orgId, actorId, req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    const { status, message } = formatUserError(err);
    res.status(status).json({ error: message });
  }
});

export default router;
