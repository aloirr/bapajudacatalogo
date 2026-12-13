/* Testes de regressão de web-site (1C-02, 1C-03, 1C-05 e 1C-10):
   - 1C-02: filtro rápido de tokens antes de serveNoDigitado/anosSemVe em buscas modelo+ano (sem congelamento
     e preservando 100% dos resultados e ordem de relevância).
   - 1C-03: avatar de iniciais sem duplicar logo BAP, breakpoint intermediário 641–900 px mantendo "Upload de dados"
     visível sem overflow, barra fixa acima do rodapé escuro e legibilidade de FOTOS_PRODUTOS.zip em 1366 px.
   - 1C-05: expansão bidirecional de APELIDOS (Chevrolet/GM/Chevy, Volkswagen/VW/Volks, Mercedes-Benz/MB/Mercedes)
     e fronteira [A-Z0-9] em RX_MONTADORA.
   - 1C-10: fallback WebP (0.80) e JPEG (0.72) em otimizarImagemBytes quando maior > FOTO_MAX_DIM e JPEG 0.84 não reduz.
   Dono: web-site. */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const SITE = path.dirname(fileURLToPath(import.meta.url));
const PRODUTOS_RAW = fs.readFileSync(path.join(SITE, "data", "produtos.json"), "utf8");
const COMUM_JS = fs.readFileSync(path.join(SITE, "entrar", "comum.js"), "utf8");
const APP_JS = fs.readFileSync(path.join(SITE, "app.js"), "utf8");
const CONTA_JS = fs.readFileSync(path.join(SITE, "conta.js"), "utf8");
const DADOS_JS = fs.readFileSync(path.join(SITE, "admin", "dados", "dados.js"), "utf8");
const STYLES_CSS = fs.readFileSync(path.join(SITE, "styles.css"), "utf8");
const DADOS_CSS = fs.readFileSync(path.join(SITE, "admin", "dados", "dados.css"), "utf8");

async function carregarMotorBusca(produtosCustom = null) {
  let api = null;
  let readyResolve;
  const pronto = new Promise((r) => { readyResolve = r; });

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
    __ok: () => readyResolve(),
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
      json: async () => (produtosCustom ? { gerado_em: "teste", total: produtosCustom.length, sc: {}, produtos: produtosCustom } : JSON.parse(PRODUTOS_RAW)),
    }),
    setTimeout,
    clearTimeout,
    console,
  });
  win.document = doc;
  win.window = win;
  vm.runInContext(COMUM_JS, ctx, { filename: "comum.js" });
  const instrumentado = APP_JS
    .replace("function serveNoDigitado(e, vd) {", "let __sndCalls = 0; function serveNoDigitado(e, vd) { __sndCalls++;")
    .replace(
      "carregar().then(() => { render(); prepararEmSegundoPlano(); })",
      "carregar().then(() => { window.__exp({ buscar, indiceVe, motoModelos, anosSemVeSize: () => ANOS_SEM_VE.size, sndCalls: () => __sndCalls, resetSnd: () => { __sndCalls = 0; } }); window.__ok(); })",
    );
  vm.runInContext(instrumentado, ctx, { filename: "app.js" });
  await pronto;
  // simula o preparo leve em segundo plano já feito na página inicial
  api.indiceVe();
  api.motoModelos();
  return api;
}

let motorPromise = null;
const obterMotor = () => (motorPromise || (motorPromise = carregarMotorBusca()));

test("1C-02: 1a busca modelo+ano (pastilha Hilux 2020) retorna resultados exatos e não dispara anosSemVe em toda a base", async () => {
  const motor = await obterMotor();
  motor.resetSnd();

  const t0 = performance.now();
  const r1 = motor.buscar(new URLSearchParams("q=pastilha%20Hilux%202020"));
  const dt1 = performance.now() - t0;

  assert.deepEqual(
    Array.from(r1, (p) => p.c),
    ["PAF0115", "PAF0528", "PAF0695", "PAF1098", "VEL7555", "SFR30002", "SFR30018", "SFR30036"],
  );
  assert.equal(r1.casaram, 3);
  assert.deepEqual(Array.from(r1.faltam), []);
  // Prova estrutural da correção: antes chamava serveNoDigitado 4.419x e anosSemVe 349x (6,6 s – 29,3 s)
  assert.ok(motor.sndCalls() < 30, `serveNoDigitado rodou ${motor.sndCalls()}x (esperado < 30 vs 4.419 antes)`);
  assert.ok(motor.anosSemVeSize() < 20, `anosSemVe disparou em ${motor.anosSemVeSize()} produtos (esperado < 20)`);
  assert.ok(dt1 < 1500, `1a busca demorou ${dt1.toFixed(1)} ms (esperado < 1500 ms)`);

  const t1 = performance.now();
  const r2 = motor.buscar(new URLSearchParams("q=pastilha%20Hilux%202020"));
  const dt2 = performance.now() - t1;
  assert.deepEqual(Array.from(r2, (p) => p.c), Array.from(r1, (p) => p.c));
  assert.ok(dt2 < 400, `2a busca demorou ${dt2.toFixed(1)} ms (esperado < 400 ms)`);
});

