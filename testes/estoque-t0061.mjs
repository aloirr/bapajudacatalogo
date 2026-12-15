/* T-0061 · Teste Playwright da nova pesquisa do Estoque (paridade 1:1 com Produtos).
   Dono: testes. Roda contra o serviço real (criarServico) com site/ real, site/data/produtos.json real e uma
   planilha ESTOQUE_BAP.xlsx sintética contendo códigos reais do catálogo + 1 código fora do catálogo (BAP45100),
   além de custo/preço/markup fictícios para comprovar a trava de segurança do vendedor. */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { xlsxFicticio } from "../servicos/login/xlsx-ficticio.mjs";
import { entrarUI } from "./login.mjs";
import { falsa, pedir, criarUsuario, COLS_VENDEDOR, COLS_ADMIN, RX_TELA_INTERNA, sem } from "./estoque-comum.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const CAB = ["DATA", "HORA", "CIDADE", "FILIAL_BAP", "ID_PRODUTO", "COD_FORNECEDOR", "FORNECEDOR", "COD_PRODUTO",
  "DESCRICAO_PRODUTO", "ESTOQUE", "FILIAL_CD", "PPEDIDO", "ORIGEM_CUSTO", "TABELA_CAPITAL", "PRECO_CAPITAL", "TABELA_INTERIOR",
  "PRECO_INTERIOR", "MARKUP_CAPITAL", "MARKUP_INTERIOR", "CATEGORIA", "SISTEMA", "FAMILIA", "LINHA", "SUCATA", "CUSTO_TOTAL"];

const SERIE_DATA = Date.UTC(2026, 11, 10) / 86400000 + 25569;
const SERIE_HORA = (11 * 60 + 23) / 1440;
const lin = (cod, desc, forn, est, cat, sis, fam, li, cid = "BELÉM", fil = "40101005") => ({
  DATA: SERIE_DATA, HORA: SERIE_HORA, CIDADE: cid, FILIAL_BAP: fil, ID_PRODUTO: `ID-${cod}`, COD_FORNECEDOR: `CF-${cod}`,
  FORNECEDOR: forn, COD_PRODUTO: cod, DESCRICAO_PRODUTO: desc, ESTOQUE: est, FILIAL_CD: "40101002",
  PPEDIDO: 14.5, ORIGEM_CUSTO: "NF Compra", TABELA_CAPITAL: "T1", PRECO_CAPITAL: 29.9,
  TABELA_INTERIOR: "T2", PRECO_INTERIOR: 31.9, MARKUP_CAPITAL: 1.85, MARKUP_INTERIOR: 1.95,
  CATEGORIA: cat, SISTEMA: sis, FAMILIA: fam, LINHA: li, SUCATA: 0, CUSTO_TOTAL: 16.2,
});

const LINHAS_T61 = [
  lin("FLU6331", "FILTRO DE ÓLEO", "BAP Filtros", 42, "PEÇAS", "FILTRAÇÃO", "FILTROS DE ÓLEO", "LEVE E PESADA"),
  lin("FLU6006", "FILTRO OLEO LUBRIFICANTE", "BAP Filtros", 27, "PEÇAS", "FILTRAÇÃO", "FILTROS DE ÓLEO", "LEVE"),
  lin("FLU6011", "FILTRO OLEO LUBRIFICANTE", "BAP Filtros", 64, "PEÇAS", "FILTRAÇÃO", "FILTROS DE ÓLEO", "LEVE"),
  lin("FLU6012", "FILTRO OLEO LUBRIFICANTE", "BAP Filtros", 15, "PEÇAS", "FILTRAÇÃO", "FILTROS DE ÓLEO", "LEVE"),
  lin("FLU6014", "FILTRO OLEO LUBRIFICANTE", "BAP Filtros", 0, "PEÇAS", "FILTRAÇÃO", "FILTROS DE ÓLEO", "LEVE"),
  lin("FLU6017", "FILTRO OLEO LUBRIFICANTE", "BAP Filtros", 33, "PEÇAS", "FILTRAÇÃO", "FILTROS DE ÓLEO", "LEVE"),
  lin("KAC11409", "KIT AMORTECEDOR COMPLETO", "BAP Suspensão", 19, "PEÇAS", "SUSPENSÃO", "AMORTECEDORES E KITS", "LEVE"),
  lin("BAP45100", "KIT RELACAO MOTOCICLETA", "BAP Motos", 35, "PEÇAS LINHA MOTO", "TRANSMISSÃO", "KIT RELAÇÃO", "MOTO"),
  lin("FLU6331", "FILTRO DE ÓLEO", "BAP Filtros", 12, "PEÇAS", "FILTRAÇÃO", "FILTROS DE ÓLEO", "LEVE E PESADA", "MANAUS", "40101002"),
];

