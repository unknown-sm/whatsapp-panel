import { Request, Response } from "express";
import * as pipelineService from "../services/pipeline.service";
import { addScoreByCondition } from "../services/leadscore.service";
import { emitN8nEvent } from "../services/n8n.service";
import { isExcludedTestContact, sendLeadEvent } from "../services/meta-conversions.service";
import prisma from "../lib/prisma";

function getOrgId(req: Request): string | undefined {
  return (req as any).user?.orgId;
}

// ─── Pipelines ─────────────────────────────────────

export async function createPipeline(req: Request, res: Response) {
  try {
    const pipeline = await pipelineService.createPipeline(req.body, getOrgId(req));
    res.status(201).json(pipeline);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function getPipelines(req: Request, res: Response) {
  try {
    const pipelines = await pipelineService.getPipelines(getOrgId(req));
    res.json(pipelines);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getPipelineById(req: Request, res: Response) {
  try {
    const pipeline = await pipelineService.getPipelineById(req.params.id, getOrgId(req));
    if (!pipeline) return res.status(404).json({ error: "Pipeline no encontrado" });
    res.json(pipeline);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function updatePipeline(req: Request, res: Response) {
  try {
    const pipeline = await pipelineService.updatePipeline(req.params.id, req.body);
    res.json(pipeline);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function deletePipeline(req: Request, res: Response) {
  try {
    await pipelineService.deletePipeline(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

// ─── Stages ────────────────────────────────────────

export async function createStage(req: Request, res: Response) {
  try {
    const stage = await pipelineService.createStage(req.body);
    res.status(201).json(stage);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function updateStage(req: Request, res: Response) {
  try {
    const stage = await pipelineService.updateStage(req.params.id, req.body);
    res.json(stage);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function deleteStage(req: Request, res: Response) {
  try {
    await pipelineService.deleteStage(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

// ─── Deals ─────────────────────────────────────────

export async function createDeal(req: Request, res: Response) {
  try {
    const data = { currency: "PYG", ...req.body, orgId: getOrgId(req) };
    const deal = await pipelineService.createDeal(data);

    // Lead scoring: DEAL_CREATED
    if (deal.contactId) {
      addScoreByCondition(deal.orgId || "", deal.contactId, "DEAL_CREATED", `Deal creado: ${deal.name}`).catch(() => {});
    }

    // Emitir evento deal.created a n8n
    emitN8nEvent("deal.created", {
      dealId: deal.id,
      dealName: deal.name,
      dealValue: deal.value,
      contactId: deal.contactId,
      agentId: deal.assignedToId,
    }, deal.orgId || undefined);

    // Enviar evento LeadSubmitted a Meta Business Messaging CAPI (solo si hay atribución CTWA y no es contacto de pruebas)
    try {
      if (deal.contactId) {
        const [contact, attribution] = await Promise.all([
          prisma.contact.findUnique({ where: { id: deal.contactId }, select: { phone: true } }),
          prisma.adAttribution.findFirst({
            where: { contactId: deal.contactId },
            orderBy: { createdAt: "desc" },
          }),
        ]);
        if (!isExcludedTestContact(contact) && (attribution?.ctwaClid || attribution?.refParameter)) {
          sendLeadEvent({
            ctwaClid: attribution.ctwaClid || attribution.refParameter,
            wabaId: attribution.wabaId,
            attributedAt: attribution.firstMessageAt || attribution.createdAt,
            dealName: deal.name,
            currency: deal.currency || "PYG",
            orgId: deal.orgId,
            contactPhone: contact?.phone,
          }).catch(() => {});
        }
      }
    } catch {}

    res.status(201).json(deal);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function getDeals(req: Request, res: Response) {
  try {
    const deals = await pipelineService.getDeals(req.query as any, getOrgId(req));
    res.json(deals);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getDealById(req: Request, res: Response) {
  try {
    const deal = await pipelineService.getDealById(req.params.id);
    if (!deal) return res.status(404).json({ error: "Deal no encontrado" });
    res.json(deal);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function updateDeal(req: Request, res: Response) {
  try {
    const prev = await prisma.deal.findUnique({ where: { id: req.params.id }, select: { status: true } });
    const deal = await pipelineService.updateDeal(req.params.id, req.body);
    let meta = null;
    if (deal.status !== prev?.status && (deal.status === "WON" || deal.status === "LOST")) {
      meta = await pipelineService.applyDealOutcomeSideEffects(deal, deal.status);
    }
    res.json({ ...deal, ...(meta ? { meta } : {}) });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function updateDealOrderStage(req: Request, res: Response) {
  try {
    const { orderStage } = req.body || {};
    const valid = ["bot_confirmed", "human_reconfirmed", "in_transit", "delivered", "cancelled", "curious"];
    if (!valid.includes(orderStage)) {
      return res.status(400).json({ error: "Etapa de pedido inválida" });
    }
    const prev = await prisma.deal.findUnique({ where: { id: req.params.id }, select: { status: true } });
    const deal = await pipelineService.updateDealOrderStage(req.params.id, orderStage, getOrgId(req));
    let meta = null;
    if (orderStage !== "curious" && deal.status !== prev?.status && (deal.status === "WON" || deal.status === "LOST")) {
      meta = await pipelineService.applyDealOutcomeSideEffects(deal, deal.status);
    }
    res.json({ ...deal, ...(meta ? { meta } : {}) });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function rescheduleDeal(req: Request, res: Response) {
  try {
    const { date } = req.body || {};
    const deal = await pipelineService.rescheduleDeal(req.params.id, String(date || ""), getOrgId(req));
    res.json(deal);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function notifyDealCustomer(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req);
    const { kind, scheduledDate, customText } = req.body || {};
    if (kind !== "apology" && kind !== "reschedule") {
      return res.status(400).json({ error: "kind debe ser 'apology' o 'reschedule'" });
    }
    const deal = await prisma.deal.findFirst({
      where: { id: req.params.id, ...(orgId ? { orgId } : {}) },
      include: { contact: true },
    });
    if (!deal || !deal.contact?.phone) {
      return res.status(404).json({ error: "Pedido o teléfono del cliente no encontrado" });
    }

    const {
      buildCancelApologyMessage,
      buildRescheduleNoticeMessage,
      scheduleCancelApology,
      sendDealNotificationWhatsApp,
    } = await import("../services/dispatch.service");

    const text =
      typeof customText === "string" && customText.trim()
        ? customText.trim()
        : kind === "apology"
          ? buildCancelApologyMessage({ contactName: deal.contact.name, productName: deal.name })
          : buildRescheduleNoticeMessage({
              contactName: deal.contact.name,
              productName: deal.name,
              dateStr: String(scheduledDate || ""),
            });

    if (kind === "apology") {
      const result = await scheduleCancelApology({
        dealId: deal.id,
        contactId: deal.contact.id,
        phone: deal.contact.phone,
        orgId: deal.orgId,
        text,
      });
      return res.json({
        sent: false,
        scheduled: result.scheduled,
        scheduledAt: result.dueAt || null,
        scheduledLabel: result.scheduledLabel || null,
        skippedReason: result.skippedReason || null,
        text,
      });
    }

    const result = await sendDealNotificationWhatsApp({
      contactId: deal.contact.id,
      phone: deal.contact.phone,
      orgId: deal.orgId,
      text,
    });
    res.json({ sent: result.sent, skippedReason: result.skippedReason || null, text });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error enviando aviso por WhatsApp" });
  }
}

export async function moveDeal(req: Request, res: Response) {
  try {
    const { dealId, stageId } = req.body;
    const deal = await pipelineService.moveDeal(dealId, stageId);
    let meta = null;

    if (deal.status === "WON" || deal.status === "LOST") {
      meta = await pipelineService.applyDealOutcomeSideEffects(deal, deal.status);
    }

    const updated = await prisma.deal.findUnique({
      where: { id: deal.id },
      include: {
        contact: true,
        assignedTo: { select: { id: true, name: true, email: true } },
        stage: true,
      },
    });

    res.json({ ...(updated || deal), meta });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function getLatestDealForContact(req: Request, res: Response) {
  try {
    const deal = await pipelineService.getLatestDealForContact(req.params.contactId, getOrgId(req));
    res.json({ deal });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function resolveContactSaleOutcome(req: Request, res: Response) {
  try {
    const { outcome, value, dealName } = req.body || {};
    if (outcome !== "WON" && outcome !== "LOST") {
      return res.status(400).json({ error: "outcome debe ser WON o LOST" });
    }
    const parsedValue = value !== undefined && value !== null && value !== "" ? Number(value) : undefined;
    const result = await pipelineService.resolveContactSaleOutcome({
      contactId: req.params.contactId,
      outcome,
      value: parsedValue !== undefined && Number.isFinite(parsedValue) ? parsedValue : undefined,
      dealName,
      orgId: getOrgId(req),
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function getUnlinkedGpsContacts(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req) || "";
    const days = req.query.days ? Math.min(14, Math.max(1, Number(req.query.days) || 3)) : 3;
    const contacts = await pipelineService.findUnlinkedGpsContacts(orgId, days);
    res.json({ contacts });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error buscando GPS sin ficha" });
  }
}

export async function recoverUnlinkedGpsDeals(req: Request, res: Response) {
  try {
    const orgId = getOrgId(req) || "";
    const days = req.body?.days ? Math.min(14, Math.max(1, Number(req.body.days) || 3)) : 3;
    const result = await pipelineService.recoverUnlinkedGpsDeals(orgId, days);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error rescatando pedidos con GPS" });
  }
}

export async function deleteDeal(req: Request, res: Response) {
  try {
    await pipelineService.deleteDeal(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

// ─── Stats ─────────────────────────────────────────

export async function getRevenueSummary(req: Request, res: Response) {
  try {
    const summary = await pipelineService.getRevenueSummary(getOrgId(req));
    res.json(summary);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getPipelineStats(req: Request, res: Response) {
  try {
    const stats = await pipelineService.getPipelineStats(req.params.id);
    res.json(stats);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}
