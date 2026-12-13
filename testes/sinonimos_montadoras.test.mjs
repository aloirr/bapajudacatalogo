/* Teste de regressão (1C-05): expansão bidirecional de sinônimos de montadoras em site/app.js.
   Dono: testes.
   Uso:
     node --test testes/sinonimos_montadoras.test.mjs
     SITE_DIR=/caminho/site node --test testes/sinonimos_montadoras.test.mjs */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE_DIR = process.env.SITE_DIR ? path.resolve(process.env.SITE_DIR) : path.join(RAIZ, "site");

const PRODUTOS_RAW = fs.readFileSync(path.join(SITE_DIR, "data", "produtos.json"), "utf8");
const COMUM_JS = fs.readFileSync(path.join(SITE_DIR, "entrar", "comum.js"), "utf8");
const APP_JS = fs.readFileSync(path.join(SITE_DIR, "app.js"), "utf8");

async function carregarMotor(produtosCustom = null) {
  let api = null;
  let prontoResolve;
  const pronto = new Promise((r) => { prontoResolve = r; });

  const doc = {
    title: "Catálogo online BAP · Componentes de qualidade",
    getElementById: () => ({ innerHTML: "", textContent: "", focus() {}, querySelectorAll: () => [] }),
    addEventListener() {},
    createElement: () => ({ setAttribute() {}, style: {}, getBoundingClientRect: () => ({ width: 0, height: 0 }) }),
    body: { appendChild() {}, classList: { add() {}, remove() {}, toggle() {} } },
    documentElement: { classList: { add() {}, remove() {} } },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const win = {
    addEventListener() {},
    scrollTo() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (fn) => fn(),
    BAPConta: { toast() {}, iniciar() {} },
    BAPOrcamento: null,
    __exp: (o) => { api = o; },
    __ok: () => prontoResolve(),
  };
  const ctx = vm.createContext({
    window: win,
    self: win,
    document: doc,
    location: { hash: "#/", pathname: "/", search: "", href: "http://127.0.0.1/#/" },
    navigator: { userAgent: "node" },
    URLSearchParams,
    Image: class { set src(_) {} },
    fetch: async () => ({
      status: 200,
      ok: true,
      json: async () => (produtosCustom
        ? { gerado_em: "teste", total: produtosCustom.length, sc: {}, produtos: produtosCustom }
        : JSON.parse(PRODUTOS_RAW)),
    }),
    setTimeout,
    clearTimeout,
    console,
  });
  win.document = doc;
  win.window = win;
  vm.runInContext(COMUM_JS, ctx, { filename: "comum.js" });
  const instrumentado = APP_JS.replace(
    "carregar().then(() => { render(); prepararEmSegundoPlano(); })",
    "carregar().then(() => { window.__exp({ buscar }); window.__ok(); })",
  );
  vm.runInContext(instrumentado, ctx, { filename: "app.js" });
  await pronto;
  return api;
}

const cods = (motor, q) => Array.from(motor.buscar(new URLSearchParams("q=" + encodeURIComponent(q))), (p) => p.c);
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

test("1C-05 (base real): Chevrolet Onix retorna todos de GM Onix, Volkswagen Gol contém VW Gol e Mercedes-Benz contém MB", async () => {
  const motor = await carregarMotor();
  const base = JSON.parse(PRODUTOS_RAW).produtos;
  const porCod = new Map(base.map((p) => [p.c, p]));

  const gmOnix = cods(motor, "GM Onix");
  const chevOnix = cods(motor, "Chevrolet Onix");
  const setChev = new Set(chevOnix);
  assert.ok(gmOnix.length > 0, "GM Onix precisa retornar produtos");
  const faltamChev = gmOnix.filter((c) => !setChev.has(c));
  assert.deepEqual(faltamChev, [], `Chevrolet Onix deixou de fora ${faltamChev.length} código(s) de GM Onix`);
  assert.equal(setChev.size, gmOnix.length, "Chevrolet Onix e GM Onix devem retornar exatamente os mesmos códigos");

  const vwGol = cods(motor, "VW Gol");
  const volksGol = cods(motor, "Volkswagen Gol");
  const setVolks = new Set(volksGol);
  assert.ok(vwGol.length > 0, "VW Gol precisa retornar produtos");
  const faltamVolks = vwGol.filter((c) => !setVolks.has(c));
  assert.deepEqual(faltamVolks, [], `Volkswagen Gol deixou de fora ${faltamVolks.length} código(s) de VW Gol`);

  const mb = cods(motor, "MB");
  const mercedesBenz = cods(motor, "Mercedes-Benz");
  const setMerc = new Set(mercedesBenz);
  assert.ok(mb.length > 0, "MB precisa retornar produtos");
  const rxMb = /(^|[^A-Z0-9])MB(?![A-Z0-9])/;
  const mbMontadora = mb.filter((c) => {
    const p = porCod.get(c);
    const txt = norm([p?.mo, p?.a, p?.d].join(" "));
    return rxMb.test(txt) || /MERCEDES/.test(txt);
  });
  assert.ok(mbMontadora.length > 0);
  const faltamMerc = mbMontadora.filter((c) => !setMerc.has(c));
  assert.deepEqual(faltamMerc, [], `Mercedes-Benz deixou de fora ${faltamMerc.length} código(s) de MB`);
});

test("1C-05 (casos sintéticos): siglas isoladas casam bidirecionalmente sem falso positivo em códigos alfanuméricos", async () => {
  const sint = await carregarMotor([
    { c: "S1", d: "BOMBA DE AGUA LINHA LEVE - VW", a: "Gol 1.0", p: "Bomba" },
    { c: "S2", d: "PEÇA", a: "Codigo VW123", p: "Peça" },
    { c: "S3", d: "TERMINAL", a: "GM Onix", p: "Terminal" },
    { c: "S4", d: "TERMINAL", a: "Chevy 500", p: "Terminal" },
    { c: "S5", d: "TERMINAL", a: "Ref GM200 / 20GM", p: "Terminal" },
    { c: "S6", d: "TERMINAL", a: "MB 709", p: "Terminal" },
    { c: "S7", d: "TERMINAL", a: "Mercedes 1620", p: "Terminal" },
    { c: "S8", d: "TERMINAL", a: "Codigo MB180 / 100MB", p: "Terminal" },
    { c: "S9", d: "TERMINAL", mo: "VOLKS", a: "Polo", p: "Terminal" },
    { c: "S10", d: "TERMINAL", mo: "GMC", a: "Pickup", p: "Terminal" },
  ]);

  assert.deepEqual(new Set(cods(sint, "Volkswagen")), new Set(["S1", "S9"]));
  assert.deepEqual(new Set(cods(sint, "Volks")), new Set(["S1", "S9"]));
  assert.deepEqual(new Set(cods(sint, "Chevrolet")), new Set(["S3", "S4"]));
  assert.deepEqual(new Set(cods(sint, "Chevy")), new Set(["S3", "S4"]));
  assert.deepEqual(new Set(cods(sint, "Mercedes-Benz")), new Set(["S6", "S7"]));
  assert.deepEqual(new Set(cods(sint, "Mercedes Benz")), new Set(["S6", "S7"]));
  assert.deepEqual(new Set(cods(sint, "Mercedes")), new Set(["S6", "S7"]));
});
