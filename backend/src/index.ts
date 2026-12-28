import express from "express";
import { createServer } from "http";
import { initSocket } from "./lib/socket";
import path from "path";
import cors from "cors";
import helmet from "helmet";
import dotenv from "dotenv";

import authRoutes from "./routes/auth.routes";
import botRoutes from "./routes/bot.routes";
import flowRoutes from "./routes/flow.routes";
import whatsappRoutes from "./routes/whatsapp.routes";
import conversationRoutes from "./routes/conversation.routes";
import followupRoutes from "./routes/followup.routes";
import aiRoutes from "./routes/ai.routes";
import pipelineRoutes from "./routes/pipeline.routes";
import leadScoreRoutes from "./routes/leadscore.routes";
import broadcastRoutes from "./routes/broadcast.routes";
import analyticsRoutes from "./routes/analytics.routes";
import customFieldRoutes from "./routes/customfield.routes";
import knowledgeRoutes from "./routes/knowledge.routes";
import logsRoutes from "./routes/logs.routes";
import playbookRoutes from "./routes/playbook.routes";
import pushRoutes from "./routes/push.routes";
import routingRoutes from "./routes/routing.routes";
import labRoutes from "./routes/lab.routes";
import templateRoutes from "./routes/template.routes";
import metaOAuthRoutes from "./routes/meta-oauth.routes";
import reportsRoutes from "./routes/reports.routes";
import npsRoutes from "./routes/nps.routes";
import webhookRoutes from "./routes/webhook.routes";
import agentChatRoutes from "./routes/agent-chat.routes";
import n8nAdminRoutes from "./routes/n8n.routes";
import tagRoutes from "./routes/tag.routes";
import telegramRoutes from "./routes/telegram.routes";
import webhookEventRoutes from "./routes/webhook-event.routes";
import userRoutes from "./routes/user.routes";
import dispatchRoutes from "./routes/dispatch.routes";
import encomiendaProofRoutes from "./routes/encomienda-proof.routes";
import { runPendingWebhookEvents } from "./services/webhook-event.service";
import {
  checkHumanHandoffTimeouts,
  checkHumanSlaAlerts,
  cleanupStaleHumanAttentionTags,
  recoverUnansweredConversations,
  reopenUnansweredHumanConversations,
} from "./services/whatsapp.service";
import { checkScheduledCancelApologies, checkScheduledDailyDispatches, getParaguayClockNow } from "./services/dispatch.service";
import { checkScheduledPostSaleMessages } from "./services/post-sale.service";
import { checkAutoWinConfirmedOrders } from "./services/order-auto-win.service";
import { backfillZeroValueReviewDeals } from "./services/pipeline.service";
import { checkFollowUps } from "./services/followup.service";
import * as reportsService from "./services/reports.service";
import { checkWeeklySalesLearningDigest } from "./services/sales-learning.service";
import { checkScheduledBroadcasts } from "./services/broadcast.service";
import { seedPlaybooks } from "./services/playbook.service";
import { seedRoutingRules } from "./services/routing.service";
import { pollTelegramUpdates } from "./services/telegram.service";
import prisma from "./lib/prisma";
import bcrypt from "bcrypt";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { getJwtSecret } from "./lib/env";

if (!process.env.DATABASE_URL) {
  if (process.env.NODE_ENV === "production") {
    console.error("DATABASE_URL es obligatoria en produccion. El servidor no arranca sin ella.");
    process.exit(1);
  }
  process.env.DATABASE_URL = "postgresql://whatsapp:whatsapp_secret@localhost:5432/whatsapp_panel";
  console.warn("DATABASE_URL no definida, usando default de desarrollo local");
}

async function seedDatabaseIfEmpty() {
  // Solo correr el seed si la DB está vacía (sin usuarios)
  const userCount = await prisma.user.count();
  if (userCount > 0) {
    console.log("=== Seed omitido (DB ya tiene datos) ===");
    return;
  }
  console.log("=== Iniciando seed (DB vacía) ===");
  await seedDatabase();
}

