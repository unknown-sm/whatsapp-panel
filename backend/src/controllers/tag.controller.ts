import { Request, Response } from "express";
import { AuthRequest } from "../middleware/auth";
import prisma from "../lib/prisma";
import { requireOrgId } from "../lib/tenant";
import { getOwnedContact } from "../services/conversation.service";
import { isBlacklistTagName } from "../services/blacklist.service";
import { promoteGpsReceivedDealsForContact } from "../services/pipeline.service";

export async function getTags(req: Request, res: Response) {
  try {
    const tags = await prisma.tag.findMany({ orderBy: { name: "asc" } });
    res.json(tags);
  } catch (err: any) { res.status(500).json({ error: err.message }); }
}

export async function createTag(req: Request, res: Response) {
  try {
    const { name, color } = req.body;
    if (!name) return res.status(400).json({ error: "name requerido" });
    const tag = await prisma.tag.create({ data: { name, color: color || "#3B82F6" } });
    res.status(201).json(tag);
  } catch (err: any) { res.status(400).json({ error: err.message }); }
}

export async function updateTag(req: Request, res: Response) {
  try {
    const { name, color } = req.body;
    const tag = await prisma.tag.update({ where: { id: req.params.id }, data: { ...(name ? { name } : {}), ...(color ? { color } : {}) } });
    res.json(tag);
  } catch (err: any) { res.status(400).json({ error: err.message }); }
}

export async function deleteTag(req: Request, res: Response) {
  try {
    await prisma.tag.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err: any) { res.status(400).json({ error: err.message }); }
}

async function enforceExclusiveGpsTag(contactId: string, tagId: string, orgId?: string) {
  const tag = await prisma.tag.findUnique({ where: { id: tagId }, select: { name: true } });
  const normalized = (tag?.name || "").trim().toLowerCase();
  if (normalized === "gps recibido") {
    await prisma.contactTags.deleteMany({
      where: { contactId, tag: { name: { equals: "Falta GPS", mode: "insensitive" } } },
    });
    await promoteGpsReceivedDealsForContact(contactId, orgId).catch(() => {});
  } else if (normalized === "falta gps") {
    await prisma.contactTags.deleteMany({
      where: { contactId, tag: { name: { equals: "GPS recibido", mode: "insensitive" } } },
    });
  }
}

export async function assignTag(req: AuthRequest, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const { contactId, tagId } = req.body;
    if (!contactId || !tagId) return res.status(400).json({ error: "contactId y tagId requeridos" });
    const owned = await getOwnedContact(contactId, orgId);
    if (!owned) return res.status(404).json({ error: "Contacto no encontrado" });
    await enforceExclusiveGpsTag(contactId, tagId, orgId);
    await prisma.contactTags.upsert({
      where: { contactId_tagId: { contactId, tagId } },
      create: { contactId, tagId },
      update: {},
    });
    const assignedTag = await prisma.tag.findUnique({ where: { id: tagId }, select: { name: true } });
    if (isBlacklistTagName(assignedTag?.name)) {
      await prisma.conversation.updateMany({
        where: { contactId, nextFollowUpDueAt: { not: null } },
        data: { nextFollowUpDueAt: null },
      });
    }
    res.json({ ok: true });
  } catch (err: any) { res.status(400).json({ error: err.message }); }
}

export async function removeTag(req: AuthRequest, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const contactId = String(req.body?.contactId || req.query?.contactId || "").trim();
    const tagId = String(req.body?.tagId || req.query?.tagId || "").trim();
    if (!contactId || !tagId) return res.status(400).json({ error: "contactId y tagId requeridos" });
    const owned = await getOwnedContact(contactId, orgId);
    if (!owned) return res.status(404).json({ error: "Contacto no encontrado" });
    await prisma.contactTags.deleteMany({ where: { contactId, tagId } });
    res.json({ ok: true });
  } catch (err: any) { res.status(400).json({ error: err.message }); }
}

export async function getContactTags(req: Request, res: Response) {
  try {
    const tags = await prisma.contactTags.findMany({
      where: { contactId: req.params.contactId },
      include: { tag: true },
    });
    res.json(tags.map(t => t.tag));
  } catch (err: any) { res.status(500).json({ error: err.message }); }
}
