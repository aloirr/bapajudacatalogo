/* Testes de regressão de web-site (1C-02 e 1C-03):
   - 1C-02: filtro rápido de tokens antes de serveNoDigitado/anosSemVe em buscas modelo+ano (sem congelamento
     e preservando 100% dos resultados e ordem de relevância).
   - 1C-03: avatar de iniciais sem duplicar logo BAP, breakpoint intermediário 641–900 px mantendo "Upload de dados"
     visível sem overflow, barra fixa acima do rodapé escuro e legibilidade de FOTOS_PRODUTOS.zip em 1366 px.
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
const STYLES_CSS = fs.readFileSync(path.join(SITE, "styles.css"), "utf8");
const DADOS_CSS = fs.readFileSync(path.join(SITE, "admin", "dados", "dados.css"), "utf8");

async function carregarMotorBusca() {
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
    fetch: async () => ({ status: 200, ok: true, json: async () => JSON.parse(PRODUTOS_RAW) }),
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
