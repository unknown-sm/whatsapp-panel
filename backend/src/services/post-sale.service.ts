import prisma from "../lib/prisma";
import { isBlacklisted } from "./blacklist.service";
import { getParaguayClockNow } from "./dispatch.service";
import { sendTemplate } from "./template.service";

const POST_SALE_QUEUE_PREFIX = "post_sale_queue_";
const MAX_QUEUE_LEN = 200;

const SUPPLEMENT_RE =
  /\b(suplement\w*|magnesio|omega|berberin\w*|col[aá]geno|vitamin\w*|or[eé]gano|c[aá]ps\w*|frasco\w*|probi[oó]tic\w*|zinc|ashwagandha|creatina|c[uú]rcuma|melatonina|hierro)\b/i;

export type PostSaleKind = "post_delivery_24h" | "supplement_reorder_25d";

export interface PostSaleTask {
  id: string;
  dealId: string;
  orgId: string;
  contactId: string;
  contactName: string | null;
  contactPhone: string;
  productName: string;
  kind: PostSaleKind;
  templateName: string;
  dueAt: string;
  status: "pending" | "sent" | "skipped";
  createdAt: string;
  processedAt?: string;
}

export function isSupplementDeal(deal: {
  name?: string | null;
  notes?: string | null;
  tags?: string[] | null;
}): boolean {
  const haystack = [deal.name, deal.notes, ...(deal.tags || [])].filter(Boolean).join(" ");
  return SUPPLEMENT_RE.test(haystack);
}

function queueKey(orgId: string) {
  return `${POST_SALE_QUEUE_PREFIX}${orgId || "default"}`;
}