async function seedDatabase() {
  console.log("=== Ejecutando seed ===");

  // Migration: create default org for existing data without orgId
  try {
    const existingOrgs = await prisma.organization.count();
    if (existingOrgs === 0) {
      // Create a default org
      const defaultOrg = await prisma.organization.create({
        data: { name: "Default Organization", slug: "default", plan: "free" },
      });
      console.log(`Default org creado: ${defaultOrg.id}`);

      // Migrate existing data: assign orgId to all rows where it's null
      const updates = [
        prisma.user.updateMany({ where: { role: { in: ["ADMIN", "AGENT"] }, memberships: { none: {} } }, data: {} }),
        prisma.contact.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.conversation.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.bot.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.pipeline.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.deal.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.followUpRule.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.leadScoreRule.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.broadcastTemplate.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.broadcast.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.conversationWindow.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.adAttribution.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.salesPlaybook.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.messageTemplate.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.routingRule.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.report.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
        prisma.npsCampaign.updateMany({ where: { orgId: null }, data: { orgId: defaultOrg.id } }),
      ];
      const results = await Promise.all(updates);
      console.log(`Migrados ${results.length} modelos a default org`);

      // Create membership for existing admin
      const adminUser = await prisma.user.findUnique({ where: { email: "admin@whatsapp-panel.com" } });
      if (adminUser) {
        await prisma.userOrganization.create({
          data: { userId: adminUser.id, orgId: defaultOrg.id, role: "ADMIN", isDefault: true },
        });
        console.log("Admin user asignado a default org");
      }
    }
  } catch (e) {
    console.error("Migration error (continuing):", e instanceof Error ? e.message : e);
  }

  // Admin User
  try {
    const existingAdmin = await prisma.user.findUnique({ where: { email: "admin@whatsapp-panel.com" } });
    if (!existingAdmin) {
      // Random one-time password: never a known literal committed to the repo
      const adminPassword = crypto.randomBytes(12).toString("base64url");
      const hashedPassword = await bcrypt.hash(adminPassword, 12);
      const defaultOrg = await prisma.organization.findFirst();
      await prisma.user.create({
        data: {
          email: "admin@whatsapp-panel.com",
          password: hashedPassword,
          name: "Administrador",
          role: "ADMIN",
          memberships: defaultOrg ? { create: { orgId: defaultOrg.id, role: "ADMIN", isDefault: true } } : undefined,
        },
      });
      console.log("=".repeat(60));
      console.log("Admin creado: admin@whatsapp-panel.com");
      console.log(`Contraseña inicial (SOLO se muestra esta vez): ${adminPassword}`);
      console.log("=".repeat(60));
    } else {
      console.log("Admin ya existe");
    }
    console.log("Seed: Admin User OK");
  } catch (e) {
    console.error("Seed ERROR en Admin User:", e instanceof Error ? e.message : e);
  }

  // Pipeline
  try {
    const existing = await prisma.pipeline.findFirst();
    if (!existing) {
      const pipeline = await prisma.pipeline.create({
        data: {
          name: "Ventas WhatsApp",
          description: "Pipeline de ventas por WhatsApp",
          isDefault: true,
        },
      });
      await prisma.pipelineStage.createMany({
        data: [
          { name: "Nuevo Contacto", pipelineId: pipeline.id, order: 0, color: "#3B82F6", kind: "open" },
          { name: "Calificacion", pipelineId: pipeline.id, order: 1, color: "#8B5CF6", kind: "open" },
          { name: "Propuesta", pipelineId: pipeline.id, order: 2, color: "#F59E0B", kind: "open" },
          { name: "Pedido por Entregar", pipelineId: pipeline.id, order: 3, color: "#EC4899", kind: "open" },
          { name: "Cerrado Ganado", pipelineId: pipeline.id, order: 4, color: "#10B981", kind: "won" },
          { name: "Cerrado Perdido", pipelineId: pipeline.id, order: 5, color: "#6B7280", kind: "lost" },
        ],
      });
      console.log("Pipeline por defecto creado: Ventas WhatsApp");
    } else {
      const stagesToBackfill = await prisma.pipelineStage.findMany({ where: { kind: null } });
      for (const st of stagesToBackfill) {
        const lower = st.name.toLowerCase();
        const kind = /ganad|won/.test(lower) ? "won" : /perdid|lost|cancelad/.test(lower) ? "lost" : "open";
        await prisma.pipelineStage.update({ where: { id: st.id }, data: { kind } });
      }
    }
    console.log("Seed: Pipeline OK");
  } catch (e) {
    console.error("Seed ERROR en Pipeline:", e instanceof Error ? e.message : e);
    throw e;
  }

  // Contacts
  try {
    const contactCount = await prisma.contact.count();
    if (contactCount === 0) {
      await prisma.contact.createMany({
        data: [
          { phone: "595981123456", name: "Juan Perez" },
          { phone: "595981234567", name: "Maria Lopez" },
          { phone: "595981345678", name: "Carlos Gonzalez" },
          { phone: "595981456789", name: "Ana Martinez" },
          { phone: "595981567890", name: "Pedro Rodriguez" },
          { phone: "595981678901", name: "Laura Silva" },
          { phone: "595981789012", name: "Diego Fernandez" },
          { phone: "595981890123", name: "Sofia Ruiz" },
          { phone: "595981901234", name: "Andres Castro" },
          { phone: "595982012345", name: "Carmen Vazquez" },
        ],
      });
      console.log("10 contactos creados");
    }
    console.log("Seed: Contacts OK");
  } catch (e) {
    console.error("Seed ERROR en Contacts:", e instanceof Error ? e.message : e);
    throw e;
  }

  // Bots
  try {
    const botCount = await prisma.bot.count();
    if (botCount === 0) {
      await prisma.bot.createMany({
        data: [
          { name: "Soporte General", isActive: true },
          { name: "Ventas", isActive: true },
          { name: "Marketing", isActive: true },
        ],
      });
      console.log("3 bots creados");
    }
    console.log("Seed: Bots OK");
  } catch (e) {
    console.error("Seed ERROR en Bots:", e instanceof Error ? e.message : e);
    throw e;
  }

  // Conversations & Messages
  try {
    const conversationCount = await prisma.conversation.count();
    if (conversationCount === 0) {
      const allContacts = await prisma.contact.findMany({ select: { id: true, name: true, phone: true }, take: 5 });
      const allBots = await prisma.bot.findMany({ select: { id: true, name: true } });
      if (allContacts.length > 0 && allBots.length > 0) {
        for (let i = 0; i < Math.min(5, allContacts.length); i++) {
          const contact = allContacts[i];
          const bot = allBots[i % allBots.length];
          const conversation = await prisma.conversation.create({
            data: {
              contactId: contact.id,
              botId: bot.id,
              status: "active",
            },
          });
          await prisma.message.createMany({
            data: [
              { conversationId: conversation.id, direction: "inbound", content: `Hola, soy ${contact.name?.split(" ")[0] || "Juan"}. Tengo una consulta.`, type: "text" },
              { conversationId: conversation.id, direction: "outbound", content: `¡Hola! Soy el bot ${bot.name}. ¿En qué puedo ayudarte?`, type: "text" },
              { conversationId: conversation.id, direction: "inbound", content: "Quiero saber más sobre sus productos.", type: "text" },
              { conversationId: conversation.id, direction: "outbound", content: "Claro, te envío la información en seguida.", type: "text" },
            ],
          });
        }
        console.log(`${Math.min(5, allContacts.length)} conversaciones con mensajes creadas`);
      }
    }
    console.log("Seed: Conversations OK");
  } catch (e) {
    console.error("Seed ERROR en Conversations:", e instanceof Error ? e.message : e);
    throw e;
  }

  // Lead Score Rules
  try {
    const ruleCount = await prisma.leadScoreRule.count();
    if (ruleCount === 0) {
      await prisma.leadScoreRule.createMany({
        data: [
          { name: "Mensaje Recibido", condition: "MESSAGE_RECEIVED", points: 5, isActive: true },
          { name: "Conversacion Cerrada", condition: "CONVERSATION_CLOSED", points: 15, isActive: true },
          { name: "Deal Ganado", condition: "DEAL_WON", points: 50, isActive: true },
        ],
      });
      console.log("3 reglas de lead scoring creadas");
    }
    console.log("Seed: LeadScore OK");
  } catch (e) {
    console.error("Seed ERROR en LeadScore:", e instanceof Error ? e.message : e);
    throw e;
  }

  // Custom Fields
  try {
    const fieldCount = await prisma.customField.count();
    if (fieldCount === 0) {
      await prisma.customField.createMany({
        data: [
          { name: "Empresa", fieldType: "TEXT", entityType: "CONTACT", isActive: true },
          { name: "Ciudad", fieldType: "SELECT", entityType: "CONTACT", options: ["Asuncion", "Encarnacion", "Ciudad del Este"], isActive: true },
          { name: "VIP", fieldType: "BOOLEAN", entityType: "CONTACT", isActive: true },
          { name: "Notas Internas", fieldType: "TEXT", entityType: "DEAL", isActive: true },
        ],
      });
      console.log("4 campos personalizados creados");
    }
    console.log("Seed: CustomFields OK");
  } catch (e) {
    console.error("Seed ERROR en CustomFields:", e instanceof Error ? e.message : e);
    throw e;
  }

  // Tags (etiquetas Meta estandar + personalizadas)
  try {
    const tagCount = await prisma.tag.count();
    if (tagCount === 0) {
      await prisma.tag.createMany({
        data: [
          { name: "New Customer", color: "#3B82F6" },
          { name: "New Order", color: "#F59E0B" },
          { name: "Pending Payment", color: "#EF4444" },
          { name: "Paid", color: "#10B981" },
          { name: "Order Complete", color: "#8B5CF6" },
          { name: "blacklist", color: "#000000" },
          { name: "vip", color: "#EC4899" },
          { name: "spam", color: "#6B7280" },
        ],
      });
      console.log("8 etiquetas creadas");
    }
    console.log("Seed: Tags OK");
  } catch (e) {
    console.error("Seed ERROR en Tags:", e instanceof Error ? e.message : e);
    throw e;
  }

  // Sales Playbooks
  try {
    await seedPlaybooks();
    console.log("Seed: Playbooks OK");
  } catch (e) {
    console.error("Seed ERROR en Playbooks:", e instanceof Error ? e.message : e);
  }

  // Routing Rules
  try {
    await seedRoutingRules();
    console.log("Seed: Routing OK");
  } catch (e) {
    console.error("Seed ERROR en Routing:", e instanceof Error ? e.message : e);
  }
}

