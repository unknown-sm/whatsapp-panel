import { Request, Response } from "express";
import path from "path";
import * as promoService from "../services/promo.service";

function getOrgId(req: Request): string | null {
  return (req as any).user?.orgId || null;
}

export async function listPromos(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const promos = await promoService.listPromos(req.params.id, orgId);
    res.json({ promos });
  } catch (err: any) {
    res.status(err.message === "Bot no encontrado" ? 404 : 400).json({ error: err.message });
  }
}

export async function createPromo(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const { name, category, keywords, message, imageUrl, extraImages, aiContext, isActive, priority } = req.body || {};
    const kwList = Array.isArray(keywords)
      ? keywords
      : typeof keywords === "string"
        ? keywords.split(",").map((k: string) => k.trim()).filter(Boolean)
        : [];
    if (!name?.trim() || !kwList.length || !message?.trim()) {
      return res.status(400).json({ error: "Nombre, al menos una palabra clave y mensaje son requeridos" });
    }
    const promo = await promoService.createPromo(req.params.id, orgId, {
      name,
      category,
      keywords: kwList,
      message,
      imageUrl,
      extraImages,
      aiContext,
      isActive,
      priority,
    });
    res.status(201).json({ promo });
  } catch (err: any) {
    res.status(err.message === "Bot no encontrado" ? 404 : 400).json({ error: err.message });
  }
}

export async function updatePromo(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const body = { ...(req.body || {}) };
    if (typeof body.keywords === "string") {
      body.keywords = body.keywords.split(",").map((k: string) => k.trim()).filter(Boolean);
    }
    const promo = await promoService.updatePromo(req.params.id, req.params.promoId, orgId, body);
    res.json({ promo });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function deletePromo(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    await promoService.deletePromo(req.params.id, req.params.promoId, orgId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function uploadPromoImage(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    if (!req.file) return res.status(400).json({ error: "Archivo requerido" });
    res.json({ imageUrl: `/uploads/${path.basename(req.file.path)}` });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}
