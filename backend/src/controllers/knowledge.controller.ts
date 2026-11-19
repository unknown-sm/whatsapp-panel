import { Request, Response } from "express";
import * as knowledgeService from "../services/knowledge.service";
import prisma from "../lib/prisma";

// El router se monta en /api/bots/:botId/knowledge (conocimiento del bot +
// global) y en /api/knowledge (solo global). Sin botId => global.
function botIdOf(req: Request): string | null {
  return req.params.botId || null;
}

async function checkBotAccess(botId: string | null, userOrgId?: string): Promise<boolean> {
  if (!botId || !userOrgId) return true;
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { orgId: true } });
  return !bot || !bot.orgId || bot.orgId === userOrgId;
}

export async function listKnowledge(req: Request, res: Response) {
  try {
    const botId = botIdOf(req);
    const userOrgId = (req as any).user?.orgId;
    if (!(await checkBotAccess(botId, userOrgId))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    const entries = await knowledgeService.getBotKnowledge(botId);
    res.json({ entries });
  } catch {
    res.status(500).json({ error: "Error al obtener conocimiento" });
  }
}

export async function uploadKnowledge(req: Request, res: Response) {
  try {
    const botId = botIdOf(req);
    const userOrgId = (req as any).user?.orgId;
    if (!(await checkBotAccess(botId, userOrgId))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    if (!req.file) return res.status(400).json({ error: "Archivo requerido" });
    const entry = await knowledgeService.addKnowledge(botId, req.file);
    res.status(201).json({ entry });
  } catch {
    res.status(500).json({ error: "Error al subir archivo" });
  }
}

export async function importUrlKnowledge(req: Request, res: Response) {
  try {
    const botId = botIdOf(req);
    const userOrgId = (req as any).user?.orgId;
    if (!(await checkBotAccess(botId, userOrgId))) {
      return res.status(403).json({ error: "No autorizado" });
    }
    const { url } = req.body || {};
    if (!url || typeof url !== "string") return res.status(400).json({ error: "url requerida" });
    const entry = await knowledgeService.addKnowledgeFromUrl(botId, url.trim());
    res.status(201).json({ entry });
  } catch (e: any) {
    res.status(400).json({ error: e.message || "No se pudo importar la pagina" });
  }
}

export async function deleteKnowledge(req: Request, res: Response) {
  try {
    const entry = await prisma.botKnowledge.findUnique({
      where: { id: req.params.id },
      include: { bot: { select: { orgId: true } } },
    });
    if (!entry) return res.status(404).json({ error: "Archivo no encontrado" });
    const userOrgId = (req as any).user?.orgId;
    if (userOrgId && entry.bot?.orgId && entry.bot.orgId !== userOrgId) {
      return res.status(403).json({ error: "No autorizado para eliminar este archivo" });
    }
    await knowledgeService.deleteKnowledge(req.params.id);
    res.json({ message: "Archivo eliminado" });
  } catch {
    res.status(500).json({ error: "Error al eliminar archivo" });
  }
}
