#!/usr/bin/env node
/* T-0043 (pergunta 47): a busca trata hífen e espaço como iguais. Harness do testes, independente do harness do web-site.
   Compara o controle (origin/main) e o candidato (branch do web-site) servidos com o MESMO produtos.json, dirigindo a
   tela com o Playwright (campo q digitado + Enter; faixa Meu veículo pelas listas), e compara a lista de códigos inteira
   (entradas e saídas, e a ordem), não só a contagem.

   Uso: node testes/T-0043/comparar_busca.cjs <url-controle> <url-candidato> <json> [pasta-prints]
     ex.: python3 -m http.server 8101 -d <controle>/site ; python3 -m http.server 8102 -d <candidato>/site
          node testes/T-0043/comparar_busca.cjs http://localhost:8101 http://localhost:8102 site/data/produtos.json testes/prints/T-0043
   Saída: testes/T-0043/resultado.json e o resumo no console. Código 0 se tudo bateu, 1 se algo falhou. */
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const [CTRL, CAND, JSONP, PRINTS] = process.argv.slice(2);
if (!CTRL || !CAND || !JSONP) { console.error("uso: comparar_busca.cjs <url-controle> <url-candidato> <json> [prints]"); process.exit(2); }
const PRODS = JSON.parse(fs.readFileSync(JSONP, "utf8")).produtos;
const POR = new Map(PRODS.map((p) => [p.c, p]));
const semAc = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
// o texto do produto que a busca de texto lê (tudo menos as referências e o código)
const textoDe = (p) => semAc(Object.entries(p).filter(([k]) => k !== "r" && k !== "c").map(([, v]) => (typeof v === "string" ? v : JSON.stringify(v))).join(" | "));

const erros = [];
const falha = (t) => { erros.push(t); console.log("FALHA: " + t); };
const avisos = new Set();

async function abrir(browser, base, larg) {
  const page = await browser.newPage({ viewport: { width: larg, height: larg === 390 ? 844 : 768 } });
  page.__erros = [];
  // o status 4xx/5xx e a falha de rede são conferidos pela URL (response e requestfailed); no console fica o resto.
  // Fora: /api/eu (o serviço de login, que não roda no http.server) e as fontes do Google, que o proxy da nuvem não
  // deixa passar (ERR_TUNNEL_CONNECTION_FAILED), e o serviço de placas no Render ("mais vistos"), que o proxy também
  // bloqueia: viram aviso, iguais no controle e no candidato (o app.js do candidato não mexe nisso).
  const externo = (u) => /^https:\/\/(fonts\.(googleapis|gstatic)\.com|bapajudacatalogo-placas\.onrender\.com)\//.test(u);
  page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource:/.test(m.text())) page.__erros.push(m.text()); });
  page.on("pageerror", (e) => page.__erros.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400 && !/\/api\/eu$/.test(r.url())) page.__erros.push(r.status() + " " + r.url()); });
  page.on("requestfailed", (r) => { const t = (r.failure() || {}).errorText + " " + r.url(); if (externo(r.url())) avisos.add(t.replace(/\?.*$/, "").replace(/(fonts\.gstatic\.com)\/.*/, "$1/...")); else page.__erros.push(t); });
  await page.goto(base + "/#/");
  await page.waitForSelector('input[name="q"]', { timeout: 20000 });
  return page;
}
const total = (page) => page.evaluate(() => parseInt(((document.querySelector(".total") || {}).textContent || "").replace(/\D/g, ""), 10) || 0);
async function todos(page) {
  for (let i = 0; i < 500; i++) { const b = await page.$(".mais button"); if (!b) break; await b.click(); await page.waitForTimeout(20); }
  return page.evaluate(() => ({
    total: parseInt(((document.querySelector(".total") || {}).textContent || "").replace(/\D/g, ""), 10) || 0,
    vazio: !!document.querySelector(".vazio"), proximos: !!document.querySelector(".proximos"), hash: location.hash,
    codigos: [...document.querySelectorAll(".lista .item")].map((e) => e.dataset.cod),
  }));
}
async function sw(page) { return page.evaluate(() => document.documentElement.scrollWidth); }