dotenv.config();

const app = express();
const server = createServer(app);
const PORT = process.env.PORT || 4000;

const io = initSocket(server);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "https://connect.facebook.net"],
        styleSrc: ["'self'", "https:", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        mediaSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'", "https:", "data:"],
        connectSrc: ["'self'", "ws:", "wss:", "https://graph.facebook.com", "https://connect.facebook.net"],
        workerSrc: ["'self'", "blob:"],
        manifestSrc: ["'self'"],
        frameSrc: ["'self'", "https://www.facebook.com", "https://web.facebook.com"],
        objectSrc: ["'none'"],
      },
    },
  }),
);
app.set("trust proxy", 1);

// CORS restringido: CORS_ORIGINS (separado por comas) define los orígenes válidos.
// En producción sin CORS_ORIGINS solo se permite same-origin; en dev se permite todo.
const corsOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
if (process.env.NODE_ENV === "production" && corsOrigins.length === 0) {
  console.warn("[CONFIG] CORS_ORIGINS no definido: solo se aceptarán requests same-origin.");
}
app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true); // server-to-server (Meta webhook, curl)
    if (process.env.NODE_ENV !== "production") return cb(null, true);
    if (corsOrigins.length > 0) return cb(null, corsOrigins.includes(origin));
    // Sin CORS_ORIGINS: no reflejar ningún origen cross-site (el middleware
    // siguiente valida same-origin contra el Host).
    return cb(null, false);
  },
  credentials: true,
}));
// Fallback same-origin: middleware que valida Origin contra Host cuando no hay CORS_ORIGINS
app.use((req, res, next) => {
  if (process.env.NODE_ENV !== "production" || corsOrigins.length > 0) return next();
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) {
        return res.status(403).json({ error: "Origen no permitido" });
      }
    } catch {
      return res.status(403).json({ error: "Origen no permitido" });
    }
  }
  next();
});