test("1C-02: paridade integral de buscas com/sem ano, acentos, código exato, ordem de palavras e moto", async () => {
  const motor = await obterMotor();
  const cods = (qs) => Array.from(motor.buscar(new URLSearchParams(qs)), (p) => p.c);

  // Código exato (com e sem hífen, e combinado com modelo/ano divergente)
  assert.deepEqual(cods("q=PAF0115"), ["PAF0115"]);
  assert.deepEqual(cods("q=PAF-0115"), ["PAF0115"]);
  assert.deepEqual(cods("q=PAF0115%20Hilux%202020"), ["PAF0115"]);
  assert.deepEqual(cods("q=PAF0115%20Gol%201995"), ["PAF0115"]);

  // Paridade entre busca digitada e filtro de veículo
  assert.deepEqual(
    cods("vm=TOYOTA&vmo=Hilux&va=2020&q=pastilha"),
    cods("q=pastilha%20Hilux%202020"),
  );

  // Ordem das palavras preservada
  const onixA = cods("q=amortecedor%20dianteiro%20Onix");
  const onixB = cods("q=onix%20dianteiro%20amortecedor");
  assert.equal(onixA.length, 10);
  assert.deepEqual(onixA, onixB);

  // Moto antes de caminhão
  const titan = cods("q=filtro%20titan");
  assert.equal(titan.length, 8);
  assert.equal(titan[0], "FAR6365");

  // Acentos 100% simétricos
  for (const [com, sem, qtd] of [
    ["câmara", "camara", 39],
    ["direção", "direcao", 615],
    ["suspensão", "suspensao", 1150],
    ["dobló", "doblo", 106],
  ]) {
    const a = cods("q=" + encodeURIComponent(com));
    const b = cods("q=" + encodeURIComponent(sem));
    assert.equal(a.length, qtd, `${com}: esperado ${qtd}, veio ${a.length}`);
    assert.deepEqual(a, b, `assimetria entre ${com} e ${sem}`);
  }

  // Busca modelo+ano sem resultado mantém aviso semTipo e só avalia candidatos do tipo
  motor.resetSnd();
  const sem = motor.buscar(new URLSearchParams("q=bomba%20combustivel%20polo%202026"));
  assert.equal(sem.length, 0);
  assert.ok(sem.semTipo && sem.semTipo.modelo === "Polo" && sem.semTipo.ano === 2026);
  assert.ok(motor.sndCalls() < 120, `bomba combustivel polo 2026 chamou serveNoDigitado ${motor.sndCalls()}x`);

  // Outra busca peça+modelo+ano exata e com poucas chamadas a serveNoDigitado
  motor.resetSnd();
  const gol = motor.buscar(new URLSearchParams("q=amortecedor%20gol%202010"));
  assert.equal(gol.length, 6);
  assert.equal(gol[0].c, "AMT7002");
  assert.ok(motor.sndCalls() < 30, `amortecedor gol 2010 chamou serveNoDigitado ${motor.sndCalls()}x`);
});

