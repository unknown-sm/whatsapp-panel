import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectImageMimeFromMagicBytes,
  ensureWhatsAppCompatibleImageBuffer,
  fetchAndPrepareImageForWhatsApp,
  isWhatsAppSupportedImageMime,
  needsImageConversionForWhatsApp,
} from "../src/services/image-compat.service";

const WEBP_MAGIC = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1");
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("image-compat.service", () => {
  it("identifica correctamente MIME y extensiones que requieren conversion para WhatsApp", () => {
    assert.equal(isWhatsAppSupportedImageMime("image/jpeg"), true);
    assert.equal(isWhatsAppSupportedImageMime("image/jpg; charset=utf-8"), true);
    assert.equal(isWhatsAppSupportedImageMime("image/png"), true);
    assert.equal(isWhatsAppSupportedImageMime("image/webp"), false);
    assert.equal(isWhatsAppSupportedImageMime("image/avif"), false);

    assert.equal(
      needsImageConversionForWhatsApp(
        "https://seiva.com.py/img/productos/vitamina-b12-cianocobalamina-60-capsulas-ul.webp",
      ),
      true,
    );
    assert.equal(
      needsImageConversionForWhatsApp(
        "https://seiva.com.py/img/productos/hero-1789564846365-1670a030.webp?v=2",
      ),
      true,
    );
    assert.equal(
      needsImageConversionForWhatsApp(
        "https://seiva.com.py/img/productos/potasio-citrato-120-capsulas-500mg-ue.jpg",
      ),
      false,
    );
    assert.equal(
      needsImageConversionForWhatsApp(
        "https://seiva.com.py/img/productos/espirulina-pura-150-capsulas-500m-ul.jpeg",
      ),
      false,
    );
    assert.equal(
      needsImageConversionForWhatsApp(
        "https://seiva.com.py/img/productos/vitamina-d3-120-capsulas-5000ui-ue.png",
      ),
      false,
    );
    assert.equal(needsImageConversionForWhatsApp("https://seiva.com.py/img/sin-extension"), true);
  });

  it("detecta el MIME real por magic bytes para WebP, JPEG y PNG", () => {
    assert.equal(detectImageMimeFromMagicBytes(WEBP_MAGIC), "image/webp");
    assert.equal(detectImageMimeFromMagicBytes(JPEG_MAGIC), "image/jpeg");
    assert.equal(detectImageMimeFromMagicBytes(PNG_MAGIC), "image/png");
  });

  it("convierte WebP a JPEG y deja JPEG/PNG livianos intactos", async () => {
    let converterCalls = 0;
    const converted = await ensureWhatsAppCompatibleImageBuffer(
      WEBP_MAGIC,
      "image/jpeg",
      "vitamina-b12.webp",
      {
        convertFn: async () => {
          converterCalls += 1;
          return JPEG_MAGIC;
        },
      },
    );
    assert.equal(converterCalls, 1);
    assert.equal(converted.mimeType, "image/jpeg");
    assert.equal(converted.filename, "vitamina-b12.jpg");
    assert.deepEqual(converted.buffer, JPEG_MAGIC);

    const pngPassThrough = await ensureWhatsAppCompatibleImageBuffer(
      PNG_MAGIC,
      "image/png",
      "combo.png",
      {
        convertFn: async () => {
          throw new Error("no debio convertir PNG liviano");
        },
      },
    );
    assert.equal(pngPassThrough.mimeType, "image/png");
    assert.equal(pngPassThrough.filename, "combo.png");
    assert.deepEqual(pngPassThrough.buffer, PNG_MAGIC);
  });

  it("descarga, valida SSRF y convierte una URL .webp remota a image/jpeg", async () => {
    let validatedUrl = "";
    const result = await fetchAndPrepareImageForWhatsApp(
      "https://seiva.com.py/img/productos/vitamina-b12-cianocobalamina-60-capsulas-ul.webp",
      {
        validateUrl: async (u) => {
          validatedUrl = u;
          return new URL(u);
        },
        fetchImpl: (async () =>
          new Response(WEBP_MAGIC, {
            status: 200,
            headers: { "content-type": "image/webp" },
          })) as typeof fetch,
        convertFn: async (buf) => {
          assert.deepEqual(buf, WEBP_MAGIC);
          return JPEG_MAGIC;
        },
      },
    );

    assert.equal(
      validatedUrl,
      "https://seiva.com.py/img/productos/vitamina-b12-cianocobalamina-60-capsulas-ul.webp",
    );
    assert.equal(result.mimeType, "image/jpeg");
    assert.equal(result.filename, "vitamina-b12-cianocobalamina-60-capsulas-ul.jpg");
    assert.deepEqual(result.buffer, JPEG_MAGIC);

    await assert.rejects(
      () =>
        fetchAndPrepareImageForWhatsApp("http://127.0.0.1/secret.webp", {
          validateUrl: async () => {
            throw new Error("IP privada no permitida");
          },
        }),
      /IP privada/,
    );
  });
});