// Límite global de JSON reducido (DoS). Los uploads de media van por multer,
// no por este parser; 5mb sobra para imports de contactos y configs.
app.use(express.json({
  limit: "5mb",
  // Keep the raw body so the webhook can verify Meta's X-Hub-Signature-256 HMAC
  verify: (req: any, _res, buf) => { req.rawBody = buf; },
}));
app.use(express.urlencoded({ extended: true }));

// Rate limit global (100 req/min per IP)
app.use(require("./routes/auth.routes").globalLimiter);

// /uploads: media de chats. Sirve con cabeceras endurecidas:
// - nosniff: el navegador no reinterpreta el MIME
// - attachment forzado para tipos ejecutables (html/svg/xml) por si algo se coló
app.use("/uploads", express.static("uploads", {
  fallthrough: false,
  setHeaders: (res, filePath) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox");
    const ext = path.extname(filePath).toLowerCase();
    if ([".html", ".htm", ".svg", ".xml", ".js"].includes(ext)) {
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", "attachment");
    }
  },
}));

// Serve frontend static files in production
const frontendDist = path.join(__dirname, "../../frontend/dist");
if (process.env.NODE_ENV === "production" || process.env.SERVE_FRONTEND === "true") {
  app.use(
    express.static(frontendDist, {
      setHeaders: (res, filePath) => {
        const base = path.basename(filePath);
        if (base === "sw.js" || base === "registerSW.js" || base === "manifest.webmanifest") {
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        }
      },
    }),
  );
}

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/auth", authRoutes);
app.use("/api/bots", botRoutes);
app.use("/api/bots", flowRoutes);
app.use("/api/bots/:botId/knowledge", knowledgeRoutes);
// Conocimiento global (botId null): compartido por todos los bots
app.use("/api/knowledge", knowledgeRoutes);
app.use("/webhook", whatsappRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/followup", followupRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/pipeline", pipelineRoutes);
app.use("/api/leadscore", leadScoreRoutes);
app.use("/api/broadcast", broadcastRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/customfields", customFieldRoutes);
app.use("/api/logs", logsRoutes);
app.use("/api/playbooks", playbookRoutes);
app.use("/api/push", pushRoutes);
app.use("/api/telegram", telegramRoutes);
app.use("/api/routing", routingRoutes);
app.use("/api/lab", labRoutes);
app.use("/api/templates", templateRoutes);
app.use("/api/whatsapp", metaOAuthRoutes);
app.use("/api/reports", reportsRoutes);
app.use("/api/nps", npsRoutes);
app.use("/api/webhooks", webhookRoutes);
app.use("/api/agent-chat", agentChatRoutes);
app.use("/api/n8n", n8nAdminRoutes);
app.use("/api/tags", tagRoutes);
app.use("/api/webhook-events", webhookEventRoutes);
app.use("/api/users", userRoutes);
app.use("/api/dispatch", dispatchRoutes);
app.use("/api/encomienda-proofs", encomiendaProofRoutes);

// SPA fallback: send index.html for any non-API route
if (process.env.NODE_ENV === "production" || process.env.SERVE_FRONTEND === "true") {
  app.get("*", (_req, res) => {
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

// Socket.io — every connection must present a valid JWT; the socket is
// auto-joined to its organization room so cross-org data never leaks.
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token || typeof token !== "string") {
      return next(new Error("Token requerido"));
    }
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] }) as {
      id: string; email: string; role: string; orgId?: string;
    };
    (socket as any).user = decoded;
    next();
  } catch {
    next(new Error("Token invalido o expirado"));
  }
});