const portaLivre = () => new Promise((r) => {
  const s = http.createServer();
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); });
});
const cookieDe = (r) => {
  const sc = r.headers["set-cookie"] || [];
  const l = sc.find((x) => x.startsWith("bap_sessao="));
  return l ? l.split(";")[0] : null;
};

const argPrintsIdx = process.argv.indexOf("--prints");
const pastaPrints = argPrintsIdx >= 0 ? process.argv[argPrintsIdx + 1] : null;
if (pastaPrints) fs.mkdirSync(pastaPrints, { recursive: true });

const bufXlsx = xlsxFicticio(CAB, LINHAS_T61);
let srvXlsx = null;
let srv = null;
let pasta = null;
let browser = null;

async function salvarPrint(page, nome, fullPage = true) {
  if (!pastaPrints) return;
  await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(pastaPrints, nome), fullPage });
}

try {
  srvXlsx = http.createServer((req, res) => { res.writeHead(200); res.end(bufXlsx); });
  await new Promise((r) => srvXlsx.listen(0, "127.0.0.1", r));
  const portaX = srvXlsx.address().port;

  const mod = await import(pathToFileURL(path.join(RAIZ, "servicos", "login", "server.mjs")).href);
  const porta = await portaLivre();
  const base = `http://127.0.0.1:${porta}`;
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), "bap-t0061-"));
  const senhaAdmin0 = falsa("admin0");
  srv = await mod.criarServico({
    env: { PASTA_DADOS: pasta, ADMIN_USUARIO: "admin", ADMIN_SENHA_INICIAL: senhaAdmin0, SESSAO_SEGREDO: falsa("seg"), CHAVE_INTERNA: falsa("ch"), ORIGEM_SITE: base },
    estoqueUrl: `http://127.0.0.1:${portaX}/ESTOQUE_BAP.xlsx`,
  });
  await srv.estoquePronto;
  await new Promise((r) => srv.listen(porta, "127.0.0.1", r));

  const eAdm = await pedir(base, "/api/entrar", { metodo: "POST", corpo: { usuario: "admin", senha: senhaAdmin0 } });
  const senhaAdmin = falsa("admin1");
  const tAdm = await pedir(base, "/api/trocar-senha", { metodo: "POST", cookie: cookieDe(eAdm), corpo: { senhaNova: senhaAdmin } });
  assert.equal(tAdm.status, 204);
  const ctxSrv = { base, adm: cookieDe(tAdm), senhas: { admin: senhaAdmin } };
  await criarUsuario(ctxSrv, "vend.t0061", true);

  browser = await chromium.launch();
  const erros = [];

  async function abrirLogado(w, h, usuario) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const reqsEstoque = [];
    page.on("pageerror", (e) => erros.push(`pageerror(${w},${usuario}): ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") erros.push(`console(${w},${usuario}): ${m.text()}`); });
    page.on("request", (req) => { if (req.url().includes("/api/estoque")) reqsEstoque.push(req.url()); });
    await page.route("https://fonts.googleapis.com/**", (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
    await page.route("https://fonts.gstatic.com/**", (r) => r.fulfill({ status: 200, body: "" }));
    await page.route("https://bapajudacatalogo-placas.onrender.com/veiculo", (r) => r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ montadora: "VW", modelo: "VW/GOL 1.6 MSI", modelo_lista: ["GOL"], ano: "2012", ano_modelo: "2012", motor: "1.6" }),
    }));
    await page.goto(`${base}/estoque`, { waitUntil: "networkidle" });
    await entrarUI(page, usuario, ctxSrv.senhas[usuario]);
    await page.waitForSelector("table.est tbody tr");
    return { ctx, page, reqsEstoque };
  }

  // 1. Vendedor 1366 px: busca "Psl" em Belém, placa ABC1D23 (LGPD), filtros do universo, Limpar filtros
  {
    const { ctx, page, reqsEstoque } = await abrirLogado(1366, 768, "vend.t0061");
    await page.selectOption("#est-filial", "40101005");
    await page.fill("#campo-q", "Psl");
    await page.click('.bq-bt button[type="submit"]');
    await page.waitForFunction(() => document.querySelectorAll("table.est tbody tr").length === 6);

    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
      h1s: document.querySelectorAll("h1").length,
      trilhas: document.querySelectorAll(".est-faixa-cab .trilha").length,
      cols: [...document.querySelectorAll("table.est thead th")].map((x) => x.textContent.trim()),
      cods: [...document.querySelectorAll("table.est .est-cod")].map((x) => x.textContent.trim()),
      motivos: [...document.querySelectorAll("table.est .est-casou")].map((x) => x.textContent.trim()),
      zeros: [...document.querySelectorAll(".filtro-opcoes em")].filter((x) => x.textContent.trim() === "0").length,
      txt: document.querySelector("table.est").innerText,
    }));
    assert.ok(m.sw <= m.iw, `overflow 1366: ${m.sw} > ${m.iw}`);
    assert.equal(m.h1s, 1);
    assert.equal(m.trilhas, 0);
    assert.deepEqual(m.cols, COLS_VENDEDOR);
    assert.deepEqual(m.cods, ["FLU6331", "FLU6006", "FLU6011", "FLU6012", "FLU6014", "FLU6017"]);
    assert.ok(m.motivos.every((x) => /^Ref\.: PSL\d+/i.test(x)));
    assert.equal(m.zeros, 0, "não deve mostrar opções 0 fora do universo");
    assert.ok(!RX_TELA_INTERNA.test(sem(m.txt)), "vendedor não pode ver campos internos");
    assert.ok(!/TECFIL|COFAP|NAKATA|SUNRISE/i.test(m.txt), "não pode exibir marca comercial de terceiro");
    await salvarPrint(page, "01_estoque_psl_belem_1366.png", true);

    // Busca por placa ABC1D23 (LGPD: nunca na URL, storage nem /api/estoque; versão MSI maiúscula)
    await page.fill("#campo-q", "");
    await page.fill("#campo-placa", "ABC1D23");
    await page.click('.bq-bt button[type="submit"]');
    await page.waitForSelector(".mv-placa-grande b");
    await page.waitForFunction(() => [...document.querySelectorAll("table.est .est-cod")].some((x) => x.textContent.trim() === "KAC11409"));
    assert.equal(await page.locator(".mv-placa-grande b").innerText(), "ABC1D23");
    const versaoTxt = await page.locator('#mv-listas select[data-k="vv"] option').first().innerText();
    assert.equal(versaoTxt.trim(), "MSI", "sigla de versão deve permanecer em maiúsculas");
    assert.ok(!page.url().includes("ABC1D23"), "placa não pode ir na URL");
    assert.ok(reqsEstoque.every((u) => !u.includes("ABC1D23")), "placa não pode ir na API /api/estoque");
    const ls = await page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }));
    assert.ok(!ls.includes("ABC1D23"), "placa não pode ir para storage");
    await salvarPrint(page, "03_estoque_placa_1366.png", true);

    // Limpar filtros volta para "Todos os itens"
    await page.click("#limpar-filtros");
    await page.waitForFunction(() => document.querySelectorAll("table.est tbody tr").length === 9);
    assert.equal((await page.locator(".res-topo h2").innerText()).trim(), "Todos os itens");
    await ctx.close();
  }

  // 2. Vendedor 1920 px
  {
    const { ctx, page } = await abrirLogado(1920, 1080, "vend.t0061");
    await page.selectOption("#est-filial", "40101005");
    await page.fill("#campo-q", "Psl");
    await page.click('.bq-bt button[type="submit"]');
    await page.waitForFunction(() => document.querySelectorAll("table.est tbody tr").length === 6);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(sw <= 0, `overflow 1920: ${sw}`);
    await salvarPrint(page, "02_estoque_psl_belem_1920.png", true);
    await ctx.close();
  }

  // 3. Admin 1366 px (23 colunas)
  {
    const { ctx, page } = await abrirLogado(1366, 768, "admin");
    await page.selectOption("#est-filial", "40101005");
    await page.fill("#campo-q", "Psl");
    await page.click('.bq-bt button[type="submit"]');
    await page.waitForFunction(() => document.querySelectorAll("table.est tbody tr").length === 6);
    const cols = await page.$$eval("table.est thead th", (xs) => xs.map((x) => x.textContent.trim()));
    assert.deepEqual(cols, COLS_ADMIN);
    await salvarPrint(page, "04_estoque_admin_1366.png", true);
    await ctx.close();
  }

  // 4. Vendedor 390 px (cartões + sublinha abaixo + modal persistente + select 16px + retorno de foco)
  {
    const { ctx, page } = await abrirLogado(390, 844, "vend.t0061");
    await page.click("#bt-filtrar-cel");
    await page.waitForSelector("dialog.painel-c[open]");
    const modalCheck = await page.evaluate(() => ({
      filialFont: getComputedStyle(document.getElementById("est-filial")).fontSize,
      activeClass: document.activeElement?.className || "",
    }));
    assert.equal(modalCheck.filialFont, "16px");
    assert.ok(!modalCheck.activeClass.includes("painel-x"), "foco inicial não deve ficar no X");
    await page.selectOption("#est-filial", "40101005");
    await page.waitForSelector("dialog.painel-c[open]");
    await page.click(".painel-ok");
    const focoPosFechar = await page.evaluate(() => document.activeElement?.id || "");
    assert.equal(focoPosFechar, "bt-filtrar-cel", "foco deve retornar ao botão Filtrar ao fechar modal");
    await page.fill("#campo-q", "Psl");
    await page.click('.bq-bt button[type="submit"]');
    await page.waitForFunction(() => document.querySelectorAll("table.est tbody tr").length === 6);
    const celInfo = await page.evaluate(() => {
      const sw = document.documentElement.scrollWidth - window.innerWidth;
      const d = document.querySelector("table.est td.est-c-descricao_produto .est-desc-txt")?.getBoundingClientRect();
      const c = document.querySelector("table.est td.est-c-descricao_produto .est-casou")?.getBoundingClientRect();
      return { sw, abaixo: Boolean(d && c && c.top >= d.bottom - 2) };
    });
    assert.ok(celInfo.sw <= 0, `overflow 390: ${celInfo.sw}`);
    assert.equal(celInfo.abaixo, true, "Ref. deve ficar abaixo da descrição no celular");
    await salvarPrint(page, "05_estoque_psl_390.png", false);

    // Reabre modal de filtros no 390 px, valida persistência ao marcar Somente com estoque
    await page.click("#bt-filtrar-cel");
    await page.waitForSelector("dialog.painel-c[open]");
    await salvarPrint(page, "06_estoque_filtros_modal_390.png", false);
    await page.click("#est-com");
    await page.waitForFunction(() => document.querySelector(".painel-ok")?.textContent?.includes("Ver 5 itens"));
    assert.equal(await page.locator("dialog.painel-c[open]").count(), 1, "modal deve seguir aberto ao filtrar");
    await ctx.close();
  }

  // 5. Admin 390 px (+ Detalhes sem overflow)
  {
    const { ctx, page } = await abrirLogado(390, 844, "admin");
    await page.fill("#campo-q", "Psl");
    await page.click('.bq-bt button[type="submit"]');
    await page.waitForFunction(() => document.querySelectorAll("table.est tbody tr").length >= 6);
    await salvarPrint(page, "07_estoque_admin_390.png", false);
    await page.locator(".est-bt-mais").first().click();
    const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(sw <= 0, `overflow admin 390 + Detalhes: ${sw}`);
    await ctx.close();
  }

  assert.deepEqual(erros, [], `erros de console/página: ${erros.join("; ")}`);
  console.log("T-0061 PLAYWRIGHT REAL OK (1366, 1920 e 390 px · vendedor e admin · placa LGPD · modal persistente)");
} finally {
  if (browser) await browser.close();
  if (srv) { srv.closeAllConnections?.(); srv.close(); }
  if (srvXlsx) { srvXlsx.closeAllConnections?.(); srvXlsx.close(); }
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
}