test("1C-03: site/conta.js gera avatar de iniciais sem duplicar logo BAP e preserva logo própria quando temLogo=true", async () => {
  async function montarConta(eu, pathname = "/admin/dados") {
    const caixa = {
      hidden: true,
      innerHTML: "",
      addEventListener() {},
      querySelector(sel) {
        if (sel === ".conta-bt") return { getAttribute: () => "false", setAttribute() {}, addEventListener() {}, focus() {} };
        if (sel === ".conta-menu") return { hidden: true };
        if (sel === ".sair") return { addEventListener() {} };
        return null;
      },
    };
    const navLinks = [{ href: "/#/" }, { href: "/#/busca" }, { href: "/#/sobre" }];
    const nav = {
      querySelector: (sel) => navLinks.find((l) => "." + l.className === sel) || null,
      get lastElementChild() { return navLinks[navLinks.length - 1]; },
      insertBefore(el, ref) {
        const idx = navLinks.indexOf(ref);
        navLinks.splice(idx < 0 ? navLinks.length : idx, 0, el);
      },
    };
    const classes = new Set();
    const doc = {
      getElementById: (id) => (id === "conta" ? caixa : null),
      querySelector: (sel) => (sel === ".topo .menu" ? nav : null),
      createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }),
      addEventListener() {},
      body: { classList: { add: (c) => classes.add(c) } },
      hidden: false,
    };
    const win = {
      addEventListener() {},
      scrollTo() {},
    };
    const ctx = vm.createContext({
      window: win,
      self: win,
      document: doc,
      location: { pathname, search: "", hash: "", replace() {} },
      fetch: async () => ({ status: 200, ok: true, json: async () => eu, text: async () => JSON.stringify(eu) }),
      sessionStorage: { getItem: () => null, removeItem() {} },
      Blob,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      console,
    });
    win.document = doc;
    win.window = win;
    vm.runInContext(COMUM_JS, ctx, { filename: "comum.js" });
    vm.runInContext(CONTA_JS, ctx, { filename: "conta.js" });
    await win.BAPConta.eu;
    await new Promise((r) => setTimeout(r, 10));
    return { caixa, navLinks, classes };
  }

  // Admin sem logo própria: avatar AD, sem duplicar logo BAP, com Upload de dados ativo no menu
  const adm = await montarConta({ usuario: "admin", nome: "Administrador", empresa: "BAP AUTOPARTS", admin: true, estoque: true, temLogo: false, trocarSenha: false });
  assert.match(adm.caixa.innerHTML, /<span class="conta-avatar" aria-hidden="true">AD<\/span>/);
  assert.doesNotMatch(adm.caixa.innerHTML, /logo_escuro\.png/);
  const linkDados = adm.navLinks.find((l) => l.className === "menu-dados");
  assert.ok(linkDados, "link Upload de dados deve ser inserido no menu do admin");
  assert.equal(linkDados.attrs["aria-current"], "page");

  // Vendedor com dois nomes: iniciais JV
  const vend = await montarConta({ usuario: "bap.vendedor", nome: "João Vendedor", empresa: "BAP AUTOPARTS", admin: false, estoque: true, temLogo: false, trocarSenha: false }, "/estoque");
  assert.match(vend.caixa.innerHTML, /<span class="conta-avatar" aria-hidden="true">JV<\/span>/);

  // Cliente com logo própria: mantém /api/eu/logo com fallback via dataset (sem interpolação JS no onerror)
  const cli = await montarConta({ usuario: "cli", nome: "Maria Silva", empresa: "AUTO PECAS DEMO", admin: false, estoque: false, temLogo: true, trocarSenha: false }, "/");
  assert.match(cli.caixa.innerHTML, /<span class="conta-logo"><img src="\/api\/eu\/logo"/);
  assert.match(cli.caixa.innerHTML, /data-ini="MS"/);
  assert.match(cli.caixa.innerHTML, /data-cls="conta-avatar"/);
  assert.match(cli.caixa.innerHTML, /data-cls="conta-avatar conta-avatar-g"/);
  assert.match(cli.caixa.innerHTML, /this\.dataset\.ini/);
  assert.match(cli.caixa.innerHTML, /this\.dataset\.cls/);

  // Nome com apóstrofo/pontuação (ex.: D'Angelo): iniciais sanitizadas sem aspa/&#39; (tanto sem logo quanto com logo)
  const dang = await montarConta({ usuario: "dangelo", nome: "D'Angelo", empresa: "AUTO PECAS DEMO", admin: false, estoque: false, temLogo: false, trocarSenha: false }, "/");
  assert.match(dang.caixa.innerHTML, /<span class="conta-avatar" aria-hidden="true">DA<\/span>/);
  assert.match(dang.caixa.innerHTML, /<span class="conta-avatar conta-avatar-g" aria-hidden="true">DA<\/span>/);
  assert.doesNotMatch(dang.caixa.innerHTML, /data-ini="[^"]*['&#]/);

  const dangLogo = await montarConta({ usuario: "dangelo", nome: "D'Angelo", empresa: "AUTO PECAS DEMO", admin: false, estoque: false, temLogo: true, trocarSenha: false }, "/");
  assert.match(dangLogo.caixa.innerHTML, /data-ini="DA"/);
  assert.doesNotMatch(dangLogo.caixa.innerHTML, /data-ini="[^"]*['&#]/);
  assert.doesNotMatch(dangLogo.caixa.innerHTML, /onerror="[^"]*&#39;/);
  assert.match(dangLogo.caixa.innerHTML, /<b>D&#39;Angelo<\/b>/);

  // Constante morta LOGO_BAP removida de site/conta.js
  assert.doesNotMatch(CONTA_JS, /\bLOGO_BAP\b/);
});

test("1C-03: CSS preserva .conta-avatar em .conta-cab, restringe 641–900 px e aplica 44px + safe-area em dados.css", () => {
  // .conta-cab não pode sobrescrever .conta-avatar / .conta-avatar-g
  assert.match(STYLES_CSS, /\.conta-cab\s*>\s*div\s+span:not\(\.tag\)\s*\{/);
  assert.doesNotMatch(STYLES_CSS, /\.conta-cab\s+span:not\(\.tag\)\s*\{/);
  assert.match(STYLES_CSS, /\.conta-avatar\s*\{[^}]*color:\s*var\(--escuro\);[^}]*display:\s*inline-flex;/s);
  assert.match(STYLES_CSS, /\.conta-avatar-g\s*\{[^}]*font-size:\s*16px;/s);

  // Breakpoint intermediário restrito a 641–900 px (sem vazar para <= 640 px)
  const marcador = STYLES_CSS.indexOf("Breakpoint intermediário (641–900 px");
  assert.ok(marcador >= 0, "bloco do breakpoint intermediário 641–900 px deve existir em site/styles.css");
  const ini900 = STYLES_CSS.indexOf("@media (min-width: 641px) and (max-width: 900px)", marcador);
  assert.ok(ini900 >= 0, "media query intermediária deve restringir min-width: 641px e max-width: 900px");
  const fim900 = STYLES_CSS.indexOf("@media (max-width: 640px)", ini900);
  const bloco900 = STYLES_CSS.slice(ini900, fim900);
  assert.match(bloco900, /\.logado \.marca span\s*\{\s*display:\s*none;/);
  assert.match(bloco900, /\.conta-bt \.conta-nome/);
  assert.doesNotMatch(bloco900, /\.menu-dados\s*\{\s*display:\s*none/);
  assert.match(STYLES_CSS, /\.menu a\[aria-current="page"\]/);

  // Barra fixa acima do rodapé escuro + safe-area-inset-bottom + .rodape-topo >= 44 px + FOTOS_PRODUTOS.zip sem corte
  assert.match(DADOS_CSS, /--cat-altura-rodape:/);
  const rodapeTopo = DADOS_CSS.match(/body\.pg-dados\s+\.rodape-topo\s*\{\s*width:\s*(\d+)px;\s*height:\s*(\d+)px;/);
  assert.ok(rodapeTopo, "regra body.pg-dados .rodape-topo com width e height explícitos deve existir");
  assert.ok(Number(rodapeTopo[1]) >= 44 && Number(rodapeTopo[2]) >= 44, `.rodape-topo deve ser >= 44x44px (veio ${rodapeTopo[1]}x${rodapeTopo[2]})`);
  assert.match(DADOS_CSS, /body\.pg-dados\s+\.rodape\s*\{[^}]*padding-bottom:\s*env\(safe-area-inset-bottom,\s*0px\);/s);
  assert.match(DADOS_CSS, /\.dados-barra-rodape\s*\{[^}]*position:\s*fixed;[^}]*bottom:\s*calc\(var\(--cat-altura-rodape\)\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\);/s);
  assert.match(DADOS_CSS, /\.dados-pg\s*\{[^}]*padding:[^;]*env\(safe-area-inset-bottom,\s*0px\)/s);
  assert.match(DADOS_CSS, /\.dados-barra-in\s*\{[^}]*justify-content:\s*flex-start;/s);
  assert.match(DADOS_CSS, /\.dados-drop-tit\s*>\s*span\s*\{[^}]*text-overflow:\s*ellipsis;/s);
});

test("1C-05: expansão bidirecional de APELIDOS e fronteira alfanumérica em RX_MONTADORA", async () => {
  const motorReal = await obterMotor();
  const cods = (m, q) => Array.from(m.buscar(new URLSearchParams("q=" + encodeURIComponent(q))), (p) => p.c);

  const gmOnix = cods(motorReal, "GM Onix");
  const chevOnix = new Set(cods(motorReal, "Chevrolet Onix"));
  assert.ok(gmOnix.length > 0);
  for (const c of gmOnix) assert.ok(chevOnix.has(c), `Chevrolet Onix deve conter ${c} de GM Onix`);
  assert.equal(chevOnix.size, gmOnix.length, "Chevrolet Onix e GM Onix devem retornar os mesmos códigos");

  const vwGol = cods(motorReal, "VW Gol");
  const volksGol = new Set(cods(motorReal, "Volkswagen Gol"));
  assert.ok(vwGol.length > 0);
  for (const c of vwGol) assert.ok(volksGol.has(c), `Volkswagen Gol deve conter ${c} de VW Gol`);

  const mb = cods(motorReal, "MB");
  const mercedesBenz = new Set(cods(motorReal, "Mercedes-Benz"));
  assert.ok(mb.length > 0);
  const prodsReal = new Map(JSON.parse(PRODUTOS_RAW).produtos.map((p) => [p.c, p]));
  const rxMb = /(^|[^A-Z0-9])MB(?![A-Z0-9])/;
  const normTxt = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
  for (const c of mb) {
    const p = prodsReal.get(c);
    // Produtos de outras montadoras cujo código OEM de referência começa com "MB" (ex.: Mitsubishi OEM "MB 892982") não são Mercedes-Benz
    if (!rxMb.test(normTxt([p?.mo, p?.a, p?.d].join(" "))) && !/MERCEDES/i.test([p?.mo, p?.a, p?.d].join(" "))) continue;
    assert.ok(mercedesBenz.has(c), `Mercedes-Benz deve conter ${c} de MB`);
  }

  // Casos sintéticos cobrindo todas as direções e proteção contra falsos positivos alfanuméricos
  const sint = await carregarMotorBusca([
    { c: "T1", d: "BOMBA DE AGUA LINHA LEVE - VW", a: "Gol 1.0", p: "Bomba" },
    { c: "T2", d: "TERMINAL", a: "VW123 modelo codigo", p: "Terminal" },
    { c: "T3", d: "TERMINAL", a: "GM Onix 1.0", p: "Terminal" },
    { c: "T4", d: "TERMINAL", a: "Chevy 500 1.6", p: "Terminal" },
    { c: "T5", d: "TERMINAL", a: "Peça GM200 e 20GM", p: "Terminal" },
    { c: "T6", d: "TERMINAL", a: "MB 709 freio", p: "Terminal" },
    { c: "T7", d: "TERMINAL", a: "Mercedes 1620", p: "Terminal" },
    { c: "T8", d: "TERMINAL", a: "Codigo MB180 e 100MB", p: "Terminal" },
    { c: "T9", d: "TERMINAL", mo: "VOLKS", a: "Polo", p: "Terminal" },
    { c: "T10", d: "TERMINAL", mo: "GMC", a: "Pickup", p: "Terminal" },
  ]);

  assert.deepEqual(cods(sint, "Volkswagen"), ["T1", "T9"]);
  assert.deepEqual(cods(sint, "Volks"), ["T1", "T9"]);
  assert.deepEqual(cods(sint, "VW"), ["T1", "T2", "T9"]);
  assert.deepEqual(cods(sint, "Chevrolet"), ["T3", "T4"]);
  assert.deepEqual(cods(sint, "Chevy"), ["T4", "T3"]);
  assert.deepEqual(cods(sint, "GM"), ["T3", "T5", "T4"]);
  assert.deepEqual(cods(sint, "Mercedes-Benz"), ["T7", "T6"]);
  assert.deepEqual(cods(sint, "Mercedes Benz"), ["T7", "T6"]);
  assert.deepEqual(cods(sint, "Mercedes"), ["T7", "T6"]);
  assert.deepEqual(cods(sint, "MB"), ["T6", "T8", "T7"]);
});

test("1C-10: otimizarImagemBytes tenta WebP (0.80) e JPEG (0.72) quando maior > FOTO_MAX_DIM e JPEG 0.84 não reduz", async () => {
  const mkMagic = (tipo, len) => {
    const b = new Uint8Array(len);
    if (tipo === "image/jpeg") { b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; }
    else if (tipo === "image/png") { b[0] = 0x89; b[1] = 0x50; b[2] = 0x4e; b[3] = 0x47; }
    else if (tipo === "image/webp") {
      b[0] = 0x52; b[1] = 0x49; b[2] = 0x46; b[3] = 0x46;
      b[8] = 0x57; b[9] = 0x45; b[10] = 0x42; b[11] = 0x50;
    }
    return b;
  };

  async function executarOtim({ width, height, orig, mapaToBlob }) {
    const chamadas = [];
    const elFake = () => ({
      hidden: false, disabled: false, textContent: "", innerHTML: "", value: "", className: "",
      style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, addEventListener() {},
      closest: () => null, focus() {}, querySelectorAll: () => [], showModal() {}, close() {},
    });
    const elems = new Map();
    const doc = {
      getElementById: (id) => { if (!elems.has(id)) elems.set(id, elFake()); return elems.get(id); },
      querySelector: () => elFake(),
      addEventListener() {},
      createElement: (tag) => {
        if (tag !== "canvas") return elFake();
        return {
          width: 0,
          height: 0,
          getContext: () => ({ fillStyle: "", fillRect() {}, drawImage() {} }),
          toBlob(cb, mime, qual) {
            chamadas.push([mime, qual]);
            const res = mapaToBlob(mime, qual);
            cb(res ? { arrayBuffer: async () => res.buffer.slice(res.byteOffset, res.byteOffset + res.byteLength) } : null);
          },
        };
      },
    };
    const win = { addEventListener() {}, BAP: { esc: (s) => String(s ?? ""), api: async () => ({ status: 200, dados: {} }) } };
    const ctx = vm.createContext({
      window: win,
      self: win,
      document: doc,
      location: { pathname: "/admin/dados", replace() {} },
      Blob,
      URL: { createObjectURL: () => "blob:1", revokeObjectURL() {} },
      createImageBitmap: async () => ({ width, height, close() {} }),
      fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
      AbortController,
      DOMException,
      TextDecoder,
      Uint8Array,
      DataView,
      setTimeout,
      clearTimeout,
      console,
    });
    win.document = doc;
    win.window = win;
    const codigo = DADOS_JS.replace(
      "  renderSelecao();\n  carregar();\n})();",
      "  window.__otimizar = otimizarImagemBytes;\n})();",
    );
    vm.runInContext(codigo, ctx, { filename: "dados.js" });
    const saida = await win.__otimizar(orig, "image/webp");
    return { saida, chamadas };
  }

  const orig = mkMagic("image/webp", 220 * 1024);

  // 1) maior > 1200 e JPEG 0.84 >= original -> escolhe WebP 0.80 quando for menor válido
  {
    const { saida, chamadas } = await executarOtim({
      width: 2400,
      height: 1800,
      orig,
      mapaToBlob: (m, q) => {
        if (m === "image/jpeg" && q === 0.84) return mkMagic("image/jpeg", 240 * 1024);
        if (m === "image/webp" && q === 0.80) return mkMagic("image/webp", 150 * 1024);
        if (m === "image/jpeg" && q === 0.72) return mkMagic("image/jpeg", 180 * 1024);
        return null;
      },
    });
    assert.deepEqual(chamadas, [["image/jpeg", 0.84], ["image/webp", 0.80], ["image/jpeg", 0.72]]);
    assert.equal(saida.byteLength, 150 * 1024);
    assert.equal(saida[8], 0x57); // WEBP
  }

  // 2) maior > 1200 e JPEG 0.72 < WebP 0.80 -> escolhe JPEG 0.72 (o menor válido)
  {
    const { saida } = await executarOtim({
      width: 2400,
      height: 1800,
      orig,
      mapaToBlob: (m, q) => {
        if (m === "image/jpeg" && q === 0.84) return mkMagic("image/jpeg", 250 * 1024);
        if (m === "image/webp" && q === 0.80) return mkMagic("image/webp", 190 * 1024);
        if (m === "image/jpeg" && q === 0.72) return mkMagic("image/jpeg", 145 * 1024);
        return null;
      },
    });
    assert.equal(saida.byteLength, 145 * 1024);
    assert.equal(saida[0], 0xff); // JPEG
  }

  // 3) WebP retorna buffer inválido/corrompido -> ignora inválido e fica com JPEG 0.72 válido < original
  {
    const { saida } = await executarOtim({
      width: 2000,
      height: 1000,
      orig,
      mapaToBlob: (m, q) => {
        if (m === "image/jpeg" && q === 0.84) return mkMagic("image/jpeg", 230 * 1024);
        if (m === "image/webp" && q === 0.80) return new Uint8Array(64 * 1024); // magic bytes inválidos
        if (m === "image/jpeg" && q === 0.72) return mkMagic("image/jpeg", 170 * 1024);
        return null;
      },
    });
    assert.equal(saida.byteLength, 170 * 1024);
    assert.equal(saida[0], 0xff);
  }

  // 4) maior > 1200 e nenhuma opção reduz abaixo do original -> preserva original
  {
    const { saida } = await executarOtim({
      width: 2000,
      height: 1500,
      orig,
      mapaToBlob: (m, q) => {
        if (m === "image/jpeg" && q === 0.84) return mkMagic("image/jpeg", 260 * 1024);
        if (m === "image/webp" && q === 0.80) return mkMagic("image/webp", 225 * 1024);
        if (m === "image/jpeg" && q === 0.72) return mkMagic("image/jpeg", 220 * 1024);
        return null;
      },
    });
    assert.equal(saida, orig);
  }

  // 5) maior <= 1200 e JPEG 0.84 >= original -> não aciona fallback e mantém original
  {
    const { saida, chamadas } = await executarOtim({
      width: 1200,
      height: 900,
      orig,
      mapaToBlob: () => mkMagic("image/jpeg", 240 * 1024),
    });
    assert.deepEqual(chamadas, [["image/jpeg", 0.84]]);
    assert.equal(saida, orig);
  }
});

test("Onda 2 (V4): 1C-04, 1C-06, 1C-07, 1C-08, 1C-09, UX-3C-01, UX-3C-02 e RD-3C-04", () => {
  const ADMIN_CSS = fs.readFileSync(path.join(SITE, "admin", "admin.css"), "utf8");
  const PDFS_HTML = fs.readFileSync(path.join(SITE, "admin", "pdfs", "index.html"), "utf8");
  const USUARIOS_HTML = fs.readFileSync(path.join(SITE, "admin", "usuarios", "index.html"), "utf8");
  const DADOS_HTML = fs.readFileSync(path.join(SITE, "admin", "dados", "index.html"), "utf8");

  // 1C-04: degradê --g-catalogo, .conta-bt com fundo rgba(22, 32, 42, 0.36) e .cab-pdf span em #FFFFFF
  assert.match(STYLES_CSS, /--g-catalogo:\s*linear-gradient\(90deg,\s*var\(--escuro\)\s*0%,\s*var\(--texto\)\s*55%,\s*color-mix\(in srgb,\s*var\(--verde-esc\)\s*85%,\s*var\(--escuro\)\)\s*100%\);/);
  assert.match(STYLES_CSS, /\.conta-bt\s*\{[^}]*background:\s*rgba\(22,\s*32,\s*42,\s*0\.36\);/s);
  assert.match(STYLES_CSS, /\.cab-pdf span\s*\{[^}]*color:\s*#FFFFFF;/s);

  // 1C-06: /admin/pdfs estica última linha com flex-wrap em 641, 1366 e 1920 px
  assert.match(ADMIN_CSS, /\.pdfs\s*\{\s*display:\s*flex;\s*flex-wrap:\s*wrap;\s*gap:\s*16px;\s*width:\s*100%;\s*\}/);
  assert.match(ADMIN_CSS, /\.pdf\s*\{\s*flex:\s*1 1 calc\(33\.333% - 11px\);/);
  assert.match(ADMIN_CSS, /@media \(max-width:\s*1180px\) and \(min-width:\s*641px\)\s*\{\s*\.pdf\s*\{\s*flex:\s*1 1 calc\(50% - 8px\);/);
  assert.match(ADMIN_CSS, /@media \(max-width:\s*640px\)\s*\{[^}]*\.pdf\s*\{\s*flex:\s*1 1 100%;/s);

  // 1C-06 + UX-3C-02 + RD-3C-04: PDF da ficha (LEVE TAMBÉM 100% horizontal, hierarquia corrigida e rodapé limpo Manaus)
  const iniPrint = STYLES_CSS.indexOf("@media print {");
  const blocoPrint = STYLES_CSS.slice(iniPrint, STYLES_CSS.indexOf("\n/* ===== Início", iniPrint));
  assert.match(blocoPrint, /\.itens-rel\s*\{\s*display:\s*flex;\s*flex-wrap:\s*wrap;[^}]*width:\s*100%;\s*\}/);
  assert.match(blocoPrint, /\.itens-rel\s*>\s*li\s*\{\s*flex:\s*1 1 60mm;/);
  assert.match(blocoPrint, /\.item-rel\s*\{\s*width:\s*100%;/);
  assert.match(blocoPrint, /\.item-rel b\s*\{\s*font-size:\s*8\.5pt;/);
  assert.match(blocoPrint, /\.rel-txt span\s*\{\s*font-size:\s*8pt;/);
  assert.doesNotMatch(blocoPrint, /\.item-rel b,\s*\.rel-txt span[^{]*font-size:\s*12px/);
  assert.match(APP_JS, /<div class="so-impressao rod-pdf">Catálogo BAP AUTOPARTS\$\{BASE\.gerado_em \? " · Atualizado em " \+ esc\(BASE\.gerado_em\) \+ " \(Manaus\)" : ""\} · As fotos são ilustrativas\.<\/div>/);
  assert.doesNotMatch(APP_JS, /rod-pdf">[^<]*\$\{esc\(link\)\}/);

  // 1C-07: /admin/usuarios move #us-criar do topo para a barra fixa do rodapé (#barra-usuarios-rodape)
  assert.match(USUARIOS_HTML, /<body class="pg-conta pg-usuarios">/);
  const topoUsu = USUARIOS_HTML.slice(USUARIOS_HTML.indexOf('id="us-barra-topo"'), USUARIOS_HTML.indexOf('id="us-total"'));
  assert.doesNotMatch(topoUsu, /id="us-criar"/, "#us-criar não deve ficar na barra superior");
  const rodUsu = USUARIOS_HTML.slice(USUARIOS_HTML.indexOf('id="barra-usuarios-rodape"'), USUARIOS_HTML.indexOf('<footer class="rodape">'));
  assert.match(rodUsu, /id="us-criar"[^>]*>\+ Criar usuário<\/button>/, "#us-criar deve ficar na barra fixa de rodapé");
  assert.match(ADMIN_CSS, /\.us-barra-rodape\s*\{[^}]*position:\s*fixed;/s);
  assert.match(ADMIN_CSS, /body\.pg-usuarios \.us-barra \.campo\s*\{\s*flex:\s*1 1 100%;\s*max-width:\s*none;\s*\}/);

  // 1C-08 + UX-3C-01: /admin/dados sem truncar FOTOS_PRODUTOS.zip em 1366 px e 2 linhas compactas em 390 px + atalho no menu da conta
  assert.match(DADOS_HTML, /<span>FOTOS_PRODUTOS\.zip<\/span>/);
  assert.match(DADOS_CSS, /\.dados-ext\s*\{\s*padding:\s*2px 5px;\s*font-size:\s*12px;\s*\}/);
  const blocoDados640 = DADOS_CSS.slice(DADOS_CSS.indexOf("@media (max-width: 640px)"));
  assert.match(blocoDados640, /--cat-altura-barra:\s*118px;/);
  assert.match(blocoDados640, /\.dados-barra-in\s*\{[^}]*flex-direction:\s*column;/s);
  assert.match(blocoDados640, /\.dados-barra-esq \.bt\s*\{[^}]*width:\s*100%;/s);
  assert.match(blocoDados640, /\.dados-barra-dir\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*nowrap;/s);
  assert.match(blocoDados640, /\.dados-barra-dir \.bt\s*\{[^}]*min-height:\s*44px;/s);
  assert.match(CONTA_JS, /item\("\/admin\/dados",\s*IC\.upload,\s*"Upload de dados"\)/);

  // 1C-09: zero bastidor "Só o administrador vê esta página" em /admin/usuarios, /admin/pdfs e styles.css
  assert.doesNotMatch(USUARIOS_HTML, /Só o administrador vê esta página|so-admin/i);
  assert.doesNotMatch(PDFS_HTML, /Só o administrador vê esta página|so-admin/i);
  assert.doesNotMatch(STYLES_CSS, /\.so-admin\b/);
});