async function canAccessConversation(user: { orgId?: string }, conversationId: unknown): Promise<boolean> {
  if (typeof conversationId !== "string" || !conversationId) return false;
  if (!user?.orgId) return false;
  const conv = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { orgId: true } });
  return !!conv && conv.orgId === user.orgId;
}

io.on("connection", (socket) => {
  const user = (socket as any).user as { id: string; role: string; orgId?: string };
  console.log(`Cliente conectado: ${socket.id} (user ${user?.id || "?"}, org ${user?.orgId || "sin org"})`);

  if (user?.orgId) {
    socket.join(`org:${user.orgId}`);
  }

  socket.on("join-conversation", async (conversationId: string) => {
    if (await canAccessConversation(user, conversationId)) {
      socket.join(conversationId);
    }
  });

  socket.on("message:send", async (data: { conversationId: string; content: string }) => {
    const { conversationId, content } = data;
    if (!conversationId || typeof content !== "string") return;
    if (!(await canAccessConversation(user, conversationId))) return;
    io.to(conversationId).emit("message:new", {
      conversationId,
      content,
      direction: "outbound",
      timestamp: new Date().toISOString(),
    });
  });

  // Agent-to-agent chat — scoped to the sender's organization room
  socket.on("agent-chat:message", (msg) => {
    if (!user?.orgId) return;
    socket.to(`org:${user.orgId}`).emit("agent-chat:received", msg);
  });

  socket.on("disconnect", () => {
    console.log(`Cliente desconectado: ${socket.id}`);
  });
});

