import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatMatchingInventory,
  getLiveInventoryContext,
  resetStoreInventoryCacheForTests,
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
    assert.match(context, /1 unidad no tiene delivery gratis.*desde 2 unidades \(150\.000 Gs\.\) puede calificar para delivery gratis SOLO si está dentro del área de cobertura/);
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
});