async function digitada(browser, base, q, larg, print) {
  const page = await abrir(browser, base, larg);
  await page.fill('input[name="q"]', q);
  await page.press('input[name="q"]', "Enter");
  await page.waitForFunction(() => /#\/busca/.test(location.hash) && (document.querySelector(".lista .item") || document.querySelector(".vazio")), null, { timeout: 15000 });
  await page.waitForTimeout(300);
  const larguraTela = await sw(page);
  if (print) await page.screenshot({ path: print });
  const r = await todos(page);
  r.sw = larguraTela; r.erros = page.__erros;
  await page.close();
  return r;
}

// faixa Meu veículo: as listas Marca, Modelo, Ano pelo rótulo (label)
async function lista(page, rot) {
  return (await page.evaluateHandle((rot) => [...document.querySelectorAll("#app select")].find((s) => [...(s.labels || [])].some((l) => new RegExp("^\\s*" + rot, "i").test(l.textContent))) || null, rot)).asElement();
}
async function escolher(page, rot, rx) {
  let h = await lista(page, rot);
  if (h && !(await h.isVisible())) { // no celular a faixa pode vir recolhida
    const bt = (await page.evaluateHandle(() => [...document.querySelectorAll('#app button[aria-expanded="false"]')].find((b) => /ve[ií]culo/i.test(b.textContent) && b.offsetParent) || null)).asElement();
    if (bt) { await bt.click(); await page.waitForTimeout(250); }
    h = await lista(page, rot);
  }
  if (!h) throw new Error("lista " + rot + " não achada");
  const op = await h.evaluate((s, src) => { const o = [...s.options].find((x) => x.value && new RegExp(src, "i").test(x.textContent.trim())); return o ? { v: o.value, t: o.textContent.trim() } : null; }, rx.source);
  if (!op) throw new Error(`opção ${rx} não achada em ${rot}`);
  const t0 = await total(page);
  await h.selectOption(op.v);
  await page.waitForFunction((t) => (parseInt(((document.querySelector(".total") || {}).textContent || "").replace(/\D/g, ""), 10) || 0) !== t, t0, { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(400);
  return op.t;
}
async function estruturada(browser, base, modeloRx, ano, larg, print) {
  const page = await abrir(browser, base, larg);
  await page.evaluate(() => { location.hash = "#/busca"; });
  await page.waitForTimeout(600);
  const opcoes = [await escolher(page, "Marca", /^Volkswagen\b/), await escolher(page, "Modelo", modeloRx)];
  if (ano) opcoes.push(await escolher(page, "Ano", new RegExp("^" + ano + "\\b")));
  await page.waitForSelector(".lista .item, .vazio", { timeout: 10000 });
  const larguraTela = await sw(page);
  if (print) { await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: print }); }
  const r = await todos(page);
  r.opcoes = opcoes; r.sw = larguraTela; r.erros = page.__erros;
  await page.close();
  return r;
}

function comparar(nome, a, b) {
  const A = new Set(a.codigos), B = new Set(b.codigos);
  const entram = b.codigos.filter((c) => !A.has(c)), saem = a.codigos.filter((c) => !B.has(c));
  const mesmaOrdem = a.codigos.join() === b.codigos.join();
  return { nome, controle: a.codigos.length, candidato: b.codigos.length, totalTelaCtrl: a.total, totalTelaCand: b.total, entram, saem, mesmaOrdem };
}

(async () => {
  const browser = await chromium.launch();
  const out = { quando: new Date().toISOString(), controle: CTRL, candidato: CAND, gol: [], partida: [], largura: [] };
  const pr = (s, nome, larg) => (PRINTS ? path.join(PRINTS, `${s}-${nome}-${larg}.png`) : null);
  if (PRINTS) fs.mkdirSync(PRINTS, { recursive: true });

  // 1) Gol e Golf: digitada e estruturada, sem ano e com 2010: nada pode entrar nem sair
  const casosGol = [
    ["digitada gol", (s, l, p) => digitada(browser, s, "gol", l, p), "busca-gol"],
    ["digitada golf", (s, l, p) => digitada(browser, s, "golf", l, p), null],
    ["digitada gol 2010", (s, l, p) => digitada(browser, s, "gol 2010", l, p), null],
    ["digitada golf 2010", (s, l, p) => digitada(browser, s, "golf 2010", l, p), null],
    ["estruturada VW › Gol", (s, l, p) => estruturada(browser, s, /^Gol\b(?!f)/, "", l, p), null],
    ["estruturada VW › Golf", (s, l, p) => estruturada(browser, s, /^Golf\b/, "", l, p), null],
    ["estruturada VW › Gol › 2010", (s, l, p) => estruturada(browser, s, /^Gol\b(?!f)/, "2010", l, p), null],
    ["estruturada VW › Golf › 2010", (s, l, p) => estruturada(browser, s, /^Golf\b/, "2010", l, p), "mv-vw-golf-2010"],
  ];
  for (const [nome, f, print] of casosGol) {
    const a = await f(CTRL, 1366, print && pr("controle", print, 1366));
    const b = await f(CAND, 1366, print && pr("candidato", print, 1366));
    const c = comparar(nome, a, b);
    c.opcoes = b.opcoes; c.hash = b.hash;
    c.amostra = b.codigos.slice(0, 5);
    out.gol.push(c);
    if (c.entram.length || c.saem.length) falha(`${nome}: entram ${c.entram.join(",")} | saem ${c.saem.join(",")}`);
    if (!c.mesmaOrdem) falha(`${nome}: mesma lista, ordem diferente`);
    if (a.total !== a.codigos.length || b.total !== b.codigos.length) falha(`${nome}: total da tela diferente da lista (${a.total}/${a.codigos.length}, ${b.total}/${b.codigos.length})`);
    for (const e of a.erros.concat(b.erros)) falha(`${nome}: console ${e}`);
    if (print) for (const [s, base] of [["controle", CTRL], ["candidato", CAND]]) {
      const r = await f(base, 390, pr(s, print, 390));
      out.largura.push({ nome, s, sw: r.sw, n: r.codigos.length });
      if (r.sw > 390) falha(`${nome} ${s} 390: scrollWidth ${r.sw}`);
    }
  }

  // 2) casos de partida: cada código que entra tem o veículo escrito com hífen ou espaço; candidato "c40" = "c-40"
  const casosP = [
    { q: "c40 1990", hif: "c-40 1990", rx: /\bC[\s-]+40\b/, print: "busca-c40-1990" },
    { q: "c40", hif: "c-40", rx: /\bC[\s-]+40\b/ },
    { q: "s10", hif: "s-10", rx: /\bS[\s-]+10\b/ },
    { q: "f1000", hif: "f-1000", rx: /\bF[\s-]+1000\b/ },
    { q: "pickup", hif: "pick-up", rx: /\bPICK[\s-]+UP\b/ },
  ];
  for (const k of casosP) {
    const a = await digitada(browser, CTRL, k.q, 1366, k.print && pr("controle", k.print, 1366));
    const b = await digitada(browser, CAND, k.q, 1366, k.print && pr("candidato", k.print, 1366));
    const ah = await digitada(browser, CTRL, k.hif, 1366);
    const bh = await digitada(browser, CAND, k.hif, 1366);
    const c = comparar(k.q, a, b);
    c.controleHifen = ah.codigos.length; c.candidatoHifen = bh.codigos.length;
    const H = new Set(ah.codigos), B = new Set(b.codigos);
    c.candJuntoMenosCtrlHifen = b.codigos.filter((x) => !H.has(x));
    c.ctrlHifenMenosCandJunto = ah.codigos.filter((x) => !B.has(x));
    c.hifenIgualNosDois = ah.codigos.join() === bh.codigos.join();
    c.provas = c.entram.map((cod) => { const t = textoDe(POR.get(cod) || {}); const m = t.match(new RegExp(".{0,30}" + k.rx.source + ".{0,20}")); return { cod, trecho: m ? m[0] : null }; });
    for (const p of c.provas) if (!p.trecho) falha(`${k.q}: ${p.cod} entrou sem ${k.rx} no texto`);
    if (c.saem.length) falha(`${k.q}: saem ${c.saem.join(",")}`);
    if (c.candJuntoMenosCtrlHifen.length || c.ctrlHifenMenosCandJunto.length) falha(`${k.q}: candidato "${k.q}" ≠ controle "${k.hif}" (+${c.candJuntoMenosCtrlHifen.join(",")} -${c.ctrlHifenMenosCandJunto.join(",")})`);
    if (!c.hifenIgualNosDois) falha(`${k.hif}: a busca com hífen mudou entre controle e candidato`);
    for (const e of a.erros.concat(b.erros, ah.erros, bh.erros)) falha(`${k.q}: console ${e}`);
    out.partida.push(c);
    if (k.print) for (const [s, base] of [["controle", CTRL], ["candidato", CAND]]) {
      const r = await digitada(browser, base, k.q, 390, pr(s, k.print, 390));
      out.largura.push({ nome: k.q, s, sw: r.sw, n: r.codigos.length });
      if (r.sw > 390) falha(`${k.q} ${s} 390: scrollWidth ${r.sw}`);
    }
  }
  await browser.close();
  out.falhas = erros;
  out.avisos = [...avisos];
  for (const a of avisos) console.log("aviso (ambiente): " + a);
  fs.writeFileSync(path.join(__dirname, "resultado.json"), JSON.stringify(out, null, 1));
  for (const c of out.gol) console.log(`${c.nome.padEnd(30)} ctrl ${c.controle} cand ${c.candidato} entram ${c.entram.length} saem ${c.saem.length} ordem ${c.mesmaOrdem ? "igual" : "DIFERENTE"} [${(c.opcoes || []).join(" › ")}] 1ºs ${c.amostra.join(",")}`);
  for (const c of out.partida) console.log(`${c.nome.padEnd(12)} ctrl ${c.controle} cand ${c.candidato} (ctrl hífen ${c.controleHifen}, cand hífen ${c.candidatoHifen}) entram ${c.entram.length} saem ${c.saem.length} cand=ctrl-hífen ${!c.candJuntoMenosCtrlHifen.length && !c.ctrlHifenMenosCandJunto.length}`);
  for (const l of out.largura) console.log(`390px ${l.nome} ${l.s}: scrollWidth ${l.sw} (${l.n} itens)`);
  console.log(erros.length ? `FALHOU (${erros.length})` : "PASSOU");
  process.exit(erros.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