async function readQueue(orgId: string): Promise<PostSaleTask[]> {
  const row = await prisma.setting.findUnique({ where: { key: queueKey(orgId) } });
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeQueue(orgId: string, tasks: PostSaleTask[]): Promise<void> {
  const trimmed = tasks.slice(-MAX_QUEUE_LEN);
  await prisma.setting.upsert({
    where: { key: queueKey(orgId) },
    create: { key: queueKey(orgId), value: JSON.stringify(trimmed) },
    update: { value: JSON.stringify(trimmed) },
  });
}

function extractFirstHumanName(name?: string | null): string {
  const raw = (name || "").trim();
  if (!raw || /^\+?\d[\d\s-]{5,}$/.test(raw)) return "Cliente";
  const clean = raw.split(/\s+/)[0]?.replace(/[^a-zA-ZÁÉÍÓÚáéíóúÑñüÜ-]/g, "");
  return clean || "Cliente";
}

export async function schedulePostSaleForWonDeal(
  deal: {
    id: string;
    name: string;
    notes?: string | null;
    tags?: string[] | null;
    contactId: string | null;
    orgId: string | null;
    contact?: { name: string | null; phone: string } | null;
  },
  deps?: { isBlacklisted?: (contactId: string) => Promise<boolean> },
): Promise<number> {
  if (!deal.contactId) return 0;
  const checkBlacklisted = deps?.isBlacklisted || isBlacklisted;
  if (await checkBlacklisted(deal.contactId).catch(() => false)) return 0;
  const orgId = deal.orgId || "default";
  const contact =
    deal.contact ||
    (await prisma.contact.findUnique({
      where: { id: deal.contactId },
      select: { name: true, phone: true },
    }));
  if (!contact?.phone) return 0;

  const queue = await readQueue(orgId);
  const now = Date.now();
  const baseProduct = deal.name.replace(/^Pedido WhatsApp\s*[—-]\s*/i, "").trim() || "tu pedido";

  const desired: Array<{ kind: PostSaleKind; templateName: string; dueAtMs: number }> = [
    {
      kind: "post_delivery_24h",
      templateName: "consulta_post_entrega",
      dueAtMs: now + 24 * 60 * 60 * 1000,
    },
  ];
  if (isSupplementDeal(deal)) {
    desired.push({
      kind: "supplement_reorder_25d",
      templateName: "recordatorio_promo_disponible",
      dueAtMs: now + 25 * 24 * 60 * 60 * 1000,
    });
  }

  let added = 0;
  for (const item of desired) {
    const exists = queue.some((t) => t.dealId === deal.id && t.kind === item.kind);
    if (exists) continue;
    queue.push({
      id: `${deal.id}:${item.kind}`,
      dealId: deal.id,
      orgId,
      contactId: deal.contactId,
      contactName: contact.name,
      contactPhone: contact.phone,
      productName: baseProduct,
      kind: item.kind,
      templateName: item.templateName,
      dueAt: new Date(item.dueAtMs).toISOString(),
      status: "pending",
      createdAt: new Date(now).toISOString(),
    });
    added += 1;
  }

  if (added > 0) {
    await writeQueue(orgId, queue);
  }
  return added;
}

let postSaleRunning = false;

export async function checkScheduledPostSaleMessages(now = new Date()): Promise<{ sent: number; skipped: number }> {
  if (postSaleRunning) return { sent: 0, skipped: 0 };

  const clock = getParaguayClockNow(now);
  // Solo enviar mensajes comerciales de post-venta en horario diurno (09:00 a 19:00 Paraguay)
  if (clock.weekdayIndex === 0 || clock.hour < 9 || clock.hour >= 19) {
    return { sent: 0, skipped: 0 };
  }

  postSaleRunning = true;
  let sent = 0;
  let skipped = 0;

  try {
    const rows = await prisma.setting.findMany({
      where: { key: { startsWith: POST_SALE_QUEUE_PREFIX } },
    });

    for (const row of rows) {
      const orgId = row.key.slice(POST_SALE_QUEUE_PREFIX.length);
      try {
        const { getHandoffPolicyConfig, isDateInVacation } = await import("./ai.service");
        const policy = await getHandoffPolicyConfig(orgId).catch(() => null);
        if (policy && isDateInVacation(clock.dateKey, policy, now)) {
          continue;
        }
      } catch {}
      let queue: PostSaleTask[] = [];
      try {
        const parsed = JSON.parse(row.value);
        if (!Array.isArray(parsed)) continue;
        queue = parsed;
      } catch {
        continue;
      }

      const dueTasks = queue.filter(
        (t) => t.status === "pending" && new Date(t.dueAt).getTime() <= now.getTime(),
      );
      if (dueTasks.length === 0) continue;

      let changed = false;
      for (const task of dueTasks.slice(0, 15)) {
        try {
          if (task.contactId && (await isBlacklisted(task.contactId).catch(() => false))) {
            task.status = "skipped";
            task.processedAt = now.toISOString();
            changed = true;
            skipped += 1;
            continue;
          }

          const template = await prisma.messageTemplate.findFirst({
            where: {
              orgId,
              name: task.templateName,
              status: "APPROVED",
            },
          });

          if (!template) {
            task.status = "skipped";
            task.processedAt = now.toISOString();
            changed = true;
            skipped += 1;
            continue;
          }

          const firstName = extractFirstHumanName(task.contactName);
          const variables =
            task.kind === "post_delivery_24h"
              ? [firstName, task.productName]
              : [firstName, task.productName, "promo por cantidad vigente"];

          await sendTemplate(task.contactPhone, template.id, variables, orgId);
          task.status = "sent";
          task.processedAt = now.toISOString();
          changed = true;
          sent += 1;
        } catch (err) {
          console.warn(`[POST_SALE] No se pudo enviar ${task.kind} a ${task.contactPhone}:`, (err as Error).message);
          task.status = "skipped";
          task.processedAt = now.toISOString();
          changed = true;
          skipped += 1;
        }
      }

      if (changed) {
        await writeQueue(orgId, queue);
      }
    }
  } finally {
    postSaleRunning = false;
  }

  return { sent, skipped };
}
