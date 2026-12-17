import { normalizeCityText } from "./delivery-zones.service";

export type ConversationStage = "discovery" | "quoting" | "closing" | "support";
export type ConversationZone = "unknown" | "daily" | "interior";

const DAILY_RE =
  /\b(asuncion|luque|san lorenzo|fernando de la mora|lambare|capiata|mariano roque alonso|villa elisa|nemby|san antonio|ypane|aregua|itaugua|itagua|limpio)\b/;
const INTERIOR_RE = /\b(encomienda|interior|agencia|transportadora|giro|concepcion|encarnacion|ciudad del este|pedro juan|coronel oviedo|caaguazu|villarrica|pilar|caacupe|paraguari)\b/;

export function detectStageAndZone(messages: { role: string; content: string }[]): {
  stage: ConversationStage;
  zone: ConversationZone;
} {
  const user = messages
    .filter((m) => m.role === "user")
    .map((m) => normalizeCityText(m.content || ""))
    .join(" \n ");
  const all = normalizeCityText(messages.map((m) => m.content || "").join(" \n "));
  const interior = INTERIOR_RE.test(user);
  const daily = DAILY_RE.test(user);
  const zone: ConversationZone = interior && !daily ? "interior" : daily && !interior ? "daily" : "unknown";

  let stage: ConversationStage = "discovery";
  if (/resumen de tu pedido|me confirmas el pedido/.test(all)) stage = "closing";
  else if (zone !== "unknown" || /\b\d{2,3}\.\d{3}\b/.test(all)) stage = "quoting";
  if (/\b(reclamo|estafa|desconf|no me llego|devolu)/.test(user)) stage = "support";
  return { stage, zone };
}

type Drop = { startsWith: string };

const DROP_WHEN_DAILY: Drop[] = [
  { startsWith: "- PAGOS EN ENCOMIENDA" },
  { startsWith: "- DATOS EN ENCOMIENDA" },
  { startsWith: "- **Desconfianza en pago previo" },
];

const DROP_WHEN_INTERIOR: Drop[] = [
  { startsWith: "- **DELIVERY GRATIS OBLIGATORIO" },
  { startsWith: "- PAGOS EN DELIVERY" },
  { startsWith: "- UBICACIÓN EN DELIVERY" },
];

const DROP_SECTIONS_WHEN_INTERIOR = ["## Reglas de horarios de delivery y MotoBolt"];

/**
 * Quita del prompt las reglas de la zona que NO aplica (p. ej. encomienda si el cliente es de
 * San Lorenzo, o delivery/MotoBolt si es del interior). Solo recorta cuando la zona es clara.
 */
export function pruneSystemPromptForZone(prompt: string, zone: ConversationZone): string {
  if (zone === "unknown") return prompt;
  const drops = zone === "daily" ? DROP_WHEN_DAILY : DROP_WHEN_INTERIOR;
  const dropSections = zone === "interior" ? DROP_SECTIONS_WHEN_INTERIOR : [];
  const lines = prompt.split(/\r?\n/);
  const out: string[] = [];
  let skipping: "bullet" | "section" | null = null;
  for (const line of lines) {
    if (skipping === "section") {
      if (line.startsWith("## ")) skipping = null;
      else continue;
    }
    if (skipping === "bullet") {
      if (/^\s+\S/.test(line) && !line.startsWith("- ")) continue;
      skipping = null;
    }
    if (dropSections.some((h) => line.startsWith(h))) {
      skipping = "section";
      continue;
    }
    if (drops.some((d) => line.startsWith(d.startsWith))) {
      skipping = "bullet";
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}
