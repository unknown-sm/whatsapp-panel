import { Request, Response } from "express";
import * as analyticsService from "../services/analytics.service";
import { requireOrgId } from "../lib/tenant";

export async function getMessagesOverTime(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const days = parseInt(req.query.days as string) || 30;
    const data = await analyticsService.getMessagesOverTime(days, orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getConversationsByBot(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const data = await analyticsService.getConversationsByBot(orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getContactGrowth(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const days = parseInt(req.query.days as string) || 30;
    const data = await analyticsService.getContactGrowth(days, orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getDealFunnel(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const data = await analyticsService.getDealFunnel(req.query.pipelineId as string, orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getTopBots(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const limit = parseInt(req.query.limit as string) || 5;
    const data = await analyticsService.getTopBots(limit, orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getOverviewStats(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const data = await analyticsService.getOverviewStats(orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getDashboardSummary(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const data = await analyticsService.getDashboardSummary(orgId, req.query.range as string);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getRevenueBySource(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const days = parseInt(req.query.days as string) || 90;
    const data = await analyticsService.getRevenueBySource(days, orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getAgentPerformance(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const days = parseInt(req.query.days as string) || 30;
    const data = await analyticsService.getAgentPerformance(days, orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getForecast(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const months = parseInt(req.query.months as string) || 3;
    const data = await analyticsService.getForecast(months, orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function getSalesInsights(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const days = parseInt(req.query.days as string) || 30;
    const data = await analyticsService.getSalesInsights(days, orgId);
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}
