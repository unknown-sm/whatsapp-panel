import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyCity, quoteOrder } from "../src/services/sales-tools.service";
import type { StoreProduct } from "../src/services/store-inventory.service";
import { matchesInteriorParaguayCity } from "../src/services/delivery-zones.service";
import { isEncomiendaText } from "../src/services/dispatch.service";

const sampleCatalog: StoreProduct[] = [
  {
    id: 1,
    nombre: "Filtro Purificador de Agua",
    precio: 120000,
    stock: 10,
    activo: true,
    categoria: "Hogar",
    imagen: "",
  } as StoreProduct,
];

describe("clasificacion de ciudades y barrios de Paraguay", () => {
  it("pide aclarar ciudad en barrios ambiguos o desconocidos sin asumir encomienda ni prometer delivery gratis", () => {
    for (const place of ["Villa Alegre", "Barrio Fátima", "San Miguel", "Km 14", "Barrio San Juan"]) {
      assert.equal(classifyCity(place).type, "ambiguous_place", `${place} debe ser ambiguous_place`);
      const q = quoteOrder(sampleCatalog, [{ producto: "Filtro Purificador de Agua", cantidad: 1 }], place);
      assert.equal(q.deliveryType, "city_clarification_needed");
      assert.match(q.instruccionParaElBot, /PROHIBIDO asumir/i);
      assert.match(q.instruccionParaElBot, /forma de entrega/i);
      assert.match(q.instruccionParaElBot, /cómo te lo hacemos llegar/i);
    }
  });

  it("clasifica ciudades reales del interior de Paraguay como encomienda", () => {
    for (const city of [
      "Ciudad del Este",
      "CDE",
      "Encarnación",
      "Coronel Oviedo",
      "Villarrica",
      "Campo 9",
      "Pedro Juan Caballero",
      "Caacupé",
      "Itá",
      "Guarambaré",
      "Villeta",
      "Santaní",
      "Filadelfia",
    ]) {
      assert.equal(classifyCity(city).type, "interior", `${city} debe ser interior`);
      const q = quoteOrder(sampleCatalog, [{ producto: "Filtro Purificador de Agua", cantidad: 1 }], city);
      assert.equal(q.deliveryType, "encomienda");
    }
  });

  it("clasifica barrios inequivocos de Asuncion y Gran Asuncion como delivery diario", () => {
    for (const barrio of [
      "Sajonia",
      "Villa Morra",
      "Barrio Obrero",
      "Reducto",
      "Mora Cué",
      "Tres Bocas",
      "Laurelty",
    ]) {
      assert.equal(classifyCity(barrio).type, "daily", `${barrio} debe ser daily`);
    }
  });

  it("respeta limites de palabra para evitar falsos positivos con 'ita'", () => {
    assert.equal(matchesInteriorParaguayCity("Capiatá"), null);
    assert.equal(matchesInteriorParaguayCity("necesita"), null);
    assert.equal(classifyCity("Villa Alegre").type, "ambiguous_place");
  });

  it("prioriza zonas personalizadas sobre la lista de interior", () => {
    const customZones = {
      groupedCities: ["Ypané", "Areguá", "Itauguá", "Itá"],
      groupedDefaultDay: "sábados",
      confirmCities: ["Limpio"],
    };
    assert.equal(classifyCity("Itá", customZones).type, "grouped");
  });

  it("isEncomiendaText detecta ciudades del Chaco e interior como Loma Plata y Lolita sin falsos positivos", () => {
    assert.equal(isEncomiendaText("Pedido detectado por IA (Loma Plata): 1x Aceite"), true);
    assert.equal(isEncomiendaText("Filadelfia"), true);
    assert.equal(isEncomiendaText("Neuland"), true);
    assert.equal(isEncomiendaText("Lolita"), true);
    assert.equal(isEncomiendaText("Luque"), false);
    assert.equal(isEncomiendaText("Asunción"), false);
    assert.equal(isEncomiendaText("J. Augusto Saldívar"), false);
    assert.equal(isEncomiendaText("necesita info"), false);
  });
});
