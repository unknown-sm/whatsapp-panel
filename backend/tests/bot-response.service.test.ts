import test from "node:test";
import assert from "node:assert/strict";
import {
  extractCustomerNameFromOrderSummary,
  isGenericOrEmojiContactName,
  prepareBotResponse,
} from "../src/services/bot-response.service";

const knowledge = `PAGINA_ORIGEN: https://seiva.com.py/catalogo
IMAGENES_PRODUCTO:
- https://cdn.seiva.com.py/departamento.jpg
- https://cdn.seiva.com.py/casa.jpg`;

test("una recomendación puntual puede incluir una imagen conocida con su ficha", () => {
  const result = prepareBotResponse(
    "Encontré esta opción.\n[[IMAGEN:https://cdn.seiva.com.py/departamento.jpg]]",
    "¿Tenés un departamento en Del Valle?",
    knowledge,
  );
  assert.equal(result.text, "Encontré esta opción.");
  assert.equal(result.imageUrl, "https://cdn.seiva.com.py/departamento.jpg");
  assert.equal(result.catalogRequested, false);
});

test("aunque la IA genere varias imágenes solo se conserva la primera", () => {
  const result = prepareBotResponse(
    "Opciones:\n[[IMAGEN:https://cdn.seiva.com.py/departamento.jpg]]\n[[IMAGEN:https://cdn.seiva.com.py/casa.jpg]]",
    "Recomiéndame uno",
    knowledge,
  );
  assert.equal(result.imageUrl, "https://cdn.seiva.com.py/departamento.jpg");
  assert.equal(result.text, "Opciones:");
});

test("una imagen inventada por la IA se elimina y no se envía", () => {
  const result = prepareBotResponse(
    "Mirá esta foto [[IMAGEN:https://externo.example/inventada.jpg]]",
    "Quiero una foto",
    knowledge,
  );
  assert.equal(result.imageUrl, null);
  assert.equal(result.text, "Mirá esta foto");
});

