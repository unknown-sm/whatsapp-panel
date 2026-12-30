import type { ReactNode } from "react";

const TOKEN_RE =
  /(https?:\/\/[^\s<]+|\*(?!\s)[^*\n]+?(?<!\s)\*|_(?!\s)[^_\n]+?(?<!\s)_|~(?!\s)[^~\n]+?(?<!\s)~)/g;

/**
 * Renderiza formato nativo de WhatsApp (*negrita*, _cursiva_, ~tachado~)
 * y enlaces clicables de forma segura usando nodos React puros.
 */
export function renderWhatsAppText(text: string): ReactNode {
  if (!text) return null;
  const parts: ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;

  while ((match = TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    const key = `${match.index}-${token.length}`;
    if (token.startsWith("http://") || token.startsWith("https://")) {
      const cleanUrl = token.replace(/[),.;!?]+$/, "");
      const trailing = token.slice(cleanUrl.length);
      parts.push(
        <a
          key={key}
          href={cleanUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="underline break-all hover:opacity-80"
        >
          {cleanUrl}
        </a>,
      );
      if (trailing) parts.push(trailing);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <strong key={key} className="font-semibold">
          {token.slice(1, -1)}
        </strong>,
      );
    } else if (token.startsWith("_") && token.endsWith("_")) {
      parts.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith("~") && token.endsWith("~")) {
      parts.push(
        <del key={key} className="line-through">
          {token.slice(1, -1)}
        </del>,
      );
    } else {
      parts.push(token);
    }
    lastIdx = TOKEN_RE.lastIndex;
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts.length > 0 ? parts : text;
}

export function cleanNotesForDelivery(notes?: string | null): string {
  const raw = String(notes || "").trim();
  if (!raw) return "";
  const cleaned = raw
    .replace(/Pedido\s+confirmado\s+con\s+GPS\s*(?:\([^)]*\))?\.?\s*/gi, "")
    .replace(
      /Monto\s+(?:detectado|estimado\s+autom[aá]ticamente)\s+desde\s+el\s+chat\s*(?:\([^)]*\))?\s*(?:[—\-–]\s*verificar\s+antes\s+de\s+despachar)?\.?\s*/gi,
      "",
    )
    .replace(/Pedido\s+detectado\s+por\s+IA[^\n]*?(?:\.(?=\s|$)|\n|$)\s*/gi, "")
    .replace(/Pedido\s+confirmado\s*(?:\([^)]*\)\s*)*(?::[^\n]*?(?:\.(?=\s|$)|\n|$))?\s*/gi, "")
    .replace(/Pedido\s+con\s+GPS\s+detectado\s+desde\s+el\s+chat\.?\s*/gi, "")
    .replace(/Cliente\s+envi[oó]\s+(?:ubicaci[oó]n\s+)?GPS[^\n]*?(?:\.(?=\s|$)|\n|$)\s*/gi, "")
    .replace(/Revisar\s+chat\s+para\s+confirmar\s+producto\s+y\s+monto\.?\s*/gi, "")
    .replace(/Ubicaci[oó]n\s*:[^\n]*?(?:\.(?=\s|$)|\n|$)\s*/gi, "")
    .replace(/Ciudad\s*:[^\n]*?(?:\.(?=\s|$)|\n|$)\s*/gi, "")
    .replace(/^[\s\-—–•:.,;)]+|[\s\-—–•:.,;]+$/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return cleaned;
}

export function buildDeliveryDispatchText(params: {
  orderCode?: string | null;
  clientName?: string | null;
  phone?: string | null;
  city?: string | null;
  summary?: string | null;
  value?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  address?: string | null;
  locationName?: string | null;
  notes?: string | null;
}): string {
  const digits = (params.phone || "").replace(/\D/g, "");
  const mapsUrl =
    params.latitude !== null &&
    params.latitude !== undefined &&
    params.longitude !== null &&
    params.longitude !== undefined &&
    Number.isFinite(params.latitude) &&
    Number.isFinite(params.longitude)
      ? `https://www.google.com/maps?q=${params.latitude},${params.longitude}`
      : null;

  const header = params.orderCode?.trim()
    ? `📦 *PEDIDO PARA REPARTO — ${params.orderCode.trim()}*`
    : "📦 *PEDIDO PARA REPARTO*";

  const blocks: string[] = [header];

  const clientLines = [
    `👤 *${(params.clientName || "").trim() || (digits ? `+${digits}` : "Cliente")}*`,
  ];
  if (digits) clientLines.push(`📱 +${digits}`);
  if (params.city?.trim()) clientLines.push(`🏙️ Ciudad: ${params.city.trim()}`);
  blocks.push(clientLines.join("\n"));

  const orderLines: string[] = [];
  if (params.summary?.trim()) orderLines.push(`🛒 ${params.summary.trim()}`);
  if (typeof params.value === "number" && Number.isFinite(params.value) && params.value > 0) {
    orderLines.push(`💰 *Cobrar: Gs. ${Math.round(params.value).toLocaleString("es-PY")}*`);
  }
  if (orderLines.length > 0) blocks.push(orderLines.join("\n"));

  const locLines: string[] = [];
  if (mapsUrl) {
    locLines.push(`📍 ${mapsUrl}`);
  }
  const addressText = (params.address || "").trim();
  const refText = (params.locationName || "").trim();
  const hasDistinctRef =
    Boolean(refText) &&
    (!addressText || refText.toLowerCase() !== addressText.toLowerCase());
  const cityNorm = (params.city || "").trim().toLowerCase();
  const showAddress = Boolean(addressText) && (!cityNorm || addressText.toLowerCase() !== cityNorm);
  if (showAddress) {
    locLines.push(`🏠 Dirección: ${addressText}`);
  }
  if (hasDistinctRef) {
    locLines.push(`🧭 Referencia: ${refText}`);
  }
  if (!mapsUrl && !showAddress && !hasDistinctRef) {
    locLines.push("📍 Ubicación: Pendiente de pin GPS");
  }
  blocks.push(locLines.join("\n"));

  const cleanedNote = cleanNotesForDelivery(params.notes);
  if (cleanedNote) {
    blocks.push(`📝 Nota: ${cleanedNote}`);
  }

  return blocks.join("\n\n");
}
