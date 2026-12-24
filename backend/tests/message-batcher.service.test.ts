import test from "node:test";
import assert from "node:assert/strict";
import { MessageBatcher } from "../src/services/message-batcher.service";
import { normalizeHandoffPolicyConfig } from "../src/services/ai.service";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("agrupa mensajes consecutivos y ejecuta una sola respuesta", async () => {
  const batches: string[][] = [];
  const batcher = new MessageBatcher<string>(50, async (_key, items) => {
    batches.push(items);
  });

  batcher.push("conversation-1", "Hola");
  await sleep(15);
  batcher.push("conversation-1", "¿Tienen disponible");
  await sleep(15);
  batcher.push("conversation-1", "el colágeno de 85 mil");
  await sleep(15);
  batcher.push("conversation-1", "y de dónde son?");
  await sleep(80);

  assert.deepEqual(batches, [["Hola", "¿Tienen disponible", "el colágeno de 85 mil", "y de dónde son?"]]);
});

test("mantiene independientes las conversaciones de distintos clientes", async () => {
  const batches: { key: string; items: string[] }[] = [];
  const batcher = new MessageBatcher<string>(30, async (key, items) => {
    batches.push({ key, items });
  });

  batcher.push("conversation-1", "Hola");
  batcher.push("conversation-2", "Precio");
  batcher.push("conversation-1", "¿Está disponible?");
  await sleep(60);

  assert.equal(batches.length, 2);
  assert.deepEqual(batches.find((batch) => batch.key === "conversation-1")?.items, ["Hola", "¿Está disponible?"]);
  assert.deepEqual(batches.find((batch) => batch.key === "conversation-2")?.items, ["Precio"]);
});

test("cada mensaje nuevo reinicia el período de silencio", async () => {
  const batches: string[][] = [];
  const batcher = new MessageBatcher<string>(60, async (_key, items) => {
    batches.push(items);
  });

  batcher.push("conversation-1", "primera parte");
  await sleep(40);
  batcher.push("conversation-1", "segunda parte");
  await sleep(35);
  assert.equal(batches.length, 0);
  await sleep(40);
  assert.deepEqual(batches, [["primera parte", "segunda parte"]]);
});

test("serializa ejecuciones en vuelo para la misma conversacion y expone hasPending", async () => {
  let active = 0;
  let maxConcurrent = 0;
  const batches: string[][] = [];

  const batcher = new MessageBatcher<string>(20, async (_key, items) => {
    active += 1;
    maxConcurrent = Math.max(maxConcurrent, active);
    await sleep(80);
    batches.push(items);
    active -= 1;
  });

  batcher.push("conv-serial", "uno");
  await sleep(35); // flush #1 ya en vuelo (termina a ~115ms)
  assert.equal(batcher.hasPending("conv-serial"), true);

  batcher.push("conv-serial", "dos");
  await sleep(35); // timer #2 venció mientras #1 seguía en vuelo
  assert.equal(maxConcurrent, 1);
  assert.equal(batches.length, 0);

  await sleep(160);
  assert.equal(maxConcurrent, 1);
  assert.deepEqual(batches, [["uno"], ["dos"]]);
  assert.equal(batcher.hasPending("conv-serial"), false);
});

test("cancel detiene cualquier tanda pendiente cuando interviene un humano", async () => {
  const batches: string[][] = [];
  const batcher = new MessageBatcher<string>(40, async (_key, items) => {
    batches.push(items);
  });

  batcher.push("conv-cancel", "Hola");
  batcher.push("conv-cancel", "¿Tienen potasio?");
  assert.equal(batcher.hasPending("conv-cancel"), true);
  assert.equal(batcher.cancel("conv-cancel"), true);
  assert.equal(batcher.cancel("conv-cancel"), false);

  await sleep(70);
  assert.equal(batches.length, 0);
  assert.equal(batcher.hasPending("conv-cancel"), false);
});

test("permite configurar waitMs dinamico por mensaje y respeta tope maxWaitMs", async () => {
  const batches: string[][] = [];
  const batcher = new MessageBatcher<string>(500, async (_key, items) => {
    batches.push(items);
  });

  batcher.push("conv-dyn", "hola", { waitMs: 30, maxWaitMs: 65 });
  await sleep(20);
  batcher.push("conv-dyn", "soy juan", { waitMs: 30, maxWaitMs: 65 });
  await sleep(25);
  batcher.push("conv-dyn", "de luque", { waitMs: 30, maxWaitMs: 65 });
  // ya pasaron ~45ms desde el primer mensaje; el tope maxWaitMs=65 dispara pronto (~20ms)
  await sleep(40);

  assert.deepEqual(batches, [["hola", "soy juan", "de luque"]]);
});

test("normalizeHandoffPolicyConfig usa 30s por defecto y acota entre 3 y 120s", () => {
  assert.equal(normalizeHandoffPolicyConfig({}).botReplyDelaySeconds, 30);
  assert.equal(normalizeHandoffPolicyConfig({ botReplyDelaySeconds: 1 }).botReplyDelaySeconds, 3);
  assert.equal(normalizeHandoffPolicyConfig({ botReplyDelaySeconds: 999 }).botReplyDelaySeconds, 120);
  assert.equal(normalizeHandoffPolicyConfig({ botReplyDelaySeconds: 60 }).botReplyDelaySeconds, 60);
});
