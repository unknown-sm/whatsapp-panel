import prisma from "../lib/prisma";

// ─── Playbooks CRUD ────────────────────────────────

export async function createPlaybook(data: {
  name: string;
  description?: string;
  methodology: string;
  stages: { order: number; name: string; prompt: string; questionType?: string; options?: string[] }[];
}) {
  return prisma.salesPlaybook.create({
    data: {
      name: data.name,
      description: data.description,
      methodology: data.methodology,
      stages: {
        create: data.stages.map((s) => ({
          order: s.order,
          name: s.name,
          prompt: s.prompt,
          questionType: s.questionType || "open",
          options: s.options || [],
        })),
      },
    },
    include: { stages: { orderBy: { order: "asc" } } },
  });
}

export async function getPlaybooks() {
  return prisma.salesPlaybook.findMany({
    include: {
      stages: { orderBy: { order: "asc" } },
      _count: { select: { abTests: true, abTestsB: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function getPlaybook(id: string) {
  return prisma.salesPlaybook.findUnique({
    where: { id },
    include: {
      stages: { orderBy: { order: "asc" } },
      abTests: { where: { status: "running" }, include: { assignments: true } },
    },
  });
}

export async function updatePlaybook(id: string, data: Partial<{ name: string; description: string; methodology: string; isActive: boolean; isDefault: boolean }>) {
  return prisma.salesPlaybook.update({ where: { id }, data });
}

export async function deletePlaybook(id: string) {
  return prisma.salesPlaybook.delete({ where: { id } });
}

export async function setDefaultPlaybook(id: string) {
  await prisma.salesPlaybook.updateMany({ data: { isDefault: false } });
  return prisma.salesPlaybook.update({ where: { id }, data: { isDefault: true } });
}

// ─── Stages CRUD ───────────────────────────────────

export async function updateStage(id: string, data: Partial<{ name: string; prompt: string; questionType: string; options: string[]; order: number }>) {
  return prisma.playbookStage.update({ where: { id }, data });
}

export async function deleteStage(id: string) {
  return prisma.playbookStage.delete({ where: { id } });
}

// ─── A/B Testing ───────────────────────────────────

export async function createABTest(data: {
  playbookAId: string;
  playbookBId: string;
  trafficSplit?: number;
  metric?: string;
}) {
  return prisma.playbookABTest.create({
    data: {
      playbookAId: data.playbookAId,
      playbookBId: data.playbookBId,
      trafficSplit: data.trafficSplit || 50,
      metric: data.metric || "conversion_rate",
      status: "running",
      startedAt: new Date(),
    },
    include: { playbookA: true, playbookB: true },
  });
}

export async function getABTests() {
  return prisma.playbookABTest.findMany({
    include: {
      playbookA: true,
      playbookB: true,
      _count: { select: { assignments: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function assignContactToTest(testId: string, contactId: string): Promise<"A" | "B"> {
  // Check if already assigned
  const existing = await prisma.playbookABTestAssignment.findFirst({
    where: { testId, contactId },
  });
  if (existing) return existing.variant as "A" | "B";

  const test = await prisma.playbookABTest.findUnique({ where: { id: testId } });
  if (!test || test.status !== "running") return "A";

  // Random assignment based on traffic split
  const variant = Math.random() * 100 < test.trafficSplit ? "A" : "B";

  await prisma.playbookABTestAssignment.create({
    data: { testId, contactId, variant },
  });

  return variant;
}

export async function markConversion(testId: string, contactId: string, value?: number) {
  const assignment = await prisma.playbookABTestAssignment.findFirst({
    where: { testId, contactId },
  });
  if (!assignment) return null;

  return prisma.playbookABTestAssignment.update({
    where: { id: assignment.id },
    data: { converted: true, conversionValue: value },
  });
}

export async function markContactConversion(contactId: string, value?: number) {
  const runningTests = await prisma.playbookABTest.findMany({
    where: { status: "running" },
    select: { id: true },
  });
  if (!runningTests.length) return 0;
  const result = await prisma.playbookABTestAssignment.updateMany({
    where: {
      contactId,
      testId: { in: runningTests.map((t) => t.id) },
    },
    data: {
      converted: true,
      ...(value !== undefined ? { conversionValue: value } : {}),
    },
  });
  return result.count;
}

export async function getTestResults(testId: string) {
  const test = await prisma.playbookABTest.findUnique({
    where: { id: testId },
    include: {
      playbookA: true,
      playbookB: true,
      assignments: true,
    },
  });
  if (!test) return null;

  const variantA = test.assignments.filter((a) => a.variant === "A");
  const variantB = test.assignments.filter((a) => a.variant === "B");

  const convertedA = variantA.filter((a) => a.converted);
  const convertedB = variantB.filter((a) => a.converted);

  const conversionRateA = variantA.length > 0 ? convertedA.length / variantA.length : 0;
  const conversionRateB = variantB.length > 0 ? convertedB.length / variantB.length : 0;

  const avgValueA = convertedA.length > 0 ? convertedA.reduce((s, a) => s + (a.conversionValue || 0), 0) / convertedA.length : 0;
  const avgValueB = convertedB.length > 0 ? convertedB.reduce((s, a) => s + (a.conversionValue || 0), 0) / convertedB.length : 0;

  // Simple statistical significance (chi-squared approximation)
  const totalA = variantA.length;
  const totalB = variantB.length;
  const pA = totalA > 0 ? convertedA.length / totalA : 0;
  const pB = totalB > 0 ? convertedB.length / totalB : 0;
  const pPool = (totalA + totalB) > 0 ? (convertedA.length + convertedB.length) / (totalA + totalB) : 0;
  const se = pPool > 0 && pPool < 1 ? Math.sqrt(pPool * (1 - pPool) * (1 / Math.max(totalA, 1) + 1 / Math.max(totalB, 1))) : 0;
  const zScore = se > 0 ? Math.abs(pA - pB) / se : 0;
  // Approximate p-value from z-score
  const confidence = zScore > 1.96 ? 0.95 : zScore > 1.645 ? 0.90 : zScore > 1.28 ? 0.80 : 0;

  return {
    test,
    variantA: {
      name: test.playbookA.name,
      total: totalA,
      converted: convertedA.length,
      conversionRate: Math.round(conversionRateA * 10000) / 100,
      avgValue: Math.round(avgValueA * 100) / 100,
      totalValue: convertedA.reduce((s, a) => s + (a.conversionValue || 0), 0),
    },
    variantB: {
      name: test.playbookB.name,
      total: totalB,
      converted: convertedB.length,
      conversionRate: Math.round(conversionRateB * 10000) / 100,
      avgValue: Math.round(avgValueB * 100) / 100,
      totalValue: convertedB.reduce((s, a) => s + (a.conversionValue || 0), 0),
    },
    significance: {
      zScore: Math.round(zScore * 100) / 100,
      confidence: Math.round(confidence * 100),
      winner: conversionRateA > conversionRateB ? "A" : conversionRateB > conversionRateA ? "B" : null,
      isSignificant: confidence >= 0.95,
    },
    status: test.status,
    startedAt: test.startedAt,
  };
}

export async function completeTest(testId: string) {
  const results = await getTestResults(testId);
  if (!results) return null;

  const winnerId = results.significance.winner === "A" ? results.test.playbookAId : results.test.playbookBId;

  return prisma.playbookABTest.update({
    where: { id: testId },
    data: {
      status: "completed",
      endedAt: new Date(),
      winnerId,
      confidence: results.significance.confidence,
      resultsA: results.variantA as any,
      resultsB: results.variantB as any,
    },
  });
}

// ─── Playbook Selection Logic ──────────────────────

export async function selectPlaybookForContact(contactId: string, source?: string): Promise<string | null> {
  // Check if there's a running A/B test
  const runningTest = await prisma.playbookABTest.findFirst({
    where: { status: "running" },
    include: { playbookA: true, playbookB: true },
  });

  if (runningTest) {
    const variant = await assignContactToTest(runningTest.id, contactId);
    return variant === "A" ? runningTest.playbookAId : runningTest.playbookBId;
  }

  // Select based on default consultative playbook first (avoid aggressive AIDA push on cold ad leads)
  const defaultPlaybook = await prisma.salesPlaybook.findFirst({
    where: { isDefault: true, isActive: true },
  });
  if (defaultPlaybook) return defaultPlaybook.id;

  if (source === "ad" || source === "facebook" || source === "instagram") {
    const spin = await prisma.salesPlaybook.findFirst({
      where: { methodology: "SPIN", isActive: true },
    });
    if (spin) return spin.id;
  }

  // Any active playbook
  const anyPlaybook = await prisma.salesPlaybook.findFirst({
    where: { isActive: true },
    orderBy: { createdAt: "asc" },
  });
  return anyPlaybook?.id || null;
}

export function formatPlaybookPrompt(playbook: {
  name: string;
  methodology: string;
  description?: string | null;
  stages: { order: number; name: string; prompt: string }[];
}): string {
  const stageLines = [...playbook.stages]
    .sort((a, b) => a.order - b.order)
    .map((s) => `${s.order}. ${s.name}: ${s.prompt}`);

  return [
    `## Estrategia de venta activa (${playbook.methodology} — ${playbook.name})`,
    ...(playbook.description ? [playbook.description] : []),
    "Aplica esta guía de forma natural, cálida y breve en WhatsApp (máximo 2–4 líneas, sin sonar robótico, apurado ni hacer muchas preguntas juntas), primero entendiendo la necesidad del cliente y destacando de forma proactiva beneficios concretos del producto y el ahorro por cantidad cuando corresponda (sin esperar a que el cliente lo pregunte):",
    ...stageLines,
  ].join("\n");
}

export async function getPlaybookPromptForContact(contactId: string, source?: string): Promise<string> {
  const playbookId = await selectPlaybookForContact(contactId, source);
  if (!playbookId) return "";
  const playbook = await prisma.salesPlaybook.findUnique({
    where: { id: playbookId },
    include: { stages: { orderBy: { order: "asc" } } },
  });
  if (!playbook || !playbook.isActive || !playbook.stages.length) return "";
  return formatPlaybookPrompt(playbook);
}

// ─── Seed Default Playbooks ────────────────────────

export async function seedPlaybooks() {
  const ecommercePlaybooks = [
    {
      name: "SPIN - Venta Consultiva Suplementos",
      description: "Venta consultiva por WhatsApp (suplementos u hogar): primero entiende la necesidad antes de empujar cantidad ni ciudad.",
      methodology: "SPIN",
      stages: [
        { order: 1, name: "Situacion", prompt: "Primero escuchá y hacé 1 pregunta amable sobre su necesidad o uso (en suplementos: objetivo de bienestar o si ya lo probó; en hogar: qué quiere resolver en su casa). NO pidas cantidad ni ciudad todavía." },
        { order: 2, name: "Problema", prompt: "Respondé sus dudas con calidez conectando 1 beneficio real con lo que busca mejorar (sin hacer afirmaciones médicas en suplementos)." },
        { order: 3, name: "Implicacion", prompt: "Recién cuando ya entendiste su necesidad o preguntó precio, recomendá la presentación ideal mostrando el ahorro por cantidad o promo de 2+ unidades." },
        { order: 4, name: "Necesidad-Cierre", prompt: "Pedí un solo dato por vez (ej. primero ciudad para confirmar delivery/encomienda, luego cantidad o nombre) sin presionar." },
      ],
    },
    {
      name: "AIDA - Venta Suplementos",
      description: "Venta directa amable por WhatsApp (suplementos u hogar): resuelve dudas primero y cierra paso a paso.",
      methodology: "AIDA",
      stages: [
        { order: 1, name: "Atencion", prompt: "Respondé la consulta con 1 beneficio principal del producto y preguntá brevemente para qué objetivo o uso lo busca (sin apurar compra en el primer saludo)." },
        { order: 2, name: "Interes", prompt: "Cuando muestre interés o pida precio, presentá la opción disponible y destacá el ahorro por cantidad (2+ unidades) o delivery gratis si aplica." },
        { order: 3, name: "Deseo", prompt: "Resolvé cualquier duda pendiente (uso, repuestos, pago) y preguntá **un solo dato a la vez** (ej. ciudad para confirmar entrega, o cuántas unidades prefiere si ya dio ciudad)." },
        { order: 4, name: "Accion", prompt: "Con cantidad y ciudad claras, pedí nombre y apellido para armar el resumen antes de pedir la ubicación." },
      ],
    },
  ];

  const existingCount = await prisma.salesPlaybook.count();
  if (existingCount === 0) {
    for (const [idx, pb] of ecommercePlaybooks.entries()) {
      const created = await createPlaybook(pb);
      if (idx === 0) {
        await prisma.salesPlaybook.update({ where: { id: created.id }, data: { isDefault: true } });
      }
    }
    console.log(`Seed: ${ecommercePlaybooks.length} playbooks e-commerce creados`);
    return;
  }

  // Asegurar que existan los playbooks e-commerce en instalaciones ya existentes
  let spinSupId: string | null = null;
  for (const pb of ecommercePlaybooks) {
    const found = await prisma.salesPlaybook.findFirst({
      where: { name: pb.name },
      include: { stages: true },
    });
    if (!found) {
      const created = await createPlaybook(pb);
      if (pb.methodology === "SPIN") spinSupId = created.id;
    } else {
      if (pb.methodology === "SPIN") spinSupId = found.id;
      const hasOldSeedPrompt = found.stages.some(
        (s) =>
          s.prompt === "Cierra con una pregunta concreta: cantidad deseada, zona/ciudad de envío y forma de pago." ||
          s.prompt === "Recomienda la mejor opción disponible con foto, promo por cantidad y pide zona de envío para cerrar." ||
          s.prompt === "Confirma disponibilidad y precio real al instante con el beneficio principal del suplemento." ||
          s.prompt === "Confirma disponibilidad y precio real al instante con el beneficio principal del producto (suplemento o artículo del hogar)." ||
          s.prompt === "Conecta el producto con el objetivo del cliente y pregunta cuántas unidades o frascos desea (1, 2 o 3+), aplicando la regla de delivery gratis (>= 150.000 Gs. o promo incluida)." ||
          s.prompt === "Haz máximo 1 pregunta corta para entender su objetivo (energía, descanso, digestión, control metabólico, etc.)." ||
          s.prompt === "Haz máximo 1 pregunta corta para entender su situación (en suplementos: objetivo de bienestar; en hogar: cuántas puertas/ambientes o qué problema busca resolver).",
      );
      if (hasOldSeedPrompt) {
        for (const st of pb.stages) {
          const existingStage = found.stages.find((s) => s.order === st.order);
          if (existingStage) {
            await prisma.playbookStage.update({
              where: { id: existingStage.id },
              data: { name: st.name, prompt: st.prompt },
            });
          }
        }
      }
    }
  }

  // Pasar default al SPIN Consultivo si seguía en los seeds viejos (B2B o AIDA agresivo)
  const oldAggressiveDefault = await prisma.salesPlaybook.findFirst({
    where: {
      name: { in: ["AIDA - Conversion Rapida", "AIDA - Venta Suplementos"] },
      isDefault: true,
    },
  });
  if (oldAggressiveDefault && spinSupId) {
    await prisma.salesPlaybook.update({ where: { id: oldAggressiveDefault.id }, data: { isDefault: false } });
    await prisma.salesPlaybook.update({ where: { id: spinSupId }, data: { isDefault: true } });
  }
}
