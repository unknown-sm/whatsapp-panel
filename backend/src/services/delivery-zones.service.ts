import prisma from "../lib/prisma";

export interface DeliveryZonesConfig {
  groupedCities: string[];
  groupedDefaultDay: string;
  confirmCities: string[];
}

export const DEFAULT_DELIVERY_ZONES_CONFIG: DeliveryZonesConfig = {
  groupedCities: ["Ypané", "Areguá", "Itauguá"],
  groupedDefaultDay: "sábados",
  confirmCities: ["Limpio"],
};

const SETTING_PREFIX = "delivery_zones_";

const CITY_ALIASES: Record<string, string[]> = {
  itaugua: ["itaugua", "itagua"],
  ypane: ["ypane"],
  aregua: ["aregua"],
  limpio: ["limpio"],
};

const DAILY_ZONE_CITY_RE =
  /\b(?:asuncion|luque|san\s+lorenzo|fernando\s+de\s+la\s+mora|lambare|mariano\s+roque\s+alonso|villa\s+elisa|nemby|capiata|j\.?\s*augusto\s+saldivar|julian\s+augusto\s+saldivar|augusto\s+saldivar|j\.?\s*a\.?\s*saldivar|san\s+antonio)\b/i;

/** Barrios inequívocos de Asunción y Gran Asunción (zona de delivery diario). No incluir nombres ambiguos que existen en varias ciudades (ej. Villa Alegre, San Miguel, Fátima, Centro). */
export const DAILY_ZONE_BARRIOS: string[] = [
  "sajonia", "villa morra", "carmelitas", "recoleta", "barrio obrero", "barrio jara",
  "zeballos cue", "loma pyta", "botanico", "trinidad", "mburucuya", "mburicao",
  "tacumbu", "pettirossi", "ciudad nueva", "pinoza", "las lomas", "manora",
  "villa aurelia", "san pablo", "hipodromo", "vista alegre", "reducto", "barcequillo",
  "tayazuape", "callei", "calle i", "laurelty", "mora cue", "isla bogado",
  "makai", "maka i", "tres bocas", "villa bonita", "valle apua", "valle ybate",
  "arroyo seco", "rojas canada", "posta ybycua", "aldana canada", "piquete cue",
  "surubii", "surubi i",
];

/** Catálogo de ciudades, distritos y departamentos del interior de Paraguay (encomienda). */
export const PARAGUAY_INTERIOR_CITIES: string[] = [
  "ciudad del este", "cde", "hernandarias", "presidente franco", "minga guazu",
  "santa rita", "juan leon mallorquin", "juan emilio o leary", "oleary", "san alberto",
  "santa fe del parana", "minga pora", "itakyry", "los cedrales", "naranjal", "tavapy",
  "nacunday", "san cristobal", "encarnacion", "cambyreta", "capitan miranda", "hohenau",
  "obligado", "bella vista", "fram", "coronel bogado", "carmen del parana", "natalio",
  "edelira", "maria auxiliadora", "tomas romero pereira", "san pedro del parana",
  "mayor otano", "yatytay", "general artigas", "itapua", "coronel oviedo", "caaguazu",
  "juan eulogio estigarribia", "eulogio estigarribia", "campo 9", "repatriacion",
  "san jose de los arroyos", "carayao", "cecilio baez", "juan manuel frutos", "pastoreo",
  "yhu", "vaqueria", "villarrica", "guaira", "independencia", "colonia independencia",
  "paso yobai", "mauricio jose troche", "coronel martinez", "iturbe", "borja", "caazapa",
  "san juan nepomuceno", "yuty", "abai", "buena vista", "maciel", "concepcion", "horqueta",
  "loreto", "yby yau", "san pedro", "san estanislao", "santani", "santa rosa del aguaray",
  "liberacion", "guayaibi", "capiibary", "chore", "general aquino", "itacurubi del rosario",
  "cordillera", "caacupe", "piribebuy", "eusebio ayala", "tobati", "altos", "san bernardino",
  "atyra", "emboscada", "arroyos y esteros", "caraguatay", "isla pucu",
  "itacurubi de la cordillera", "santa elena", "valenzuela", "misiones", "san juan bautista",
  "san ignacio", "ayolas", "santa rosa misiones", "santa maria", "santiago", "villa florida",
  "paraguari", "carapegua", "quiindy", "yaguaron", "pirayu", "acahay", "caapucu", "escobar",
  "la colmena", "mbuyapey", "quyquyho", "sapucai", "tebicuarymi", "ybycui", "ybytymi",
  "guarambare", "villeta", "ita", "ypacarai", "nueva italia", "neembucu", "pilar", "alberdi",
  "humaita", "paso de patria", "general diaz", "amambay", "pedro juan caballero",
  "pedro juan", "pjc", "bella vista norte", "capitan bado", "zanja pyta", "canindeyu",
  "salto del guaira", "curuguaty", "katuete", "la paloma", "puente kyjha", "corpus christi",
  "ypejhu", "villa ygatimi", "presidente hayes", "villa hayes", "benjamin aceval", "nanawa",
  "jose falcon", "pozo colorado", "boqueron", "filadelfia", "loma plata", "neuland",
  "mariscal estigarribia", "alto paraguay", "fuerte olimpo", "bahia negra", "puerto casado",
  "carmelo peralta", "alto parana", "chaco", "lolita",
];

