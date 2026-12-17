import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { describeImageViaOpenRouter, mimeToAudioFormat, transcribeViaOpenRouter } from "../src/services/media.service";
import { formatInboundContentForAI, formatQuotedReplyPrefix } from "../src/services/whatsapp.service";
import { normalizeUploadedMime, shouldConvertAudioToOgg } from "../src/controllers/conversation.controller";

describe("media transcription & AI voice wiring", () => {
  it("normaliza mimeTypes de WhatsApp a formatos OpenRouter", () => {
    assert.equal(mimeToAudioFormat("audio/ogg; codecs=opus"), "ogg");
    assert.equal(mimeToAudioFormat("audio/mpeg"), "mp3");
    assert.equal(mimeToAudioFormat("audio/mp4"), "m4a");
  });

  it("envia audio base64 a OpenRouter STT con openai/whisper-large-v3-turbo", async () => {
    let seenUrl = "";
    let seenAuth = "";
    let seenBody: any = null;

    const fakeFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenAuth = String((init?.headers as Record<string, string>)?.Authorization || "");
      seenBody = JSON.parse(String(init?.body || "{}"));
      return new Response(JSON.stringify({ text: "Hola, quiero dos berberinas para Luque" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const transcript = await transcribeViaOpenRouter(
      Buffer.from("ogg-bytes"),
      "audio/ogg; codecs=opus",
      "sk-or-test",
      "openai/whisper-large-v3-turbo",
      fakeFetch,
    );

    assert.equal(seenUrl, "https://openrouter.ai/api/v1/audio/transcriptions");
    assert.equal(seenAuth, "Bearer sk-or-test");
    assert.equal(seenBody.model, "openai/whisper-large-v3-turbo");
    assert.equal(seenBody.input_audio.format, "ogg");
    assert.equal(seenBody.input_audio.data, Buffer.from("ogg-bytes").toString("base64"));
    assert.equal(transcript, "Hola, quiero dos berberinas para Luque");
  });

  it("formatea la transcripcion para que el bot entienda notas de voz", () => {
    assert.equal(
      formatInboundContentForAI("[audio]", "Tienen berberina?"),
      "[Nota de voz]: Tienen berberina?",
    );
    assert.equal(formatInboundContentForAI("Hola", null), "Hola");
  });

  it("distingue un pin GPS real de WhatsApp para que el bot confirme la ubicacion", () => {
    assert.equal(
      formatInboundContentForAI("Ubicación compartida", null, {
        type: "location",
        latitude: -25.28,
        longitude: -57.63,
      }),
      "[Ubicación GPS de WhatsApp recibida: Ubicación compartida (-25.28, -57.63)]",
    );
  });

  it("normaliza MIME de audio grabado y decide conversion OGG para WhatsApp", () => {
    assert.equal(normalizeUploadedMime("audio/webm;codecs=opus"), "audio/webm");
    assert.equal(shouldConvertAudioToOgg("audio/webm;codecs=opus", true), true);
    assert.equal(shouldConvertAudioToOgg("audio/ogg;codecs=opus", true), false);
    assert.equal(shouldConvertAudioToOgg("audio/mp4", true), true);
    assert.equal(shouldConvertAudioToOgg("audio/mpeg", false), false);
  });

  it("analiza capturas de clientes via OpenRouter Vision y las formatea para la IA", async () => {
    let seenUrl = "";
    let seenBody: any = null;
    const fakeFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenBody = JSON.parse(String(init?.body || "{}"));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: "Captura web de Seiva: Magnesio citrato 120caps + Potacio 120caps combo — 150.000 Gs.",
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const desc = await describeImageViaOpenRouter(
      Buffer.from("img-bytes"),
      "image/jpeg",
      "sk-or-test",
      "google/gemini-2.5-flash",
      fakeFetch,
    );
    assert.equal(seenUrl, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(seenBody.model, "google/gemini-2.5-flash");
    assert.match(seenBody.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
    assert.match(desc || "", /Magnesio citrato 120caps/);

    assert.equal(
      formatInboundContentForAI("[image]", desc, { type: "image" }),
      `[Imagen enviada por el cliente]: ${desc}`,
    );
    assert.equal(
      formatInboundContentForAI("quiero dos de este", desc, { type: "image" }),
      `quiero dos de este\n[Imagen enviada por el cliente]: ${desc}`,
    );

    assert.equal(
      formatQuotedReplyPrefix({
        type: "image",
        content: "[image]",
        transcription: "Combo Magnesio citrato + Potacio 120caps — 150.000 Gs.",
      }),
      '[Respondiendo a foto anterior: "Combo Magnesio citrato + Potacio 120caps — 150.000 Gs."]',
    );
  });
});
