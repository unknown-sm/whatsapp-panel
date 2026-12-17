import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPromoDraftFromStoreProduct,
  formatMatchingInventory,
  getExcludedStoreSlugs,
  getLiveInventoryContext,
  isMetaRestrictedProduct,
  resetStoreInventoryCacheForTests,
  searchStoreProductsForPromo,
  type StoreProduct,
} from "../src/services/store-inventory.service";

const SAMPLE_PRODUCTS: StoreProduct[] = [
  {
    id: 48,
    nombre: "Berberina 120 capsulas 500mg UE",
    precio: 85000,
    stock: 5,
    activo: true,
    categoria: "Suplementos",
  },
  {
    id: 232,
    nombre: "Berberina 60 capsulas 500mg NT",
    precio: 100000,
    stock: 0,
    activo: true,
    categoria: "Suplementos",
  },
  {
    id: 103,
    nombre: "Berberina 60 capsulas 500mg UE",
    precio: 60000,
    stock: 0,
    activo: true,
    categoria: "Suplementos",
  },
  {
    id: 99,
    nombre: "Magnesio Bisglicinato 90 capsulas",
    precio: 120000,
    stock: 12,
    activo: true,
    categoria: "Minerales",
  },
];

describe("store-inventory.service", () => {
  it("detecta productos relevantes tolerando typos como 'bnerberina' y prioriza stock real", () => {
    const context = formatMatchingInventory(
      [
        {
          ...SAMPLE_PRODUCTS[0],
          slug: "berberina-120-capsulas-500mg-ue",
          imagen: "berberina-120-capsulas-500mg-ue.webp",
          price_tiers: [{ min_cantidad: 2, max_cantidad: null, descuento: 10000 }],
          crosssell: [99],
        },
        ...SAMPLE_PRODUCTS.slice(1),
      ],
      [{ role: "user", content: "hola tienes bnerberina ?" }],
      "https://seiva.com.py",
    );

    assert.match(context, /Inventario en tiempo real de la tienda/);
    assert.match(context, /Berberina 120 capsulas 500mg UE \| Precio unitario: 85\.000 Gs\. \| Estado: DISPONIBLE$/m);
    assert.match(context, /Promociones por cantidad: 2 o más unidades: 75\.000 Gs\. c\/u \(2 unidades = 150\.000 Gs\.\)/);
    assert.match(context, /1 unidad no tiene delivery gratis.*desde 2 unidades \(150\.000 Gs\.\) puede calificar para delivery gratis SOLO si está en Asunción y alrededores/);
    assert.match(context, /Complementos\/alternativas disponibles \(cross-sell\/upsell\): Magnesio Bisglicinato 90 capsulas \(120\.000 Gs\.\)/);
    assert.doesNotMatch(context, /stock: 5/i);
    assert.match(context, /IMAGEN_PRODUCTO: https:\/\/seiva\.com\.py\/img\/productos\/berberina-120-capsulas-500mg-ue\.webp/);
    assert.match(context, /Berberina 60 capsulas 500mg NT \| Precio unitario: 100\.000 Gs\. \| Estado: AGOTADO$/m);
    assert.match(context, /Berberina 60 capsulas 500mg UE \| Precio unitario: 60\.000 Gs\. \| Estado: AGOTADO$/m);
    assert.doesNotMatch(context, /^- Magnesio Bisglicinato/m);
  });

  it("retorna vacio cuando STORE_API_URL no esta configurada", async () => {
    resetStoreInventoryCacheForTests();
    const result = await getLiveInventoryContext(
      [{ role: "user", content: "hola tienes berberina?" }],
      "",
    );
    assert.equal(result, "");
  });

  it("cachea la respuesta de la tienda y hace fallback silencioso ante errores", async () => {
    resetStoreInventoryCacheForTests();
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify(SAMPLE_PRODUCTS), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const opts = {
      fetchImpl: mockFetch,
      validateUrl: async (u: string) => new URL(u),
    };

    const first = await getLiveInventoryContext(
      [{ role: "user", content: "tienes berberina?" }],
      "https://seiva.com.py",
      opts,
    );
    const second = await getLiveInventoryContext(
      [{ role: "user", content: "precio de magnesio" }],
      "https://seiva.com.py",
      opts,
    );

    assert.equal(calls, 1);
    assert.match(first, /Berberina 120 capsulas 500mg UE/);
    assert.match(second, /Magnesio Bisglicinato/);

    resetStoreInventoryCacheForTests();
    const failing = await getLiveInventoryContext(
      [{ role: "user", content: "tienes berberina?" }],
      "https://seiva.com.py",
      {
        fetchImpl: async () => new Response("error", { status: 503 }),
        validateUrl: async (u: string) => new URL(u),
      },
    );
    assert.equal(failing, "");
  });

  it("excluye productos restringidos por politicas de Meta del inventario y del cross-sell", () => {
    const restricted: StoreProduct[] = [
      { id: 2, nombre: "Ozempic Natural 60 capsulas 2000mg NB", slug: "ozempic-natural-60-capsulas-2000mg-nb", precio: 150000, stock: 5, activo: true },
      { id: 139, nombre: "Testosterona Power 120 capsulas 500mg UE", slug: "testosterona-power-120-capsulas-500mg-ue", precio: 120000, stock: 5, activo: true },
      { id: 131, nombre: "Libidrol Testo Booster 120 capsulas 500mg UE", slug: "libidrol-testo-booster-120-capsulas-500mg-ue", precio: 120000, stock: 5, activo: true },
      { id: 102, nombre: "Lugol yodo oral 60 capsulas 500mg UE", slug: "lugol-yodo-oral-60-capsulas-500mg-ue", precio: 90000, stock: 5, activo: true },
    ];
    for (const item of restricted) {
      assert.equal(isMetaRestrictedProduct(item), true, `Debio restringirse ${item.nombre}`);
    }
    assert.equal(isMetaRestrictedProduct(SAMPLE_PRODUCTS[0]), false);
    assert.equal(
      isMetaRestrictedProduct(SAMPLE_PRODUCTS[0], getExcludedStoreSlugs("berberina-120-capsulas-500mg-ue")),
      true,
    );

    const catalog: StoreProduct[] = [
      ...restricted,
      { ...SAMPLE_PRODUCTS[0], crosssell: [139, 99] },
      SAMPLE_PRODUCTS[3],
    ];

    const ozempicCtx = formatMatchingInventory(catalog, [{ role: "user", content: "tienes ozempic natural?" }], "https://seiva.com.py");
    assert.match(ozempicCtx, /Cumplimiento de políticas de WhatsApp/);
    assert.doesNotMatch(ozempicCtx, /FICHA_PRODUCTO/);
    assert.doesNotMatch(ozempicCtx, /150\.000 Gs\./);

    const berberinaCtx = formatMatchingInventory(catalog, [{ role: "user", content: "tienes berberina?" }], "https://seiva.com.py");
    assert.match(berberinaCtx, /Berberina 120 capsulas 500mg UE/);
    assert.match(berberinaCtx, /Magnesio Bisglicinato 90 capsulas/);
    assert.doesNotMatch(berberinaCtx, /Testosterona Power/);
  });

  it("genera borradores de promo y busca en tienda excluyendo productos restringidos por Meta", async () => {
    resetStoreInventoryCacheForTests();
    const magnesio = SAMPLE_PRODUCTS[3];
    const gomas: StoreProduct = {
      id: 401,
      nombre: "Goma Sello para Puertas",
      precio: 55000,
      stock: 15,
      activo: true,
      categoria: "Hogar",
      slug: "goma-sello-puertas",
      imagen: "goma-sello.jpg",
      delivery_gratis: true,
    };

    const draft = buildPromoDraftFromStoreProduct(gomas, "https://seiva.com.py");
    assert.equal(draft.category, "hogar");
    assert.equal(draft.imageUrl, "https://seiva.com.py/img/productos/goma-sello.jpg");
    assert.equal(draft.productUrl, "https://seiva.com.py/producto/goma-sello-puertas");
    assert.match(draft.suggestedMessage, /Goma Sello para Puertas/);
    assert.match(draft.suggestedMessage, /55\.000 Gs\./);
    assert.match(draft.suggestedAiContext, /https:\/\/seiva\.com\.py\/producto\/goma-sello-puertas/);

    const restricted: StoreProduct = {
      id: 402,
      nombre: "Ozempic Semaglutida Oral",
      precio: 300000,
      stock: 5,
      activo: true,
      categoria: "Suplementos",
      slug: "ozempic-oral",
    };

    const opts = {
      ttlMs: 0,
      validateUrl: async (u: string) => new URL(u),
      fetchImpl: (async () =>
        new Response(JSON.stringify([magnesio, gomas, restricted]), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch,
    };

    const magResults = await searchStoreProductsForPromo("magnesio", "https://seiva.com.py", opts);
    assert.equal(magResults.length, 1);
    assert.equal(magResults[0].id, magnesio.id);
    assert.equal(magResults[0].category, "suplementos");

    const restrictedResults = await searchStoreProductsForPromo("ozempic", "https://seiva.com.py", opts);
    assert.equal(restrictedResults.length, 0);

    const allResults = await searchStoreProductsForPromo("", "https://seiva.com.py", opts);
    assert.equal(allResults.some((p) => p.id === restricted.id), false);
    assert.equal(allResults.length, 2);
    resetStoreInventoryCacheForTests();
  });

  it("prioriza productos individuales sobre combos cuando el cliente no pidio combo (caso mega 3 puro + espirulina)", () => {
    const catalog: StoreProduct[] = [
      {
        id: 15,
        nombre: "Omega 3 Puro 1000mg + Magnesio citrato 120caps combo",
        precio: 170000,
        stock: 5,
        activo: true,
        categoria: "Suplementos",
      },
      {
        id: 111,
        nombre: "Omega 3 120 capsulas DPA-DHA 1000mg UE",
        precio: 100000,
        stock: 4,
        activo: true,
        categoria: "Suplementos",
      },
      {
        id: 29,
        nombre: "Espirulina Pura 150 capsulas 500m UL",
        precio: 150000,
        stock: 4,
        activo: true,
        categoria: "Suplementos",
      },
    ];

    const out = formatMatchingInventory(
      catalog,
      [{ role: "user", content: "el mega 3 puro de 1000 mg y la espirulina" }],
      "https://seiva.com.py",
    );

    const omegaSingleIdx = out.indexOf("- Omega 3 120 capsulas DPA-DHA 1000mg UE");
    const espirulinaIdx = out.indexOf("- Espirulina Pura 150 capsulas 500m UL");
    const comboIdx = out.indexOf("- Omega 3 Puro 1000mg + Magnesio citrato 120caps combo");
    assert.ok(omegaSingleIdx >= 0 && espirulinaIdx >= 0 && comboIdx >= 0);
    assert.ok(omegaSingleIdx < comboIdx, "El Omega 3 individual debe aparecer antes que el combo");
    assert.ok(espirulinaIdx < comboIdx, "La Espirulina individual debe aparecer antes que el combo");
    assert.match(out, /PRODUCTO COMBO/);
    assert.match(out, /Regla anti-combo/);
  });

  it("conserva codigos cortos como b12/d3 sin falsos positivos numericos y posiciona ambos productos pedidos (Selva)", () => {
    const catalog: StoreProduct[] = [
      { id: 162, nombre: "Vitamina B12 Cianocobalamina 60 Cápsulas UL", precio: 90000, stock: 2, activo: true, categoria: "Suplementos", subcategoria: "vitaminas" },
      { id: 158, nombre: "Potasio citrato 120 capsulas 500mg UE", precio: 85000, stock: 4, activo: true, categoria: "Suplementos", subcategoria: "minerales" },
      { id: 115, nombre: "Vitamina D3 120 capsulas 5000ui UE", precio: 85000, stock: 5, activo: true, categoria: "Suplementos", subcategoria: "vitaminas" },
      { id: 226, nombre: "Vitamina C & Zinci 650mg MX", precio: 75000, stock: 5, activo: true, categoria: "Suplementos" },
      { id: 220, nombre: "Citrato de Magnesio 120 capsulas Americano NW", precio: 270000, stock: 2, activo: true, categoria: "Suplementos" },
    ];

    const out = formatMatchingInventory(
      catalog,
      [{ role: "user", content: "Busco vitamina b12 y citrato de potasio." }],
      "https://seiva.com.py",
    );
    assert.match(out, /Vitamina B12 Cianocobalamina 60 Cápsulas UL \| Precio unitario: 90\.000 Gs\. \| Estado: DISPONIBLE/);
    assert.match(out, /Potasio citrato 120 capsulas 500mg UE \| Precio unitario: 85\.000 Gs\. \| Estado: DISPONIBLE/);
    const b12Idx = out.indexOf("- Vitamina B12 Cianocobalamina 60 Cápsulas UL");
    const citratoMagIdx = out.indexOf("- Citrato de Magnesio 120 capsulas Americano NW");
    assert.ok(b12Idx >= 0 && b12Idx < citratoMagIdx, "B12 exacta (2 hits) debe salir antes que Citrato de Magnesio");

    const d3Out = formatMatchingInventory(
      catalog,
      [{ role: "user", content: "tenes vitamina d3?" }],
      "https://seiva.com.py",
    );
    const d3Idx = d3Out.indexOf("- Vitamina D3 120 capsulas 5000ui UE");
    const cIdx = d3Out.indexOf("- Vitamina C & Zinci 650mg MX");
    assert.ok(d3Idx >= 0 && cIdx >= 0 && d3Idx < cIdx, "d3 debe priorizar Vitamina D3 sobre Vitamina C");
  });

  it("emite el descuento combinable marca UniErvas aunque el producto ya tenga price_tiers (75.000 Gs. en vez de 85.000 Gs.)", () => {
    const uervasProduct: StoreProduct = {
      id: 158,
      nombre: "Potasio citrato 120 capsulas 500mg UE",
      precio: 85000,
      stock: 4,
      activo: true,
      marca: "UniErvas",
      price_tiers: [{ min_cantidad: 2, max_cantidad: null, descuento: 10000 }],
      marca_descuento: {
        marca_nombre: "UniErvas",
        min_cantidad: 2,
        max_cantidad: null,
        tipo_descuento: "monto_fijo",
        valor: 10000,
      },
    };

    const out = formatMatchingInventory(
      [uervasProduct],
      [{ role: "user", content: "potasio citrato" }],
      "https://seiva.com.py",
    );
    assert.match(out, /Promociones por cantidad: 2 o más unidades: 75\.000 Gs\. c\/u/);
    assert.match(out, /Descuento combinable marca UniErvas.*75\.000 Gs\. c\/u en vez de 85\.000 Gs\./);
    assert.match(out, /ahorro de 10\.000 Gs\. por unidad/);
  });

  it("si la ultima respuesta del cliente no tiene palabras clave (ej. 'Si ese es'), usa el turno previo del asistente para consultar stock en vivo", () => {
    const out = formatMatchingInventory(
      SAMPLE_PRODUCTS,
      [
        { role: "user", content: "el que era para azucar" },
        { role: "assistant", content: "Puede ser la Berberina 60 cápsulas 500mg NT. ¿Te suena?" },
        { role: "user", content: "Si ese es" },
      ],
      "https://seiva.com.py",
    );
    assert.match(out, /Berberina 60 capsulas 500mg NT.*AGOTADO/);
    assert.match(out, /Berberina 120 capsulas 500mg UE.*DISPONIBLE/);
  });
});
