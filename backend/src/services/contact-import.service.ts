import { isGenericOrEmojiContactName } from "./bot-response.service";

export interface ParsedContactEntry {
  phone: string;
  name: string;
}

export function normalizeParaguayPhone(raw?: string | null): string | null {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return null;
  // Paraguay móviles locales: 0985xxxxxx (10 dígitos) -> 595985xxxxxx
  if (/^09\d{8}$/.test(digits)) {
    return `595${digits.slice(1)}`;
  }
  // Paraguay móvil sin 0 inicial: 985xxxxxx (9 dígitos) -> 595985xxxxxx
  if (/^9\d{8}$/.test(digits)) {
    return `595${digits}`;
  }
  // Paraguay sin prefijo internacional con 00595...
  if (/^00\d{8,15}$/.test(digits)) {
    return digits.slice(2);
  }
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

function decodeQuotedPrintableUtf8(raw: string): string {
  const unfolded = raw.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i += 1) {
    if (unfolded[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(unfolded[i], "utf8"));
    }
  }
  return Buffer.from(bytes).toString("utf8").trim();
}

function parseVcfContacts(content: string): ParsedContactEntry[] {
  const unfolded = content.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const cards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const out: ParsedContactEntry[] = [];

  for (const card of cards) {
    const lines = card.split(/\r?\n/);
    let name = "";
    const phones: string[] = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(":");
      if (colonIdx === -1) continue;
      const meta = line.slice(0, colonIdx).toUpperCase();
      const val = line.slice(colonIdx + 1).trim();
      const isQp = meta.includes("QUOTED-PRINTABLE");

      if (/^FN(?:;|$)/.test(meta) && val) {
        name = isQp ? decodeQuotedPrintableUtf8(val) : val;
      } else if (!name && /^N(?:;|$)/.test(meta) && val) {
        const decoded = isQp ? decodeQuotedPrintableUtf8(val) : val;
        const parts = decoded
          .split(";")
          .map((p) => p.trim())
          .filter(Boolean);
        // N:Apellido;Nombre;SegundoNombre;...
        if (parts.length >= 2) {
          name = `${parts[1]} ${parts[0]}`.trim();
        } else if (parts[0]) {
          name = parts[0];
        }
      } else if (/^(?:ITEM\d+\.)?TEL(?:;|$)/.test(meta) && val) {
        const norm = normalizeParaguayPhone(val);
        if (norm) phones.push(norm);
      }
    }

    const cleanName = name.replace(/\\([,;:\\])/g, "$1").trim();
    if (!cleanName || isGenericOrEmojiContactName(cleanName)) continue;
    for (const phone of phones) {
      out.push({ phone, name: cleanName });
    }
  }
  return out;
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const cols: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cols.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseCsvContacts(content: string): ParsedContactEntry[] {
  const lines = content
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (!lines.length) return [];

  const firstLine = lines[0];
  const delimiter =
    (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0) ? ";" : ",";
  const headerCols = parseCsvLine(firstLine, delimiter).map((h) => h.toLowerCase());

  const phoneIdx = headerCols.findIndex((h) =>
    /(?:phone|tel[eé]fono|celular|m[oó]vil|whatsapp|n[uú]mero)/.test(h),
  );
  const fullNameIdx = headerCols.findIndex((h) => h === "name" || h === "nombre" || h === "full name" || h === "nombre completo");
  const firstNameIdx = headerCols.findIndex((h) => h === "first name" || h === "given name" || h === "nombre de pila");
  const lastNameIdx = headerCols.findIndex((h) => h === "last name" || h === "family name" || h === "apellido");

  const hasHeader = phoneIdx !== -1 || fullNameIdx !== -1 || firstNameIdx !== -1;
  const startRow = hasHeader ? 1 : 0;
  const out: ParsedContactEntry[] = [];

  for (let i = startRow; i < lines.length; i += 1) {
    const rowDelimiter =
      (lines[i].match(/;/g)?.length || 0) > (lines[i].match(/,/g)?.length || 0) ? ";" : ",";
    const cols = parseCsvLine(lines[i], hasHeader ? delimiter : rowDelimiter);
    if (!cols.length) continue;

    let phone: string | null = null;
    let name = "";

    if (hasHeader && phoneIdx !== -1) {
      const rawPhoneField = cols[phoneIdx] || "";
      for (const candidate of rawPhoneField.split(/[/:|]+/)) {
        const norm = normalizeParaguayPhone(candidate);
        if (norm) {
          phone = norm;
          break;
        }
      }
      if (fullNameIdx !== -1 && cols[fullNameIdx]) {
        name = cols[fullNameIdx];
      } else {
        name = [
          firstNameIdx !== -1 ? cols[firstNameIdx] : "",
          lastNameIdx !== -1 ? cols[lastNameIdx] : "",
        ]
          .filter(Boolean)
          .join(" ");
      }
    } else if (cols.length >= 2) {
      const p0 = normalizeParaguayPhone(cols[0]);
      const p1 = normalizeParaguayPhone(cols[1]);
      if (p0 && !p1) {
        phone = p0;
        name = cols[1];
      } else if (p1) {
        phone = p1;
        name = cols[0];
      }
    }

    const cleanName = name.trim();
    if (phone && cleanName && !isGenericOrEmojiContactName(cleanName)) {
      out.push({ phone, name: cleanName });
    }
  }
  return out;
}

export function parseContactsText(content: string): ParsedContactEntry[] {
  const raw = String(content || "");
  if (!raw.trim()) return [];

  const entries = /BEGIN:VCARD/i.test(raw) ? parseVcfContacts(raw) : parseCsvContacts(raw);
  const byPhone = new Map<string, ParsedContactEntry>();
  for (const entry of entries) {
    const existing = byPhone.get(entry.phone);
    if (!existing || entry.name.length > existing.name.length) {
      byPhone.set(entry.phone, entry);
    }
  }
  return Array.from(byPhone.values());
}