const INTERIOR_HINT_RE =
  /\b(?:encomienda|interior|agencia|transportadora|tsi|nsa|la\s+santaniana|multienvio|multi\s+envio|rysa)\b/i;

function normalizeForBoundaryMatch(text: string): string {
  return normalizeCityText(text).replace(/[.'’]/g, " ").replace(/\s+/g, " ").trim();
}

function matchExactWordTerm(normalized: string, terms: string[]): string | null {
  if (!normalized) return null;
  for (const term of terms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i");
    if (re.test(normalized)) return term;
  }
  return null;
}

export function matchesDailyDeliveryBarrio(text: string): string | null {
  return matchExactWordTerm(normalizeForBoundaryMatch(text), DAILY_ZONE_BARRIOS);
}

export function matchesInteriorParaguayCity(text: string): string | null {
  const norm = normalizeForBoundaryMatch(text);
  if (!norm) return null;
  const cityHit = matchExactWordTerm(norm, PARAGUAY_INTERIOR_CITIES);
  if (cityHit) return cityHit;
  const kwMatch = norm.match(INTERIOR_HINT_RE);
  return kwMatch ? kwMatch[0] : null;
}

const PARAGUAY_CITY_LABELS: Array<{ label: string; patterns: string[] }> = [
  { label: "Fernando de la Mora", patterns: ["fernando de la mora"] },
  { label: "Mariano Roque Alonso", patterns: ["mariano roque alonso"] },
  {
    label: "J. Augusto Saldívar",
    patterns: ["j augusto saldivar", "julian augusto saldivar", "augusto saldivar", "j a saldivar"],
  },
  { label: "Pedro Juan Caballero", patterns: ["pedro juan caballero", "pedro juan", "pjc"] },
  { label: "Salto del Guairá", patterns: ["salto del guaira"] },
  { label: "Ciudad del Este", patterns: ["ciudad del este", "cde"] },
  { label: "Coronel Oviedo", patterns: ["coronel oviedo"] },
  { label: "Presidente Franco", patterns: ["presidente franco"] },
  { label: "San Juan Bautista", patterns: ["san juan bautista"] },
  { label: "María Auxiliadora", patterns: ["maria auxiliadora"] },
  { label: "Benjamín Aceval", patterns: ["benjamin aceval"] },
  { label: "San Bernardino", patterns: ["san bernardino"] },
  { label: "Minga Guazú", patterns: ["minga guazu"] },
  { label: "Eusebio Ayala", patterns: ["eusebio ayala"] },
  { label: "San Antonio", patterns: ["san antonio"] },
  { label: "San Lorenzo", patterns: ["san lorenzo"] },
  { label: "Villa Elisa", patterns: ["villa elisa"] },
  { label: "Villa Hayes", patterns: ["villa hayes"] },
  { label: "Nueva Italia", patterns: ["nueva italia"] },
  { label: "San Ignacio", patterns: ["san ignacio"] },
  { label: "Santa Rita", patterns: ["santa rita"] },
  { label: "Loma Plata", patterns: ["loma plata"] },
  { label: "San Pedro", patterns: ["san pedro"] },
  { label: "Asunción", patterns: ["asuncion"] },
  { label: "Hernandarias", patterns: ["hernandarias"] },
  { label: "Encarnación", patterns: ["encarnacion"] },
  { label: "Concepción", patterns: ["concepcion"] },
  { label: "Guarambaré", patterns: ["guarambare"] },
  { label: "Villarrica", patterns: ["villarrica"] },
  { label: "Carapeguá", patterns: ["carapegua"] },
  { label: "Emboscada", patterns: ["emboscada"] },
  { label: "Filadelfia", patterns: ["filadelfia"] },
  { label: "Piribebuy", patterns: ["piribebuy"] },
  { label: "Paraguarí", patterns: ["paraguari"] },
  { label: "Curuguaty", patterns: ["curuguaty"] },
  { label: "Ypacaraí", patterns: ["ypacarai"] },
  { label: "Caaguazú", patterns: ["caaguazu"] },
  { label: "Campo 9", patterns: ["campo 9"] },
  { label: "Horqueta", patterns: ["horqueta"] },
  { label: "Itauguá", patterns: ["itaugua", "itagua"] },
  { label: "Lambaré", patterns: ["lambare"] },
  { label: "Capiatá", patterns: ["capiata"] },
  { label: "Caacupé", patterns: ["caacupe"] },
  { label: "Caazapá", patterns: ["caazapa"] },
  { label: "Villeta", patterns: ["villeta"] },
  { label: "Santaní", patterns: ["santani", "san estanislao"] },
  { label: "Tobatí", patterns: ["tobati"] },
  { label: "Limpio", patterns: ["limpio"] },
  { label: "Areguá", patterns: ["aregua"] },
  { label: "Ayolas", patterns: ["ayolas"] },
  { label: "Luque", patterns: ["luque"] },
  { label: "Ñemby", patterns: ["nemby"] },
  { label: "Ypané", patterns: ["ypane"] },
  { label: "Pilar", patterns: ["pilar"] },
  { label: "Altos", patterns: ["altos"] },
  { label: "Yaguarón", patterns: ["yaguaron"] },
  { label: "Quiindy", patterns: ["quiindy"] },
  { label: "Hohenau", patterns: ["hohenau"] },
  { label: "Obligado", patterns: ["obligado"] },
  { label: "Fram", patterns: ["fram"] },
  { label: "Coronel Bogado", patterns: ["coronel bogado"] },
  { label: "Itá", patterns: ["ita"] },
];

export function detectParaguayCityLabel(text: string): string | null {
  const norm = normalizeForBoundaryMatch(text);
  if (!norm) return null;
  for (const entry of PARAGUAY_CITY_LABELS) {
    for (const pat of entry.patterns) {
      const escaped = pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i");
      if (re.test(norm)) return entry.label;
    }
  }
  return null;
}

const reverseGeocodeCityCache = new Map<string, string | null>();

export async function reverseGeocodeParaguayCity(
  latitude: number,
  longitude: number,
): Promise<string | null> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const key = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  if (reverseGeocodeCityCache.has(key)) {
    return reverseGeocodeCityCache.get(key) ?? null;
  }
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(latitude),
    )}&lon=${encodeURIComponent(String(longitude))}&zoom=12&accept-language=es`;
    const res = await fetch(url, {
      headers: { "User-Agent": "SeivaCRM/1.0" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      reverseGeocodeCityCache.set(key, null);
      return null;
    }
    const data: any = await res.json();
    const addr = data?.address || {};
    const candidates = [
      addr.city,
      addr.town,
      addr.municipality,
      addr.village,
      addr.county,
      data?.display_name,
    ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);
    for (const c of candidates) {
      const hit = detectParaguayCityLabel(c);
      if (hit) {
        reverseGeocodeCityCache.set(key, hit);
        return hit;
      }
    }
    const countryCode = String(addr.country_code || "").toLowerCase();
    const fallback =
      countryCode === "py"
        ? (addr.city || addr.town || addr.municipality || "").trim()
        : "";
    const resolved = fallback ? fallback.slice(0, 40) : null;
    reverseGeocodeCityCache.set(key, resolved);
    return resolved;
  } catch {
    reverseGeocodeCityCache.set(key, null);
    return null;
  }
}

export function normalizeCityText(text: string): string {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function parseCityListInput(raw: string | string[] | undefined): string[] {
  const parts = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[\n,;]+/)
      : [];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const clean = String(part || "").trim();
    const norm = normalizeCityText(clean);
    if (!clean || !norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(clean);
    if (out.length >= 40) break;
  }
  return out;
}

function expandAliases(city: string): string[] {
  const norm = normalizeCityText(city);
  if (!norm) return [];
  const aliases = CITY_ALIASES[norm];
  return aliases ? Array.from(new Set([norm, ...aliases])) : [norm];
}

function findLastAliasMatch(
  normalizedText: string,
  cities: string[],
): { matchedCity: string; index: number } | null {
  let best: { matchedCity: string; index: number } | null = null;
  for (const city of cities) {
    for (const term of expandAliases(city)) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`\\b${escaped}\\b`, "gi");
      let match: RegExpExecArray | null;
      while ((match = re.exec(normalizedText)) !== null) {
        if (!best || match.index >= best.index) {
          best = { matchedCity: city, index: match.index };
        }
      }
    }
  }
  return best;
}

export function matchDeliveryZone(
  text: string,
  config: DeliveryZonesConfig = DEFAULT_DELIVERY_ZONES_CONFIG,
): { zone: "grouped" | "confirm" | null; matchedCity?: string } {
  const norm = normalizeCityText(text);
  if (!norm) return { zone: null };

  const groupedHit = findLastAliasMatch(norm, config.groupedCities || []);
  const confirmHit = findLastAliasMatch(norm, config.confirmCities || []);

  if (!groupedHit && !confirmHit) return { zone: null };
  if (groupedHit && !confirmHit) return { zone: "grouped", matchedCity: groupedHit.matchedCity };
  if (confirmHit && !groupedHit) return { zone: "confirm", matchedCity: confirmHit.matchedCity };
  return groupedHit!.index >= confirmHit!.index
    ? { zone: "grouped", matchedCity: groupedHit!.matchedCity }
    : { zone: "confirm", matchedCity: confirmHit!.matchedCity };
}

export function detectConversationDeliveryZone(
  messages: { role: string; content: string }[],
  config: DeliveryZonesConfig = DEFAULT_DELIVERY_ZONES_CONFIG,
): { zone: "grouped" | "confirm" | null; matchedCity?: string } {
  const userMsgs = messages.filter((m) => m.role === "user" && m.content?.trim());
  for (let i = userMsgs.length - 1; i >= 0; i -= 1) {
    const raw = userMsgs[i].content;
    const hit = matchDeliveryZone(raw, config);
    const dailyHit = DAILY_ZONE_CITY_RE.test(normalizeCityText(raw));
    if (hit.zone && !dailyHit) {
      return hit;
    }
    if (dailyHit && !hit.zone) {
      return { zone: null };
    }
    if (hit.zone && dailyHit) {
      const norm = normalizeCityText(raw);
      const dailyMatch = norm.match(DAILY_ZONE_CITY_RE);
      const dailyIdx = dailyMatch?.index ?? -1;
      const groupedHit = findLastAliasMatch(norm, config.groupedCities || []);
      const confirmHit = findLastAliasMatch(norm, config.confirmCities || []);
      const zoneIdx = Math.max(groupedHit?.index ?? -1, confirmHit?.index ?? -1);
      if (dailyIdx > zoneIdx) {
        return { zone: null };
      }
      return hit;
    }
  }
  return { zone: null };
}

export function formatDeliveryZonesPrompt(
  config: DeliveryZonesConfig = DEFAULT_DELIVERY_ZONES_CONFIG,
): string {
  const grouped = (config.groupedCities || []).join(", ");
  const confirm = (config.confirmCities || []).join(", ");
  const defaultDay = (config.groupedDefaultDay || "sábados").trim();

  if (!grouped && !confirm) return "";

  const lines: string[] = [
    "## Zonas alejadas y reglas especiales de cobertura (OBLIGATORIO)",
  ];

  if (grouped) {
    lines.push(
      `- **Zona alejada con ruta agrupada (${grouped}):** SÍ llevamos con delivery gratis (en pedidos desde 150.000 Gs. o productos con promo incluida) y pago al recibir, pero como son zonas más alejadas agrupamos varios pedidos antes de salir. NUNCA prometas entrega "hoy por la tarde" ni "mañana por la tarde" para estas ciudades.`,
      `  * Explica con claridad y tono positivo: *"¡Sí llegamos a [ciudad] con delivery y pagás al recibir! Como es una zona más alejada, coordinamos el día de entrega agrupando pedidos hacia allá (normalmente vamos los ${defaultDay}, o antes si se juntan varios pedidos en la zona)."*`,
      `  * Cierra igual el pedido completo: en el Resumen de tu pedido poné *"Entrega: día a confirmar según ruta (habitualmente ${defaultDay} o antes si se juntan pedidos)"*, pedí la confirmación y luego la ubicación GPS como siempre.`,
      `  * Si el cliente dice que lo necesita urgente hoy sí o sí, ofrécele recibir en otra dirección de trabajo/familiar dentro de la zona diaria (sin transferir antes) o avisá que una vendedora revisa si hay salida/MotoBolt con [[DERIVAR_HUMANO]].`,
    );
  }

  if (confirm) {
    lines.push(
      `- **Zona sujeta a disponibilidad (${confirm}):** En esta ciudad la cobertura de delivery es variable según la ruta de la semana. NUNCA prometas delivery gratis ni asegures día de salida.`,
      `  * Explica amablemente que para esa ciudad el delivery depende de la ruta disponible de la semana y **preguntá primero** si cuenta con otra dirección más céntrica donde recibir (por ejemplo trabajo o casa de un familiar en Mariano Roque Alonso, Luque o Asunción, aclarando que puede dejar a alguien encargado y pagar al recibir sin transferir antes).`,
      `  * Si confirma que solo puede recibir en ${confirm}, anotá producto, cantidad y nombre y apellido del cliente, avisa que una vendedora le confirmará la cobertura, costo o envío alternativo y cierra con [[DERIVAR_HUMANO]].`,
    );
  }

  return lines.join("\n");
}

export function buildDeliveryZoneStateGuard(
  messages: { role: string; content: string }[],
  config: DeliveryZonesConfig = DEFAULT_DELIVERY_ZONES_CONFIG,
): string[] {
  const detected = detectConversationDeliveryZone(messages, config);
  if (!detected.zone || !detected.matchedCity) return [];

  const defaultDay = (config.groupedDefaultDay || "sábados").trim();
  if (detected.zone === "grouped") {
    return [
      `- El cliente indicó zona alejada con ruta agrupada (*${detected.matchedCity}*): PROHIBIDO prometer que el delivery sale "hoy por la tarde" o "mañana por la tarde". Aclara amablemente que se entrega agrupando pedidos de la zona (habitualmente los *${defaultDay}*, o antes si se juntan varios pedidos), toma igual el Resumen de tu pedido con *"Entrega: a confirmar según ruta (${defaultDay} o antes si se juntan pedidos)"* y pide la ubicación GPS al confirmar.`,
    ];
  }

  return [
    `- El cliente indicó zona sujeta a disponibilidad (*${detected.matchedCity}*): PROHIBIDO prometer delivery gratis o fecha segura de entrega en esa ciudad. Aclara que la llegada depende de la ruta de la semana y preguntale primero si tiene otra dirección más céntrica (ej. trabajo o familiar en Mariano Roque Alonso, Luque o Asunción, aclarando que NO hace falta transferir antes). Si solo puede recibir en ${detected.matchedCity}, anota producto, cantidad y nombre y apellido y deriva con [[DERIVAR_HUMANO]] para confirmar cobertura o alternativa.`,
  ];
}

function settingKey(orgId?: string | null): string {
  return `${SETTING_PREFIX}${orgId || "default"}`;
}

function normalizeConfig(raw: any): DeliveryZonesConfig {
  const groupedCities =
    raw && Array.isArray(raw.groupedCities)
      ? parseCityListInput(raw.groupedCities)
      : raw && typeof raw.groupedCities === "string"
        ? parseCityListInput(raw.groupedCities)
        : [...DEFAULT_DELIVERY_ZONES_CONFIG.groupedCities];

  const confirmCities =
    raw && Array.isArray(raw.confirmCities)
      ? parseCityListInput(raw.confirmCities)
      : raw && typeof raw.confirmCities === "string"
        ? parseCityListInput(raw.confirmCities)
        : [...DEFAULT_DELIVERY_ZONES_CONFIG.confirmCities];

  const groupedDefaultDay =
    typeof raw?.groupedDefaultDay === "string" && raw.groupedDefaultDay.trim()
      ? raw.groupedDefaultDay.trim().slice(0, 40)
      : DEFAULT_DELIVERY_ZONES_CONFIG.groupedDefaultDay;

  return { groupedCities, groupedDefaultDay, confirmCities };
}

export async function getDeliveryZonesConfig(orgId?: string | null): Promise<DeliveryZonesConfig> {
  const row = await prisma.setting.findUnique({ where: { key: settingKey(orgId) } }).catch(() => null);
  if (!row?.value) {
    return {
      groupedCities: [...DEFAULT_DELIVERY_ZONES_CONFIG.groupedCities],
      groupedDefaultDay: DEFAULT_DELIVERY_ZONES_CONFIG.groupedDefaultDay,
      confirmCities: [...DEFAULT_DELIVERY_ZONES_CONFIG.confirmCities],
    };
  }
  try {
    return normalizeConfig(JSON.parse(row.value));
  } catch {
    return {
      groupedCities: [...DEFAULT_DELIVERY_ZONES_CONFIG.groupedCities],
      groupedDefaultDay: DEFAULT_DELIVERY_ZONES_CONFIG.groupedDefaultDay,
      confirmCities: [...DEFAULT_DELIVERY_ZONES_CONFIG.confirmCities],
    };
  }
}

export async function saveDeliveryZonesConfig(
  orgId: string | undefined,
  input: { groupedCities?: string[] | string; groupedDefaultDay?: string; confirmCities?: string[] | string },
): Promise<DeliveryZonesConfig> {
  const current = await getDeliveryZonesConfig(orgId);
  const next = normalizeConfig({
    groupedCities: input.groupedCities !== undefined ? input.groupedCities : current.groupedCities,
    groupedDefaultDay:
      input.groupedDefaultDay !== undefined ? input.groupedDefaultDay : current.groupedDefaultDay,
    confirmCities: input.confirmCities !== undefined ? input.confirmCities : current.confirmCities,
  });
  const key = settingKey(orgId);
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  });
  return next;
}
