import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeParaguayPhone, parseContactsText } from "../src/services/contact-import.service";

describe("contact-import.service", () => {
  it("normaliza numeros de Paraguay locales y con codigo de pais", () => {
    assert.equal(normalizeParaguayPhone("0985 439 076"), "595985439076");
    assert.equal(normalizeParaguayPhone("+595 973 114-449"), "595973114449");
    assert.equal(normalizeParaguayPhone("983118784"), "595983118784");
    assert.equal(normalizeParaguayPhone("00595981222333"), "595981222333");
    assert.equal(normalizeParaguayPhone("123"), null);
  });

  it("parsea archivos vCard (.vcf) exportados de celular o Google Contacts con UTF-8 quoted-printable", () => {
    const vcf = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Paola R=C3=ADos",
      "TEL;TYPE=CELL:+595 973 114 449",
      "END:VCARD",
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN:Cliente Potasio",
      "TEL;TYPE=CELL:0985439076",
      "END:VCARD",
    ].join("\n");

    const parsed = parseContactsText(vcf);
    assert.deepEqual(parsed, [
      { phone: "595973114449", name: "Paola Ríos" },
      { phone: "595985439076", name: "Cliente Potasio" },
    ]);
  });

  it("parsea CSV de Google Contacts y CSV simples nombre/telefono", () => {
    const googleCsv = [
      "First Name,Last Name,Phone 1 - Value",
      "María,Gómez,0981 555 444",
      "Carlos,López,+595982111222 ::: 0991111222",
    ].join("\n");

    assert.deepEqual(parseContactsText(googleCsv), [
      { phone: "595981555444", name: "María Gómez" },
      { phone: "595982111222", name: "Carlos López" },
    ]);

    const simpleCsv = ["595985439076,Rosa Benítez", "0992120303;Alejandra"].join("\n");
    assert.deepEqual(parseContactsText(simpleCsv), [
      { phone: "595985439076", name: "Rosa Benítez" },
      { phone: "595992120303", name: "Alejandra" },
    ]);
  });
});
