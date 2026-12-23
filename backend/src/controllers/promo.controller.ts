import { Request, Response } from "express";
import path from "path";
import * as promoService from "../services/promo.service";
import { searchStoreProductsForPromo } from "../services/store-inventory.service";
import { cacheExternalProductImageLocally } from "../services/image-compat.service";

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
    const { name, category, keywords, message, imageUrl, extraImages, resources, aiContext, isActive, priority } = req.body || {};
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
      resources,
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

export async function uploadPromoResource(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    if (!req.file) return res.status(400).json({ error: "Archivo requerido" });
    const mime = String(req.file.mimetype || "").toLowerCase();
    const type: promoService.PromoResourceType = mime.startsWith("video/")
      ? "video"
      : mime === "application/pdf"
        ? "document"
        : "image";
    res.json({
      url: `/uploads/${path.basename(req.file.path)}`,
      type,
      filename: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function searchStoreProducts(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const storeUrl = process.env.STORE_API_URL?.trim();
    if (!storeUrl) {
      return res.json({ configured: false, products: [] });
    }
    const q = typeof req.query.q === "string" ? req.query.q : "";
    try {
      const rawProducts = await searchStoreProductsForPromo(q, storeUrl);
      const products = await Promise.all(
        rawProducts.map(async (p) => {
          if (!p.imageUrl || !/^https?:\/\//i.test(p.imageUrl)) return p;
          const cached = await cacheExternalProductImageLocally(p.imageUrl).catch(() => null);
          return cached ? { ...p, imageUrl: cached } : p;
        }),
      );
      return res.json({ configured: true, products });
    } catch (err: any) {
      console.warn("[PROMOS] Error buscando productos en tienda:", err?.message || err);
      return res.json({ configured: true, products: [], error: "No se pudo consultar el catalogo en este momento" });
    }
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}