// Worker durable de webhooks: recupera pendientes y trabajos interrumpidos.
// Los eventos nuevos también se disparan de inmediato desde el controller.
let webhookWorkerRunning = false;
async function runWebhookWorker() {
  if (webhookWorkerRunning) return;
  webhookWorkerRunning = true;
  try {
    await runPendingWebhookEvents();
  } catch (err) {
    console.error("[WEBHOOK-EVENT] Worker error:", err);
  } finally {
    webhookWorkerRunning = false;
  }
}
const webhookInterval = setInterval(runWebhookWorker, 10 * 1000);
runWebhookWorker();

// Watchdog de mensajes sin respuesta (auto-reintenta tras deploy/error y alerta por Telegram)
let watchdogRunning = false;
async function runUnansweredWatchdog() {
  if (watchdogRunning) return;
  watchdogRunning = true;
  try {
    const res = await recoverUnansweredConversations();
    if (res.retried > 0 || res.alerted > 0) {
      console.log(`[WATCHDOG] Revisadas: ${res.checked}, reintentadas: ${res.retried}, alertas: ${res.alerted}`);
    }
  } catch (err) {
    console.error("[WATCHDOG] Error:", err);
  } finally {
    watchdogRunning = false;
  }
}
const watchdogInterval = setInterval(runUnansweredWatchdog, 60 * 1000);
const initialWatchdogTimer = setTimeout(runUnansweredWatchdog, 15 * 1000);

// Follow-up cron job (every 5 minutes)
const followUpInterval = setInterval(checkFollowUps, 5 * 60 * 1000);

// Broadcast cron job (every minute)
const broadcastInterval = setInterval(checkScheduledBroadcasts, 60 * 1000);

// Reports cron job (hora Paraguay 08:00 AM, sin duplicar en el mismo día)
let lastDailyReportPyDate: string | null = null;
const reportsInterval = setInterval(async () => {
  const now = new Date();
  const py = getParaguayClockNow(now);
  if (py.hour === 8 && py.minute < 10 && lastDailyReportPyDate !== py.dateKey) {
    lastDailyReportPyDate = py.dateKey;
    try {
      await reportsService.saveReport("daily");
      console.log(`Daily report auto-generated (${py.dateKey} Paraguay)`);
    } catch (err) {
      console.error("Report cron error:", err);
    }
  }
  try {
    await checkWeeklySalesLearningDigest(now);
  } catch (err) {
    console.error("[SALES_LEARNING] Weekly digest error:", err);
  }
}, 5 * 60 * 1000);

// Telegram bot poller (cada 4 segundos para responder /start y auto-vincular vendedoras)
const telegramPollInterval = setInterval(() => {
  pollTelegramUpdates().catch(() => {});
}, 4000);
const initialTelegramPollTimer = setTimeout(() => {
  pollTelegramUpdates().catch(() => {});
}, 3000);

// Planilla diaria de reparto automática (chequea cada 60s contra la hora Paraguay configurada)
const dispatchInterval = setInterval(() => {
  checkScheduledDailyDispatches().catch(() => {});
}, 60 * 1000);

// Alerta SLA si una vendedora demora >15 min en responder un chat en waiting_agent (cada 2 min)
// + Opción B: reabre "Atender humano" tras 15 min sin respuesta ante un nuevo mensaje real del cliente
const humanSlaInterval = setInterval(() => {
  reopenUnansweredHumanConversations().catch(() => {});
  checkHumanSlaAlerts().catch(() => {});
}, 2 * 60 * 1000);

// Limpieza automática de atención humana: libera a IA si ya atendió y pasaron Xh, o etiqueta "Cliente desatendido" (cada 10 min)
const handoffTimeoutInterval = setInterval(() => {
  checkHumanHandoffTimeouts().catch((err) => console.error("[HANDOFF_TIMEOUT] Error:", err));
}, 10 * 60 * 1000);

