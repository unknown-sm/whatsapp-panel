import { Request, Response } from "express";
import * as aiService from "../services/ai.service";
import * as deliveryZonesService from "../services/delivery-zones.service";
import * as orderAutoWinService from "../services/order-auto-win.service";
import { decrypt, isEncrypted } from "../services/crypto.service";
import { z } from "zod";
import { AuthRequest } from "../middleware/auth";

export async function listConfigs(req: Request, res: Response) {
  try {
    const configs = await aiService.getAIConfigs();
    // Never return stored keys: show masked last 4 chars only.
    // A single row with an undecryptable key must not break the whole list.
    const masked = configs.map((c) => {
      let apiKey = "";
      let hasApiKey = false;
      try {
        const plain = c.apiKey ? (isEncrypted(c.apiKey) ? decrypt(c.apiKey) : c.apiKey) : "";
        hasApiKey = Boolean(plain && plain.trim());
        apiKey = hasApiKey ? aiService.maskApiKey(plain) : "";
      } catch (err) {
        console.error(`[ai] No se pudo desencriptar apiKey de config ${c.id}:`, err);
        apiKey = "";
        hasApiKey = false;
      }
      return { ...c, apiKey, hasApiKey };
    });
    res.json({ configs: masked });
  } catch (err) {
    console.error("[ai] Error al obtener configs:", err);
    res.status(500).json({ error: "Error al obtener configs" });
  }
}

export async function createConfig(req: Request, res: Response) {
  try {
    const config = await aiService.createAIConfig(req.body);
    let apiKey = "";
    try {
      const plain = config.apiKey ? (isEncrypted(config.apiKey) ? decrypt(config.apiKey) : config.apiKey) : "";
      apiKey = plain ? aiService.maskApiKey(plain) : "";
    } catch {}
    res.status(201).json({ config: { ...config, apiKey, hasApiKey: Boolean(apiKey) } });
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors });
    res.status(400).json({ error: error?.message || "Error al crear config" });
  }
}

export async function updateConfig(req: Request, res: Response) {
  try {
    const config = await aiService.updateAIConfig(req.params.id, req.body);
    let apiKey = "";
    try {
      const plain = config.apiKey ? (isEncrypted(config.apiKey) ? decrypt(config.apiKey) : config.apiKey) : "";
      apiKey = plain ? aiService.maskApiKey(plain) : "";
    } catch {}
    res.json({ config: { ...config, apiKey, hasApiKey: Boolean(apiKey) } });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || "Error al actualizar config" });
  }
}

export async function deleteConfig(req: Request, res: Response) {
  try {
    await aiService.deleteAIConfig(req.params.id);
    res.json({ message: "Config eliminada" });
  } catch {
    res.status(500).json({ error: "Error al eliminar config" });
  }
}

export async function setDefault(req: Request, res: Response) {
  try {
    const config = await aiService.setDefault(req.params.id);
    res.json({ config });
  } catch {
    res.status(500).json({ error: "Error al setear default" });
  }
}

export async function testGenerate(req: Request, res: Response) {
  try {
    const { configId, messages, systemPrompt, maxTokens } = req.body;
    if (!configId || !messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: "configId y messages[] requeridos" });
    }
    const response = await aiService.generateResponse(configId, messages, {
      systemPrompt,
      maxTokens,
      disableFallback: true,
    });
    res.json({ response });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Error generando respuesta" });
  }
}

export async function suggestResponses(req: Request, res: Response) {
  try {
    const { conversationId } = req.body;
    if (!conversationId) return res.status(400).json({ error: "conversationId requerido" });
    const result = await aiService.suggestResponses(conversationId);
    res.json(result);
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Error generando sugerencias" });
  }
}

export async function getHandoffSettings(req: AuthRequest, res: Response) {
  try {
    const settings = await aiService.getHandoffPolicyConfig(req.user?.orgId);
    res.json({ settings });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Error obteniendo politica IA" });
  }
}

export async function updateHandoffSettings(req: AuthRequest, res: Response) {
  try {
    const settings = await aiService.saveHandoffPolicyConfig(req.user?.orgId, req.body || {});
    res.json({ settings });
  } catch (error: any) {
    res.status(400).json({ error: error.message || "Error guardando politica IA" });
  }
}

export async function getDeliveryZones(req: AuthRequest, res: Response) {
  try {
    const zones = await deliveryZonesService.getDeliveryZonesConfig(req.user?.orgId);
    res.json({ zones });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Error obteniendo zonas de delivery" });
  }
}

export async function updateDeliveryZones(req: AuthRequest, res: Response) {
  try {
    const zones = await deliveryZonesService.saveDeliveryZonesConfig(req.user?.orgId, req.body || {});
    res.json({ zones });
  } catch (error: any) {
    res.status(400).json({ error: error.message || "Error guardando zonas de delivery" });
  }
}

export async function getOrderAutoWin(req: AuthRequest, res: Response) {
  try {
    const config = await orderAutoWinService.getOrderAutoWinConfig(req.user?.orgId);
    res.json({ config });
  } catch (error: any) {
    res.status(500).json({ error: error.message || "Error obteniendo auto-cierre de ventas" });
  }
}

export async function updateOrderAutoWin(req: AuthRequest, res: Response) {
  try {
    const config = await orderAutoWinService.saveOrderAutoWinConfig(req.user?.orgId, req.body || {});
    res.json({ config });
  } catch (error: any) {
    res.status(400).json({ error: error.message || "Error guardando auto-cierre de ventas" });
  }
}
