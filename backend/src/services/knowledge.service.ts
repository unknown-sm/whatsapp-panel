import prisma from "../lib/prisma";
import path from "path";
import fs from "fs/promises";
import dns from "dns/promises";
import net from "net";
import pdfParse from "pdf-parse";

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().startsWith("::ffff:") ? ip.slice(7) : ip;
  if (net.isIPv4(normalized)) {
    const [a, b] = normalized.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (net.isIPv6(normalized)) {
    const clean = normalized.split("%")[0];
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // link-local
    }
    return false;
  }
  return true;
}

/** Valida que la URL sea pública (anti-SSRF contra red interna y metadata). */
export async function assertSafePublicUrl(
  rawUrl: string,
  lookup: (host: string) => Promise<{ address: string }[]> = (host) => dns.lookup(host, { all: true }),
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`);
  } catch {
    throw new Error("URL invalida");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("URL invalida");

  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("URL interna no permitida");
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) throw new Error("IP privada o reservada no permitida");
    return parsed;
  }
  let records: { address: string }[];
  try {
    records = await lookup(host);
  } catch {
    throw new Error("No se pudo resolver el dominio de la URL");
  }
  if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error("URL resuelve a una direccion privada no permitida");
  }
  return parsed;
}

// botId null = conocimiento global (todos los bots lo comparten)

export async function getBotKnowledge(botId: string | null) {
  // Lista el conocimiento del bot + el global, para que el editor muestre todo
  return prisma.botKnowledge.findMany({
    where: botId ? { OR: [{ botId }, { botId: null }] } : { botId: null },
    orderBy: { createdAt: "desc" },
  });
}

export async function addKnowledge(botId: string | null, file: Express.Multer.File) {
  const content = await extractText(file);
  return prisma.botKnowledge.create({
    data: {
      botId,
      filename: file.originalname,
      mimeType: file.mimetype,
      content: content.slice(0, 50000),
      size: file.size,
    },
  });
}

/** Importa una pagina web como conocimiento: baja el HTML y extrae el texto. */
export async function addKnowledgeFromUrl(botId: string | null, url: string) {
  let currentUrl = await assertSafePublicUrl(url);
  let res: globalThis.Response | null = null;

  for (let hop = 0; hop < 4; hop++) {
    res = await fetch(currentUrl.toString(), {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; SeivaCRM-Bot/1.0)" },
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) break;
      currentUrl = await assertSafePublicUrl(new URL(location, currentUrl).toString());
      continue;
    }
    break;
  }

  if (!res || !res.ok) throw new Error(`La pagina respondio ${res?.status ?? "error"}`);
  const parsed = currentUrl;
  const html = await res.text();
  const content = buildWebKnowledge(html, parsed);

  return prisma.botKnowledge.create({
    data: {
      botId,
      filename: parsed.hostname + (parsed.pathname === "/" ? "" : parsed.pathname),
      mimeType: "text/html",
      content,
      size: Buffer.byteLength(content, "utf8"),
    },
  });
}

type WebProduct = { name: string; url: string; image: string | null };

function publicUrl(candidate: unknown, pageUrl: URL): string | null {
  if (typeof candidate !== "string" || !candidate.trim()) return null;
  try {
    const url = new URL(candidate.replace(/&amp;/g, "&"), pageUrl);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Extrae la ficha e imagen principal declaradas por el propio sitio (JSON-LD). */
function extractWebProduct(html: string, pageUrl: URL): WebProduct | null {
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(match[1]);
      const nodes = Array.isArray(parsed) ? parsed : [parsed];
      const product = nodes.flatMap((node) => Array.isArray(node?.["@graph"]) ? node["@graph"] : [node])
        .find((node) => {
          const type = node?.["@type"];
          return type === "Product" || (Array.isArray(type) && type.includes("Product"));
        });
      if (!product || typeof product.name !== "string" || !product.name.trim()) continue;
      const rawImages = Array.isArray(product.image) ? product.image : [product.image];
      const image = rawImages.map((item: unknown) => {
        const value = typeof item === "object" && item !== null ? (item as { url?: unknown }).url : item;
        return publicUrl(value, pageUrl);
      }).find((url: string | null): url is string => !!url) || null;
      return {
        name: product.name.trim(),
        url: publicUrl(product.url, pageUrl) || pageUrl.toString(),
        image,
      };
    } catch {
      // Un bloque JSON-LD inválido no debe impedir importar el resto de la página.
    }
  }
  return null;
}

/** Conserva el origen y relaciona cada producto con su ficha e imagen pública. */
export function buildWebKnowledge(html: string, pageUrl: URL): string {
  const text = htmlToText(html);
  if (text.length < 50) throw new Error("No se pudo extraer texto util de la pagina");

  const extractedProduct = extractWebProduct(html, pageUrl);
  const candidates: string[] = [];
  // La imagen Open Graph está preparada para compartir y tiene prioridad sobre
  // las rutas históricas de JSON-LD, que en algunas fichas ya no existen.
  for (const match of html.matchAll(/<meta\b[^>]*(?:property|name)=["']og:image["'][^>]*>/gi)) {
    candidates.push(match[0].match(/\bcontent=["']([^"']+)["']/i)?.[1] || "");
  }
  if (extractedProduct?.image) candidates.push(extractedProduct.image);
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    candidates.push(match[0].match(/\b(?:src|data-src)=["']([^"']+)["']/i)?.[1] || "");
  }

  const images = [...new Set(candidates.map((candidate) => {
    const url = publicUrl(candidate, pageUrl);
    if (!url) return null;
    if (/logo|icon|favicon|sprite|placeholder/i.test(new URL(url).pathname)) return null;
    return url;
  }).filter((url): url is string => !!url))].slice(0, 30);
  const primaryImage = images[0] || null;

  const mediaContext = [
    `PAGINA_ORIGEN: ${pageUrl.toString()}`,
    ...(extractedProduct ? [
      `PRODUCTO: ${extractedProduct.name}`,
      `FICHA_PRODUCTO: ${extractedProduct.url}`,
      ...(primaryImage ? [`IMAGEN_PRODUCTO: ${primaryImage}`] : []),
    ] : []),
    ...(images.length ? ["IMAGENES_PRODUCTO:", ...images.map((url) => `- ${url}`)] : []),
  ].join("\n");
  return `${mediaContext}\n\n${text}`.slice(0, 50000);
}

export async function deleteKnowledge(id: string) {
  return prisma.botKnowledge.delete({ where: { id } });
}

export async function getKnowledgeContent(botId?: string | null): Promise<string> {
  const entries = await prisma.botKnowledge.findMany({
    where: botId ? { OR: [{ botId: null }, { botId }] } : { botId: null },
    orderBy: { createdAt: "desc" },
  });
  if (entries.length === 0) return "";
  return entries
    .map((k: { filename: string; content: string }) => `--- ${k.filename} ---\n${k.content}`)
    .join("\n\n");
}

async function extractText(file: Express.Multer.File): Promise<string> {
  const ext = path.extname(file.originalname).toLowerCase();
  try {
    if (ext === ".pdf") {
      const data = await pdfParse(file.buffer);
      return data.text;
    }
    if (ext === ".docx") {
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      return result.value;
    }
    if (ext === ".json") {
      const obj = JSON.parse(file.buffer.toString("utf-8"));
      return JSON.stringify(obj, null, 2);
    }
    return file.buffer.toString("utf-8");
  } catch (e) {
    console.error("Error extracting text from", file.originalname, e);
    return file.buffer.toString("utf-8").slice(0, 50000);
  }
}

/** HTML -> texto plano: saca scripts/estilos/tags y colapsa espacios. */
function htmlToText(html: string): string {
  let t = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|br|header|footer|nav)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  t = t
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
  return t
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l) => l.length > 0)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