test("una solicitud de varios productos suprime fotos y deriva a la web", () => {
  const result = prepareBotResponse(
    "Tengo tres opciones. [[IMAGEN:https://cdn.seiva.com.py/departamento.jpg]]",
    "Quiero ver varios productos",
    knowledge,
  );
  assert.equal(result.catalogRequested, true);
  assert.equal(result.imageUrl, null);
  assert.match(result.text, /^Tengo tres opciones\./);
  assert.match(result.text, /https:\/\/seiva\.com\.py\/catalogo/);
  assert.doesNotMatch(result.text, /\[\[IMAGEN:/);
});

test("una respuesta normal sin imágenes permanece igual", () => {
  const result = prepareBotResponse("Hola, ¿en qué puedo ayudarte?", "Hola", knowledge);
  assert.equal(result.text, "Hola, ¿en qué puedo ayudarte?");
  assert.equal(result.imageUrl, null);
});

const comboKnowledge = `PAGINA_ORIGEN: https://seiva.com.py/tienda
PRODUCTO: Omega 3 Puro 1000mg + Magnesio citrato 120caps combo
FICHA_PRODUCTO: https://seiva.com.py/producto/omega-3-puro-combo
IMAGEN_PRODUCTO: https://seiva.com.py/omega-3-puro-combo.jpeg
PRODUCTO: Omega 3-6-9 + Magnesio citrato 120caps combo
FICHA_PRODUCTO: https://seiva.com.py/producto/omega-3-6-9-combo
IMAGEN_PRODUCTO: https://seiva.com.py/omega-3-6-9-combo.png`;

test("al elegir un combo concreto se envía solamente su imagen asociada", () => {
  const result = prepareBotResponse(
    "Este es el combo Omega 3 Puro + Magnesio.\n[[IMAGEN:https://seiva.com.py/omega-3-puro-combo.jpeg]]",
    "Quiero ver el combo Omega 3 Puro",
    comboKnowledge,
  );
  assert.equal(result.imageUrl, "https://seiva.com.py/omega-3-puro-combo.jpeg");
  assert.equal(result.text, "Este es el combo Omega 3 Puro + Magnesio.");
});

test("una consulta ambigua por el combo no envía ninguna foto", () => {
  const result = prepareBotResponse(
    "¿Cuál querés ver: Omega 3 Puro u Omega 3-6-9?",
    "Quiero ver el combo",
    comboKnowledge,
  );
  assert.equal(result.imageUrl, null);
  assert.match(result.text, /¿Cuál querés ver/);
});

const numberedHistory = [
  { role: "user", content: "Quiero ver el combo de omega 3" },
  { role: "assistant", content: `Tenés dos combos:
**1️⃣ Omega 3 Puro 1000mg + Magnesio citrato 120caps combo** → 170.000 Gs.
**2️⃣ Omega 3-6-9 + Magnesio citrato 120caps combo** → 170.000 Gs.
¿Cuál querés ver?` },
];

test("responder 1 selecciona la foto del primer combo aunque la IA omita el marcador", () => {
  const result = prepareBotResponse(
    "El combo Omega 3 Puro está a 170.000 Gs.",
    "1",
    comboKnowledge,
    numberedHistory,
  );
  assert.equal(result.imageUrl, "https://seiva.com.py/omega-3-puro-combo.jpeg");
});

test("responder 2 selecciona la foto del segundo combo", () => {
  const result = prepareBotResponse(
    "El combo Omega 3-6-9 está a 170.000 Gs.",
    "2",
    comboKnowledge,
    numberedHistory,
  );
  assert.equal(result.imageUrl, "https://seiva.com.py/omega-3-6-9-combo.png");
});

test("un número sin una lista previa no adjunta una imagen arbitraria", () => {
  const result = prepareBotResponse("Anotado.", "1", comboKnowledge, []);
  assert.equal(result.imageUrl, null);
});

test("omega 3 sin distinguir el tipo sigue siendo ambiguo", () => {
  const result = prepareBotResponse(
    "¿Cuál de los dos combos querés ver?",
    "Quiero ver el combo de omega 3",
    comboKnowledge,
  );
  assert.equal(result.imageUrl, null);
  assert.equal(result.escalateToHuman, false);
});

test("[[DERIVAR_HUMANO]] marca escalateToHuman y se oculta del texto enviado", () => {
  const result = prepareBotResponse(
    "Entiendo, un asesor revisará el envío por MotoBolt para tu ubicación y te escribe enseguida. [[DERIVAR_HUMANO]]",
    "Quiero que me manden a las 9am si o si",
    comboKnowledge,
  );
  assert.equal(result.escalateToHuman, true);
  assert.doesNotMatch(result.text, /\[\[DERIVAR_HUMANO\]\]/);
  assert.match(result.text, /un asesor revisará/i);
});

test("[[PEDIDO_CONFIRMADO:...]] extrae resumen, monto PYG y ciudad sin mostrarlo al cliente", () => {
  const result = prepareBotResponse(
    "¡Listo! Tu pedido quedó agendado para Capiatá.\n[[PEDIDO_CONFIRMADO: 2x Goma Sello Blanco | 120000 | Capiatá]]",
    "si calle pescado salado",
    comboKnowledge,
  );
  assert.deepEqual(result.confirmedOrder, {
    summary: "2x Goma Sello Blanco",
    value: 120000,
    city: "Capiatá",
  });
  assert.doesNotMatch(result.text, /\[\[PEDIDO_CONFIRMADO:/);
  assert.equal(result.text, "¡Listo! Tu pedido quedó agendado para Capiatá.");
});

test("mandame ahora en una promo de filtro de agua no adjunta foto de Omega 3-6-9 por coincidencia numerica", () => {
  const filterHistory = [
    {
      role: "assistant",
      content: "El filtro: 120.000 Gs. Gasto anual en botellones: entre 624.000 y 1.560.000 Gs. Cambiar el repuesto cada 3-4 meses (40.000 Gs.).",
    },
  ];
  const withPromo = prepareBotResponse(
    "¡Dale! Queda anotado 1 filtro purificador a 120.000 Gs.",
    "si mandame ahjora",
    comboKnowledge,
    filterHistory,
    { activePromoName: "Filtro purificador de agua de 5 capas" },
  );
  assert.equal(withPromo.imageUrl, null);

  const withoutPromoNumbersOnly = prepareBotResponse(
    "El filtro sale 120.000 Gs.",
    "quiero ver el filtro",
    comboKnowledge,
    filterHistory,
  );
  assert.equal(withoutPromoNumbersOnly.imageUrl, null);
});

test("elimina 😊 repetitivo sin romper espacios, saltos de línea ni otros emojis", () => {
  const result = prepareBotResponse(
    "¡Sí, se puede! 😊 Para 3 unidades serían 300.000 Gs. 😊\nDelivery gratis 🚚\n¿Me confirmás el pedido? 😊",
    "y si quiero 3",
    knowledge,
  );
  assert.doesNotMatch(result.text, /😊/);
  assert.equal(
    result.text,
    "¡Sí, se puede! Para 3 unidades serían 300.000 Gs.\nDelivery gratis 🚚\n¿Me confirmás el pedido?",
  );
});

test("elimina 😊 antes de signos de puntuación y con selector de variación", () => {
  const result = prepareBotResponse(
    "¡Perfecto 😊️! ¿De qué ciudad sos 😊?",
    "quiero 2",
    knowledge,
  );
  assert.doesNotMatch(result.text, /😊/);
  assert.equal(result.text, "¡Perfecto! ¿De qué ciudad sos?");
});

test("normaliza negritas Markdown **texto** a formato WhatsApp *texto* preservando saltos de línea", () => {
  const result = prepareBotResponse(
    "¡Hola! Con el **Filtro Purificador** ahorrás:\n\n• *1 unidad:* 120.000 Gs.\n• **2 unidades:** 200.000 Gs.\n\n¿Cuántas llevás?",
    "precio",
    knowledge,
  );
  assert.doesNotMatch(result.text, /\*\*/);
  assert.equal(
    result.text,
    "¡Hola! Con el *Filtro Purificador* ahorrás:\n\n• *1 unidad:* 120.000 Gs.\n• *2 unidades:* 200.000 Gs.\n\n¿Cuántas llevás?",
  );
});

test("reconstruye confirmedOrder como respaldo cuando el bot confirma entrega tras GPS pero omite [[PEDIDO_CONFIRMADO]]", () => {
  const realLuqueHistory = [
    {
      role: "assistant",
      content:
        "📋 *Resumen de tu pedido:*\n\n• *Nombre:* Luis\n• *Ciudad:* Luque\n• *Producto:* 2x Filtro Purificador de Agua\n• *Precio:* 200.000 Gs. (delivery gratis, pagás al recibir · entrega hoy por la tarde)\n\n¿Me confirmás el pedido para agendarlo?",
    },
    { role: "user", content: "Si" },
    {
      role: "assistant",
      content: "¡Perfecto, pedido confirmado! Para enviarlo con el delivery, ¿me compartís tu *ubicación por WhatsApp*?",
    },
  ];

  const result = prepareBotResponse(
    "¡Listo, ubicación recibida! Tu pedido sale con el delivery de *hoy por la tarde* hacia Luque. 🚚\n\nPagás al recibir (efectivo o transferencia).\n\n¡Gracias por tu compra, Luis!",
    "[Ubicación GPS de WhatsApp recibida: Ubicación compartida (-25.3259444, -57.4798416)]",
    knowledge,
    realLuqueHistory,
  );

  assert.deepEqual(result.confirmedOrder, {
    summary: "2x Filtro Purificador de Agua",
    value: 200000,
    city: "Luque",
  });
  assert.equal(result.pendingOrder, null);
  assert.equal(result.escalateToHuman, false);
});

test("genera pendingOrder cuando deriva a humana por falta de GPS tras haber mostrado resumen de pedido", () => {
  const historyWithSummary = [
    {
      role: "assistant",
      content:
        "📋 *Resumen de tu pedido:*\n\n• *Nombre:* Carlos\n• *Ciudad:* Capiatá\n• *Producto:* 1x Filtro Purificador de Agua\n• *Precio:* 120.000 Gs.\n\n¿Me confirmás el pedido para agendarlo?",
    },
    { role: "user", content: "Sí, confirmo" },
    { role: "assistant", content: "¡Perfecto! ¿Me compartís tu *ubicación por WhatsApp*?" },
  ];

  const result = prepareBotResponse(
    "Ya dejé anotado tu pedido y una vendedora te ayuda enseguida a coordinar la ubicación de entrega. [[DERIVAR_HUMANO]]",
    "estoy en el trabajo y no se mandar ubicacion",
    knowledge,
    historyWithSummary,
  );

  assert.equal(result.escalateToHuman, true);
  assert.equal(result.confirmedOrder, null);
  assert.deepEqual(result.pendingOrder, {
    summary: "1x Filtro Purificador de Agua",
    value: 120000,
    city: "Capiatá",
    reason: "Falta ubicación GPS",
  });
});

test('reemplaza menciones a "humano" o "asesor humano" por "una vendedora" en las respuestas al cliente', () => {
  const res1 = prepareBotResponse(
    "Te paso con un humano para coordinar tu ubicación. [[DERIVAR_HUMANO]]",
    "no puedo enviar",
    knowledge,
  );
  assert.equal(res1.text, "Te paso con una vendedora para coordinar tu ubicación.");
  assert.equal(res1.escalateToHuman, true);

  const res2 = prepareBotResponse(
    "Un asesor humano continuará atendiéndote.",
    "consulta horario",
    knowledge,
  );
  assert.equal(res2.text, "Una vendedora continuará atendiéndote.");

  const res3 = prepareBotResponse(
    "Una vendedora humana te ayuda enseguida.",
    "ayuda",
    knowledge,
  );
  assert.equal(res3.text, "Una vendedora te ayuda enseguida.");
});

test('reemplaza "enseguida" por el proximo horario de atencion al derivar de madrugada (05:41 AM PY)', () => {
  const offHours = new Date("2026-12-17T08:41:00Z"); // 05:41 PY
  const offRes = prepareBotResponse(
    "Una vendedora te va a atender enseguida para ayudarte. [[DERIVAR_HUMANO]]",
    "y esto que es",
    knowledge,
    [],
    { now: offHours },
  );
  assert.equal(offRes.escalateToHuman, true);
  assert.equal(offRes.text, "Una vendedora te va a atender hoy a partir de las 08:00 hs para ayudarte.");

  const businessHours = new Date("2026-12-17T13:15:00Z"); // 10:15 PY
  const openRes = prepareBotResponse(
    "Una vendedora te va a atender enseguida para ayudarte. [[DERIVAR_HUMANO]]",
    "consulta",
    knowledge,
    [],
    { now: businessHours },
  );
  assert.equal(openRes.text, "Una vendedora te va a atender enseguida para ayudarte.");
});

const storeSingleProductKnowledge = `PAGINA_ORIGEN: https://seiva.com.py/tienda
PRODUCTO: Berberina 120 capsulas 500mg UE
FICHA_PRODUCTO: https://seiva.com.py/producto/berberina-120
IMAGEN_PRODUCTO: https://seiva.com.py/img/productos/berberina-120.jpg
PRODUCTO: Omega 3-6-9 + Magnesio citrato 120caps combo
FICHA_PRODUCTO: https://seiva.com.py/producto/omega-3-6-9-combo
IMAGEN_PRODUCTO: https://seiva.com.py/img/productos/omega-combo.jpg`;

test('adjunta foto de producto unico ante consulta puntual (ej. "Ververina tenes") sin repetirla ni en comparativas', () => {
  const firstTurn = prepareBotResponse(
    "¡Sí, tenemos *Berberina*! Solo hay una presentación disponible:\n\n• *Berberina 120 capsulas 500mg UE* — *85.000 Gs.*",
    "Ververina tenes",
    storeSingleProductKnowledge,
    [],
  );
  assert.equal(firstTurn.imageUrl, "https://seiva.com.py/img/productos/berberina-120.jpg");

  const secondTurn = prepareBotResponse(
    "¡Dale! ¿Cuántas unidades de *Berberina 120 capsulas 500mg UE* querés?",
    "Si",
    storeSingleProductKnowledge,
    [{ role: "assistant", content: firstTurn.text }],
  );
  assert.equal(secondTurn.imageUrl, null);

  const comparison = prepareBotResponse(
    "¿Te referís al *Omega 3-6-9 + Magnesio citrato 120caps combo* o a la *Berberina 120 capsulas 500mg UE*?",
    "info",
    storeSingleProductKnowledge,
    [],
  );
  assert.equal(comparison.imageUrl, null);
});

test("detecta y oculta [[ENVIAR_PRUEBAS_ENCOMIENDA]] para enviar fotos de confianza", () => {
  const res = prepareBotResponse(
    "Entiendo tu consulta! Podés ver nuestra web *seiva.com.py* y ahora mismo te paso fotos de encomiendas reales.\n[[ENVIAR_PRUEBAS_ENCOMIENDA]]",
    "tienen referencias?",
    knowledge,
  );
  assert.equal(res.sendEncomiendaProofs, true);
  assert.equal(res.escalateToHuman, false);
  assert.doesNotMatch(res.text, /ENVIAR_PRUEBAS_ENCOMIENDA/);
  assert.match(res.text, /fotos de encomiendas reales/);
});

test("detecta nombres solo con emoji/telefono y extrae nombre real del resumen de pedido", () => {
  assert.equal(isGenericOrEmojiContactName("🤍"), true);
  assert.equal(isGenericOrEmojiContactName("595973114449"), true);
  assert.equal(isGenericOrEmojiContactName(""), true);
  assert.equal(isGenericOrEmojiContactName("Paola Ríos"), false);

  const summary = "📋 *Resumen de tu pedido:*\n• *Nombre:* Paola Ríos\n• *Ciudad:* Encarnación\n¿Confirmás?";
  assert.equal(extractCustomerNameFromOrderSummary(summary), "Paola Ríos");

  const prepared = prepareBotResponse(summary, "si", knowledge);
  assert.equal(prepared.customerName, "Paola Ríos");
});
