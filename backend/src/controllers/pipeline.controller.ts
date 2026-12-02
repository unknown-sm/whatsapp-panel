import { Request, Response } from "express";
import * as pipelineService from "../services/pipeline.service";
import { addScoreByCondition } from "../services/leadscore.service";
import { emitN8nEvent } from "../services/n8n.service";
import { sendPurchaseEvent, sendLeadEvent } from "../services/meta-conversions.service";
import { markContactConversion } from "../services/playbook.service";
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
    const data = { ...req.body, orgId: getOrgId(req) };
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

    // Enviar evento Lead a Meta Conversions API
    try {
      const contact = await prisma.contact.findUnique({ where: { id: deal.contactId || "" } });
      if (contact) sendLeadEvent({ contactPhone: contact.phone || "", contactName: contact.name || undefined });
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
    const deal = await pipelineService.updateDeal(req.params.id, req.body);
    res.json(deal);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function moveDeal(req: Request, res: Response) {
  try {
    const { dealId, stageId } = req.body;
    const deal = await pipelineService.moveDeal(dealId, stageId);

    // Lead scoring: DEAL_WON
    if (deal.status === "WON" && deal.contactId) {
      addScoreByCondition(deal.orgId || "", deal.contactId, "DEAL_WON", `Deal ganado: ${deal.name}`).catch(() => {});
      markContactConversion(deal.contactId, deal.value).catch(() => {});

      // Emitir evento a n8n: NPS, notificaciones, integraciones externas
      try {
        const contact = await prisma.contact.findUnique({ where: { id: deal.contactId } });
        emitN8nEvent("deal.won", {
          dealId: deal.id,
          dealName: deal.name,
          dealValue: deal.value,
          contactId: deal.contactId,
          contactName: contact?.name,
          contactPhone: contact?.phone,
          agentId: deal.assignedToId,
        }, deal.orgId || undefined);

        // Enviar evento Purchase a Meta Conversions API (pixel tracking)
        try {
          const attribution = await prisma.adAttribution.findFirst({
            where: { contactId: deal.contactId },
            orderBy: { createdAt: "desc" },
          });
          sendPurchaseEvent({
            contactPhone: contact?.phone || "",
            contactName: contact?.name || undefined,
            dealValue: deal.value,
            dealName: deal.name,
            currency: deal.currency,
            adId: attribution?.adId || undefined,
            campaignId: attribution?.campaignId || undefined,
          });
        } catch {}
      } catch {}
    } else if (deal.status === "LOST" && deal.contactId) {
      // Emitir evento deal.lost
      try {
        const contact = await prisma.contact.findUnique({ where: { id: deal.contactId } });
        emitN8nEvent("deal.lost", {
          dealId: deal.id,
          dealName: deal.name,
          contactId: deal.contactId,
          contactName: contact?.name,
          agentId: deal.assignedToId,
        }, deal.orgId || undefined);
      } catch {}
    }

    res.json(deal);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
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
    const summary = await pipelineService.getRevenueSummary();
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