// Post-venta automático 24h y recompra suplementos 25 días (cada 15 min)
const postSaleInterval = setInterval(() => {
  checkScheduledPostSaleMessages().catch(() => {});
}, 15 * 60 * 1000);

// Disculpas diferidas por cancelación (~3h después, respetando horario diurno PY, cada 5 min)
const cancelApologyInterval = setInterval(() => {
  checkScheduledCancelApologies().catch(() => {});
}, 5 * 60 * 1000);

// Auto-cierre de pedidos confirmados a las 48h -> Meta Purchase (cada 15 min)
const autoWinInterval = setInterval(() => {
  checkAutoWinConfirmedOrders().catch((err) => console.error("[AUTO_WIN] Error:", err));
}, 15 * 60 * 1000);

// Backfill inicial: completa montos Gs. 0 en fichas de revisión con GPS y limpia etiquetas "Atender humano" pegadas
const initialReviewBackfillTimer = setTimeout(() => {
  backfillZeroValueReviewDeals()
    .then((res) => {
      if (res.updated > 0) {
        console.log(`[PIPELINE_BACKFILL] ${res.updated}/${res.checked} ficha(s) GPS actualizadas con monto estimado.`);
      }
    })
    .catch((err) => console.error("[PIPELINE_BACKFILL] Error:", err));
  cleanupStaleHumanAttentionTags()
    .then((res) => {
      if (res.cleaned > 0) {
        console.log(`[HANDOFF_CLEANUP] ${res.cleaned}/${res.checked} etiqueta(s) "Atender humano" limpiadas.`);
      }
    })
    .catch((err) => console.error("[HANDOFF_CLEANUP] Error:", err));
}, 5000);

function gracefulShutdown(signal: string) {
  console.log(`[SHUTDOWN] Señal ${signal} recibida. Cerrando recursos ordenadamente...`);
  clearInterval(webhookInterval);
  clearInterval(watchdogInterval);
  clearTimeout(initialWatchdogTimer);
  clearInterval(followUpInterval);
  clearInterval(broadcastInterval);
  clearInterval(reportsInterval);
  clearInterval(telegramPollInterval);
  clearTimeout(initialTelegramPollTimer);
  clearInterval(dispatchInterval);
  clearInterval(humanSlaInterval);
  clearInterval(handoffTimeoutInterval);
  clearInterval(postSaleInterval);
  clearInterval(cancelApologyInterval);
  clearInterval(autoWinInterval);
  clearTimeout(initialReviewBackfillTimer);

  server.close(async () => {
    console.log("[SHUTDOWN] Servidor HTTP cerrado.");
    try {
      await prisma.$disconnect();
      console.log("[SHUTDOWN] Conexión a base de datos cerrada.");
    } catch (e) {
      console.error("[SHUTDOWN] Error desconectando base de datos:", e);
    }
    process.exit(0);
  });

  setTimeout(() => {
    console.error("[SHUTDOWN] Cierre forzado por timeout.");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

async function start() {
  // El schema de la DB se aplica en el entrypoint del contenedor (fail-closed).
  // No se ejecuta prisma db push desde el proceso: arrancar sin schema es un
  // error de deploy, no algo que la app deba "reparar" en caliente.
  if (!process.env.DATABASE_URL) {
    console.error("[CONFIG] DATABASE_URL no configurada. Abortando arranque.");
    process.exit(1);
  }
  await seedDatabaseIfEmpty();

  // Embedded Signup y el subscribeWebhook de Meta necesitan la URL publica absoluta.
  // Antes habia un hardcode a un host muerto (easypanel) que dejaba los signups
  // "exitosos" pero con el webhook apuntando a un 404.
  if (!process.env.WEBHOOK_BASE_URL) {
    console.error(
      "[CONFIG] WEBHOOK_BASE_URL no configurada. Embedded Signup fallara y el webhook de Meta no podra suscribirse.\n" +
        "         Definila en el entorno con el dominio publico, ej. WEBHOOK_BASE_URL=https://crm.seiva.com.py"
    );
  }

  server.listen(PORT, () => {
    console.log(`Backend corriendo en http://localhost:${PORT}`);
    console.log(`Socket.io listo`);
    console.log(`Follow-up cron activo (cada 5 min)`);
  });
}

start();
