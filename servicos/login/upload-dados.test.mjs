// Testes da aba Upload de dados (/api/admin/dados) — T-0057.
// Todos os dados são 100% fictícios (zero dado real de cliente, preço ou estoque).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarServico } from './server.mjs';
import { formatarDataManaus, processarProdutosUpload } from './upload-dados.mjs';
import { xlsxFicticio, zipar } from './xlsx-ficticio.mjs';

const SENHA_ADMIN = 'Admin#2026!';
const SENHA_ADMIN_NOVA = 'Admin#2026@Nova';
const SENHA_USER = 'Teste#2026!';
const SEGREDO = 'segredo-de-teste-com-mais-de-dezesseis-caracteres';

function xlsxComAbas(abas) {
  const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const letra = (i) => (i < 26 ? String.fromCharCode(65 + i) : letra(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
  const cel = (ref, v) => {
    if (v === null || v === undefined) return `<c r="${ref}"/>`;
    if (typeof v === 'number') return `<c r="${ref}" t="n"><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(v)}</t></is></c>`;
  };
  const arquivos = { '[Content_Types].xml': '<Types/>' };
  const sheetsXml = [];
  const relsXml = [];
  abas.forEach(({ nome, cabecalho, linhas }, idx) => {
    const num = idx + 1;
    const rows = [cabecalho.map((h, i) => cel(`${letra(i)}1`, h)).join('')];
    linhas.forEach((l, k) => rows.push(cabecalho.map((h, i) => cel(`${letra(i)}${k + 2}`, l[h])).join('')));
    const sheet = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
      + rows.map((r, i) => `<row r="${i + 1}">${r}</row>`).join('') + '</sheetData></worksheet>';
    sheetsXml.push(`<sheet name="${xmlEsc(nome)}" sheetId="${num}" r:id="rId${num}"/>`);
    relsXml.push(`<Relationship Id="rId${num}" Type="x" Target="worksheets/sheet${num}.xml"/>`);
    arquivos[`xl/worksheets/sheet${num}.xml`] = sheet;
  });
  arquivos['xl/workbook.xml'] = `<workbook xmlns:r="r"><sheets>${sheetsXml.join('')}</sheets></workbook>`;
  arquivos['xl/_rels/workbook.xml.rels'] = `<Relationships>${relsXml.join('')}</Relationships>`;
  return zipar(arquivos);
}

function xlsxComAba(nomeAba, cabecalho, linhas) {
  return xlsxComAbas([{ nome: nomeAba, cabecalho, linhas }]);
}

async function subir(pastaDados, extra = {}) {
  const site = path.join(pastaDados, '_site');
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), '<html>ok</html>');
  fs.writeFileSync(path.join(site, 'data', 'produtos.json'), JSON.stringify({
    gerado_em: '2026-12-01T10:00:00Z',
    fonte: 'padrao',
    total: 1,
    produtos: [{ c: 'P001', d: 'PECA INICIAL', a: 'Gol 1.0', i: 'P001.jpg', ve: [['VOLKSWAGEN', 'Gol']], vo: 1 }],
  }));
  const srv = await criarServico({
    env: {
      PASTA_DADOS: pastaDados,
      SESSAO_SEGREDO: SEGREDO,
      ADMIN_USUARIO: 'admin',
      ADMIN_SENHA_INICIAL: SENHA_ADMIN,
      CHAVE_INTERNA: 'chave-interna-teste-123',
    },
    pastaSite: site,
    estoqueUrl: null,
    log: () => {},
    ...extra,
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  await srv.estoquePronto;
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  return { srv, base, fechar: () => new Promise((r) => srv.close(r)) };
}

async function req(base, rota, { method = 'GET', cookie = '', body = null, tipo = null } = {}) {
  const headers = { Origin: base };
  if (cookie) headers.Cookie = cookie;
  if (tipo) headers['Content-Type'] = tipo;
  const r = await fetch(base + rota, { method, headers, body, redirect: 'manual' });
  const setCookie = r.headers.get('set-cookie');
  const txt = await r.text();
  let dados = null;
  try { dados = JSON.parse(txt); } catch { /* não JSON */ }
  return { status: r.status, dados, txt, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

async function logarAdmin(base, senha = SENHA_ADMIN) {
  let r = await req(base, '/api/entrar', {
    method: 'POST',
    tipo: 'application/json',
    body: JSON.stringify({ usuario: 'admin', senha }),
  });
  assert.equal(r.status, 200);
  const ck = r.cookie;
  if (r.dados.trocarSenha) {
    r = await req(base, '/api/trocar-senha', {
      method: 'POST',
      cookie: ck,
      tipo: 'application/json',
      body: JSON.stringify({ senhaNova: SENHA_ADMIN_NOVA }),
    });
    assert.equal(r.status, 204);
    return r.cookie;
  }
  return ck;
}

test('T-0057: Upload de dados (/api/admin/dados) — acesso, estoque, histórico, produtos, travas e restauração', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bap-upload-'));
  const app = await subir(dir);
  try {
    const ckAdmin = await logarAdmin(app.base);

    // Cria usuário vendedor com estoque (não-admin) e CNPJ fictício válido 11222333000181
    const senhaVend = 'Temp#2026!';
    let r = await req(app.base, '/api/usuarios', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({
        usuario: 'vendedor1',
        nome: 'Vendedor Teste',
        empresa: 'Loja Teste',
        senha: senhaVend,
        estoque: true,
        cnpj_cliente: '11222333000181',
      }),
    });
    assert.equal(r.status, 201);
    r = await req(app.base, '/api/entrar', {
      method: 'POST',
      tipo: 'application/json',
      body: JSON.stringify({ usuario: 'vendedor1', senha: senhaVend }),
    });
    assert.equal(r.status, 200);
    const ckVend = (await req(app.base, '/api/trocar-senha', {
      method: 'POST',
      cookie: r.cookie,
      tipo: 'application/json',
      body: JSON.stringify({ senhaNova: SENHA_USER }),
    })).cookie;

    // 1. Não-admin recebe 404 em todas as rotas de Upload de dados
    assert.equal((await req(app.base, '/api/admin/dados', { cookie: ckVend })).status, 404);
    assert.equal((await req(app.base, '/api/admin/dados/estoque', { method: 'POST', cookie: ckVend, body: Buffer.from('x') })).status, 404);
    assert.equal((await req(app.base, '/api/admin/dados/estoque/restaurar', { method: 'POST', cookie: ckVend })).status, 404);

    // 2. Upload de Estoque e Preços (.xlsx) válido aplica na hora e respeita lista branca vendedor × admin
    const cabEst = ['DATA', 'HORA', 'CIDADE', 'FILIAL_BAP', 'COD_PRODUTO', 'DESCRICAO_PRODUTO', 'ESTOQUE', 'PPEDIDO', 'PRECO_CAPITAL'];
    const xlsxEst1 = xlsxFicticio(cabEst, [
      { DATA: '10/12/2026', HORA: '12:00', CIDADE: 'MANAUS', FILIAL_BAP: '40101002', COD_PRODUTO: 'CAR18', DESCRICAO_PRODUTO: 'CAMARA ARO 18', ESTOQUE: 120, PPEDIDO: 7.5, PRECO_CAPITAL: 11.9 },
    ]);
    r = await req(app.base, '/api/admin/dados/estoque', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxEst1,
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.total, 1);
    assert.deepEqual(r.dados.posicao, { data: '10/12/2026', hora: '12:00' });

    // Admin vê preço/custo; vendedor recebe somente lista branca (sem PPEDIDO/PRECO_CAPITAL)
    const estAdmin = await req(app.base, '/api/estoque?q=CAR18', { cookie: ckAdmin });
    assert.equal(estAdmin.status, 200);
    assert.equal(estAdmin.dados.linhas[0].PRECO_CAPITAL, 11.9);
    const estVend = await req(app.base, '/api/estoque?q=CAR18', { cookie: ckVend });
    assert.equal(estVend.status, 200);
    assert.equal('PRECO_CAPITAL' in estVend.dados.linhas[0], false);
    assert.equal('PPEDIDO' in estVend.dados.linhas[0], false);
    assert.equal(estVend.dados.linhas[0].ESTOQUE, 120);

    // Planilha sem colunas obrigatórias é bloqueada mantendo a base de 10/12/2026 12:00 intacta
    const xlsxRuim = xlsxFicticio(['DATA', 'HORA', 'CIDADE'], [{ DATA: '10/12/2026', HORA: '13:00', CIDADE: 'MANAUS' }]);
    r = await req(app.base, '/api/admin/dados/estoque', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxRuim,
    });
    assert.equal(r.status, 400);
    assert.match(r.dados.erro, /FILIAL_BAP/);
    assert.match(r.dados.erro, /ESTOQUE/);
    assert.equal((await req(app.base, '/api/estoque?q=CAR18', { cookie: ckAdmin })).dados.linhas[0].ESTOQUE, 120);

    // 2º upload cria cópia anterior e permite restaurar
    const xlsxEst2 = xlsxFicticio(cabEst, [
      { DATA: '10/12/2026', HORA: '15:30', CIDADE: 'MANAUS', FILIAL_BAP: '40101002', COD_PRODUTO: 'CAR18', DESCRICAO_PRODUTO: 'CAMARA ARO 18', ESTOQUE: 250, PPEDIDO: 7.5, PRECO_CAPITAL: 12.5 },
    ]);
    r = await req(app.base, '/api/admin/dados/estoque', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxEst2,
    });
    assert.equal(r.status, 200);
    assert.equal((await req(app.base, '/api/estoque?q=CAR18', { cookie: ckAdmin })).dados.linhas[0].ESTOQUE, 250);

    const st1 = await req(app.base, '/api/admin/dados', { cookie: ckAdmin });
    assert.equal(st1.status, 200);
    assert.ok(st1.dados.estoque.anterior, 'cópia anterior do estoque deve existir');

    r = await req(app.base, '/api/admin/dados/estoque/restaurar', { method: 'POST', cookie: ckAdmin });
    assert.equal(r.status, 200);
    assert.equal((await req(app.base, '/api/estoque?q=CAR18', { cookie: ckAdmin })).dados.linhas[0].ESTOQUE, 120);

    // 3. Upload de Histórico de clientes (BASE_CLIENTE.xlsx com colunas de preço/valor descartadas na origem)
    const xlsxHist = xlsxComAba('HIST_DETALHADO',
      ['CNPJ', 'NOME CLIENTE', 'COD PRODUTO', 'DESCRICAO PRODUTO', 'QTD', 'DT COMPRA', 'VALOR TABELA', 'VALOR TOTAL', 'TELEFONE'],
      [
        { CNPJ: '11.222.333/0001-81', 'NOME CLIENTE': 'AUTO PECAS TESTE', 'COD PRODUTO': 'P001', 'DESCRICAO PRODUTO': 'PECA INICIAL', QTD: '1.200,50', 'DT COMPRA': '09/12/2026', 'VALOR TABELA': 99.9, 'VALOR TOTAL': 399.6, TELEFONE: '92999990000' },
      ],
    );
    r = await req(app.base, '/api/admin/dados/historico', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxHist,
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.total_clientes, 1);

    const meuHist = await req(app.base, '/api/meu-historico', { cookie: ckVend });
    assert.equal(meuHist.status, 200);
    assert.equal(meuHist.dados.encontrado, true);
    assert.equal(meuHist.dados.itens[0].codigo, 'P001');
    assert.equal(meuHist.dados.itens[0].qtd_total, 1200.5);
    assert.equal(/valor|preco|telefone/i.test(JSON.stringify(meuHist.dados)), false);

    // 2º upload + restauração de Histórico de clientes (formato porCnpj gravado em disco)
    const xlsxHist2 = xlsxComAba('HIST_DETALHADO',
      ['CNPJ', 'NOME CLIENTE', 'COD PRODUTO', 'DESCRICAO PRODUTO', 'QTD', 'DT COMPRA'],
      [{ CNPJ: '11.222.333/0001-81', 'NOME CLIENTE': 'AUTO PECAS TESTE', 'COD PRODUTO': 'P001', 'DESCRICAO PRODUTO': 'PECA INICIAL', QTD: 9, 'DT COMPRA': '10/12/2026' }],
    );
    r = await req(app.base, '/api/admin/dados/historico', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxHist2,
    });
    assert.equal(r.status, 200);
    assert.equal((await req(app.base, '/api/meu-historico', { cookie: ckVend })).dados.itens[0].qtd_total, 9);
    r = await req(app.base, '/api/admin/dados/historico/restaurar', { method: 'POST', cookie: ckAdmin });
    assert.equal(r.status, 200);
    assert.equal((await req(app.base, '/api/meu-historico', { cookie: ckVend })).dados.itens[0].qtd_total, 1200.5);

    // 4. Upload de Base de Produtos: trava dura bloqueia preço/R$/estoque/fornecedor e chaves proibidas em JSON
    const xlsxProdVazando = xlsxComAba('PRODUTOS',
      ['CODIGO_BAP', 'DESCRICAO', 'APLICACAO', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'],
      [{ CODIGO_BAP: 'P999', DESCRICAO: 'PECA TESTE R$ 50,00', APLICACAO: 'Universal', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' }],
    );
    r = await req(app.base, '/api/admin/dados/produtos', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxProdVazando,
    });
    assert.equal(r.status, 400);
    assert.match(r.dados.erro, /P999/);

    // JSON com chave proibida na raiz ou no item é recusado pela trava
    for (const payloadRuim of [
      { preco: 10, produtos: [{ c: 'P001', d: 'OK' }] },
      { produtos: [{ c: 'P001', d: 'OK', custo: 5 }] },
      { produtos: [{ c: 'P001', d: 'OK', extra_desconhecido: 1 }] },
    ]) {
      r = await req(app.base, '/api/admin/dados/produtos', {
        method: 'POST',
        cookie: ckAdmin,
        tipo: 'application/octet-stream',
        body: Buffer.from(JSON.stringify(payloadRuim)),
      });
      assert.equal(r.status, 400);
    }

    const xlsxProdOk = xlsxComAba('PRODUTOS',
      ['CODIGO_BAP', 'DESCRICAO', 'APLICACAO', 'REFERENCIAS_CRUZADAS', 'DADOS_ADICIONAIS', 'CATEGORIA', 'SISTEMA', 'FAMILIA', 'LINHA', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'],
      [
        {
          CODIGO_BAP: 'P001',
          DESCRICAO: 'PECA ATUALIZADA',
          APLICACAO: 'Gol 1.0',
          REFERENCIAS_CRUZADAS: 'REFERENCIAS CRUZADAS - AMPRI PN: 24125, SUNRISE PN: 999, Auto-Impact PN: 555',
          DADOS_ADICIONAIS: 'QTD_POR_CAIXA: 10 | CUSTO_IMPORTACAO: 12.50 | PESO_LIQ_KG: 0.12000000000000001 | MODELOS: Gol',
          CATEGORIA: 'PEÇAS',
          SISTEMA: 'MOTOR',
          FAMILIA: 'FILTROS',
          LINHA: 'LEVE',
          NO_CATALOGO_DIGITAL: 'SIM',
          STATUS_CADASTRO: 'ATIVO',
        },
        { CODIGO_BAP: 'P002', DESCRICAO: 'PECA NOVA', APLICACAO: 'Uno 1.0', REFERENCIAS_CRUZADAS: '', DADOS_ADICIONAIS: '', CATEGORIA: 'PEÇAS', SISTEMA: 'FREIO', FAMILIA: 'PASTILHAS', LINHA: 'LEVE', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' },
      ],
    );
    r = await req(app.base, '/api/admin/dados/produtos', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxProdOk,
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.total, 2);

    const prodSite = await req(app.base, '/data/produtos.json', { cookie: ckAdmin });
    assert.equal(prodSite.status, 200);
    assert.equal(prodSite.dados.total, 2);
    const p1 = prodSite.dados.produtos[0];
    // Preserva foto real (`i`), veículos (`ve`) e `vo` do P001 cuja aplicação não mudou
    assert.equal(p1.i, 'P001.jpg');
    assert.deepEqual(p1.ve, [['VOLKSWAGEN', 'Gol']]);
    assert.equal(p1.vo, 1);
    // Fornecedor SUNRISE filtrado, Auto-Impact normalizado por último, ficha estrita sem CUSTO e sem Modelos duplicado
    assert.deepEqual(p1.r, [{ m: 'AMPRI', c: '24125' }, { m: 'AUTOIMPACT', c: '555' }]);
    assert.deepEqual(p1.x, [['Qtd. por caixa', '10'], ['Peso líquido (kg)', '0.12']]);

    // Backup .anterior de produtos deve ter permissão estrita 0600
    const modeAnt = fs.statSync(path.join(dir, 'uploads', 'produtos.json.anterior')).mode & 0o777;
    assert.equal(modeAnt, 0o600);

    // Restaurar Base de Produtos volta ao catálogo inicial (1 item)
    r = await req(app.base, '/api/admin/dados/produtos/restaurar', { method: 'POST', cookie: ckAdmin });
    assert.equal(r.status, 200);
    assert.equal((await req(app.base, '/data/produtos.json', { cookie: ckAdmin })).dados.total, 1);
  } finally {
    await app.fechar();
  }

  // 5. Persistência após reinício: nova instância carrega o ESTOQUE_BAP.xlsx salvo no disco local
  const app2 = await subir(dir);
  try {
    const ckAdmin2 = await logarAdmin(app2.base, SENHA_ADMIN_NOVA);
    const estAposRestart = await req(app2.base, '/api/estoque?q=CAR18', { cookie: ckAdmin2 });
    assert.equal(estAposRestart.status, 200);
    assert.equal(estAposRestart.dados.linhas[0].ESTOQUE, 120);
    assert.deepEqual(estAposRestart.dados.posicao, { data: '10/12/2026', hora: '12:00' });
  } finally {
    await app2.fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Cabeçalhos mínimos com magic bytes reais (JPEG, PNG e WebP)
const IMG_JPG_1 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0\x01\x01-NOVO-1')]);
const IMG_JPG_2 = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0\x01\x01-NOVO-2')]);
const IMG_PNG_1 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('PNG-TESTE-01')]);
const IMG_WEBP_1 = Buffer.concat([Buffer.from('RIFF\x14\x00\x00\x00WEBP'), Buffer.from('VP8X-TESTE')]);
const IMG_FALSA = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

async function reqBin(base, rota, { method = 'GET', cookie = '', body = null, tipo = null, headersExtra = {} } = {}) {
  const headers = { Origin: base, ...headersExtra };
  if (cookie) headers.Cookie = cookie;
  if (tipo) headers['Content-Type'] = tipo;
  const r = await fetch(base + rota, { method, headers, body, redirect: 'manual' });
  const ab = await r.arrayBuffer();
  return { status: r.status, buf: Buffer.from(ab), headers: r.headers };
}

test('T-0058: Upload fatiado de fotos (.zip sem limite) — lotes, magic bytes, Zip Slip, preservação, restauração e ZIP em partes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bap-fotos-'));
  const site = path.join(dir, '_site');
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.mkdirSync(path.join(site, 'img'), { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), '<html>ok</html>');
  const IMG_ORIG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0\x01\x01-ORIGINAL')]);
  fs.writeFileSync(path.join(site, 'img', 'P001.jpg'), IMG_ORIG);
  fs.writeFileSync(path.join(site, 'data', 'produtos.json'), JSON.stringify({
    gerado_em: '2026-12-01T10:00:00Z',
    fonte: 'padrao',
    total: 3,
    produtos: [
      { c: 'P001', d: 'PECA UM', a: 'Gol 1.0', i: 'P001.jpg' },
      { c: 'P002', d: 'PECA DOIS', a: 'Uno 1.0' },
      { c: 'P003', d: 'PECA TRES', a: 'Celta 1.0' },
    ],
  }));

  const srv = await criarServico({
    env: {
      PASTA_DADOS: dir,
      SESSAO_SEGREDO: SEGREDO,
      ADMIN_USUARIO: 'admin',
      ADMIN_SENHA_INICIAL: SENHA_ADMIN,
      CHAVE_INTERNA: 'chave-interna-teste-123',
    },
    pastaSite: site,
    estoqueUrl: null,
    log: () => {},
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  await srv.estoquePronto;
  const base = `http://127.0.0.1:${srv.address().port}`;

  try {
    const ckAdmin = await logarAdmin(base);

    // Usuário não-admin (vendedor) recebe 404 em todas as rotas de fotos
    const senhaVend = 'Temp#2026!';
    await req(base, '/api/usuarios', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({ usuario: 'vendfotos', nome: 'Vendedor', empresa: 'Loja', senha: senhaVend }),
    });
    const loginVend = await req(base, '/api/entrar', {
      method: 'POST',
      tipo: 'application/json',
      body: JSON.stringify({ usuario: 'vendfotos', senha: senhaVend }),
    });
    const ckVend = (await req(base, '/api/trocar-senha', {
      method: 'POST',
      cookie: loginVend.cookie,
      tipo: 'application/json',
      body: JSON.stringify({ senhaNova: SENHA_USER }),
    })).cookie;

    for (const rotaFoto of [
      '/api/admin/dados/fotos/iniciar',
      '/api/admin/dados/fotos/lote',
      '/api/admin/dados/fotos/parte',
      '/api/admin/dados/fotos/finalizar',
      '/api/admin/dados/fotos/cancelar',
      '/api/admin/dados/fotos/restaurar',
    ]) {
      assert.equal((await req(base, rotaFoto, { method: 'POST', cookie: ckVend, tipo: 'application/json', body: '{}' })).status, 404);
    }

    // /img/P001.jpg inicial (fallback site/img/) já usa private, no-cache + ETag e responde 304 com If-None-Match
    const img0 = await reqBin(base, '/img/P001.jpg', { cookie: ckAdmin });
    assert.equal(img0.status, 200);
    assert.deepEqual(img0.buf, IMG_ORIG);
    assert.equal(img0.headers.get('cache-control'), 'private, no-cache');
    const etag0 = img0.headers.get('etag');
    assert.ok(etag0);
    const img0304 = await reqBin(base, '/img/P001.jpg', { cookie: ckAdmin, headersExtra: { 'If-None-Match': etag0 } });
    assert.equal(img0304.status, 304);

    // Status inicial: 1 de 3 produtos com foto
    let st = await req(base, '/api/admin/dados', { cookie: ckAdmin });
    assert.equal(st.status, 200);
    assert.equal(st.dados.fotos.com_foto, 1);
    assert.equal(st.dados.fotos.total_produtos, 3);
    assert.equal(st.dados.fotos.anterior, null);

    // 1. Fluxo por lotes: inicia sessão, envia 2 lotes (substituída + nova em subpasta + não encontrada + SVG falso + lixo)
    const ini = await req(base, '/api/admin/dados/fotos/iniciar', { method: 'POST', cookie: ckAdmin });
    assert.equal(ini.status, 200);
    assert.ok(ini.dados.sessaoId);

    const l1 = await req(base, '/api/admin/dados/fotos/lote', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({
        sessaoId: ini.dados.sessaoId,
        itens: [
          { nome: 'FOTOS_DEZ/p001.jpeg', dados_base64: IMG_JPG_1.toString('base64') },
          { nome: '__MACOSX/._P001.jpg', dados_base64: IMG_JPG_1.toString('base64') },
          { nome: 'Thumbs.db', dados_base64: IMG_JPG_1.toString('base64') },
          { nome: 'P003.jpg', dados_base64: IMG_FALSA.toString('base64') }, // magic bytes falsos -> bloqueado/ignorado
        ],
      }),
    });
    assert.equal(l1.status, 200);
    assert.equal(l1.dados.aceitas, 1);
    assert.equal(l1.dados.ignorados, 3);

    const l2 = await req(base, '/api/admin/dados/fotos/lote', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({
        sessaoId: ini.dados.sessaoId,
        itens: [
          { nome: 'SUB/P002.png', dados_base64: IMG_PNG_1.toString('base64') },
          { nome: 'SEM_CADASTRO_99.jpg', dados_base64: IMG_JPG_2.toString('base64') },
        ],
      }),
    });
    assert.equal(l2.status, 200);
    assert.equal(l2.dados.aceitas, 1);
    assert.equal(l2.dados.nao_encontrados, 1);

    const fin = await req(base, '/api/admin/dados/fotos/finalizar', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({ sessaoId: ini.dados.sessaoId }),
    });
    assert.equal(fin.status, 200);
    assert.equal(fin.dados.novas, 1);
    assert.equal(fin.dados.substituidas, 1);
    assert.deepEqual(fin.dados.nao_encontrados, ['SEM_CADASTRO_99']);
    assert.equal(fin.dados.total_com_foto, 2);

    // Pasta temporária da sessão foi removida imediatamente
    assert.equal(fs.existsSync(path.join(dir, 'uploads', '.fotos-tmp', ini.dados.sessaoId)), false);
    // Código inexistente NÃO foi gravado no disco
    assert.equal(fs.existsSync(path.join(dir, 'uploads', 'img', 'SEM_CADASTRO_99.jpg')), false);

    // /img/P001.jpg agora serve a nova foto com private, no-cache (prioridade sobre site/img/) e invalida o ETag antigo
    const img1 = await reqBin(base, '/img/P001.jpg', { cookie: ckAdmin, headersExtra: { 'If-None-Match': etag0 } });
    assert.equal(img1.status, 200);
    assert.deepEqual(img1.buf, IMG_JPG_1);
    assert.equal(img1.headers.get('cache-control'), 'private, no-cache');
    // /img/P002.png serve a foto nova; P003 continuou sem foto (SVG falso bloqueado)
    const img2 = await reqBin(base, '/img/P002.png', { cookie: ckAdmin });
    assert.equal(img2.status, 200);
    assert.deepEqual(img2.buf, IMG_PNG_1);
    const prodJson = await req(base, '/data/produtos.json', { cookie: ckAdmin });
    assert.equal(prodJson.dados.produtos.find((x) => x.c === 'P001').i, 'P001.jpg');
    assert.equal(prodJson.dados.produtos.find((x) => x.c === 'P002').i, 'P002.png');
    assert.equal(prodJson.dados.produtos.find((x) => x.c === 'P003').i, undefined);

    // 2. Upload posterior de Base de Produtos (XLSX e JSON) preserva fotos enviadas em uploads/img/
    const xlsxProd = xlsxComAba('PRODUTOS',
      ['CODIGO_BAP', 'DESCRICAO', 'APLICACAO', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'],
      [
        { CODIGO_BAP: 'P001', DESCRICAO: 'PECA UM ATUALIZADA', APLICACAO: 'Gol', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' },
        { CODIGO_BAP: 'P002', DESCRICAO: 'PECA DOIS ATUALIZADA', APLICACAO: 'Uno', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' },
        { CODIGO_BAP: 'P003', DESCRICAO: 'PECA TRES', APLICACAO: 'Celta', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' },
      ],
    );
    assert.equal((await req(base, '/api/admin/dados/produtos', {
      method: 'POST', cookie: ckAdmin, tipo: 'application/octet-stream', body: xlsxProd,
    })).status, 200);
    let prodPosUpload = await req(base, '/data/produtos.json', { cookie: ckAdmin });
    assert.equal(prodPosUpload.dados.produtos.find((x) => x.c === 'P002').i, 'P002.png');

    // Também preserva ao subir Base de Produtos em JSON gerado fora do servidor (sem `i` em P002)
    assert.equal((await req(base, '/api/admin/dados/produtos', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: Buffer.from(JSON.stringify({
        produtos: [
          { c: 'P001', d: 'PECA UM JSON', i: 'P001.jpg' },
          { c: 'P002', d: 'PECA DOIS JSON' },
          { c: 'P003', d: 'PECA TRES JSON' },
        ],
      })),
    })).status, 200);
    prodPosUpload = await req(base, '/data/produtos.json', { cookie: ckAdmin });
    assert.equal(prodPosUpload.dados.produtos.find((x) => x.c === 'P002').i, 'P002.png');

    // 3. Restauração de Fotos desfaz a atualização (P002 perde a foto nova; P001 volta ao original de site/img/)
    const rest = await req(base, '/api/admin/dados/fotos/restaurar', { method: 'POST', cookie: ckAdmin });
    assert.equal(rest.status, 200);
    assert.equal(rest.dados.total_com_foto, 1);
    const img1Rest = await reqBin(base, '/img/P001.jpg', { cookie: ckAdmin });
    assert.deepEqual(img1Rest.buf, IMG_ORIG);
    assert.equal((await reqBin(base, '/img/P002.png', { cookie: ckAdmin })).status, 404);

    // 4. Zip Slip bloqueado no /lote (apaga staging e retorna 400)
    const iniSlip = await req(base, '/api/admin/dados/fotos/iniciar', { method: 'POST', cookie: ckAdmin });
    const rSlip = await req(base, '/api/admin/dados/fotos/lote', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({
        sessaoId: iniSlip.dados.sessaoId,
        itens: [{ nome: '../../fora/P001.jpg', dados_base64: IMG_JPG_1.toString('base64') }],
      }),
    });
    assert.equal(rSlip.status, 400);
    assert.equal(fs.existsSync(path.join(dir, 'uploads', '.fotos-tmp', iniSlip.dados.sessaoId)), false);

    // 5. Upload fatiado de .zip bruto em partes (via header E via ?sessao=), sem sessão retorna 404 (nunca 503)
    const rSemSessao = await reqBin(base, '/api/admin/dados/fotos/parte', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: Buffer.from('abc'),
    });
    assert.equal(rSemSessao.status, 404);

    // Inclui também entrada gigante (Zip Bomb > 10 MB de zeros comprimidos) que é descartada sem derrubar o servidor
    const bombaZeros = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(11 * 1024 * 1024, 0)]);
    const zipBruto = zipar({
      'PASTA/P003.webp': IMG_WEBP_1,
      'P002.jpg': bombaZeros,
      'FALSIFICADO.jpg': IMG_FALSA,
      'INEXISTENTE.jpg': IMG_JPG_2,
    });
    const iniZip = await req(base, '/api/admin/dados/fotos/iniciar', { method: 'POST', cookie: ckAdmin });
    const meio = Math.floor(zipBruto.length / 2);
    // 1ª parte via header X-Upload-Sessao; 2ª parte via query ?sessao=
    const rp1 = await reqBin(base, '/api/admin/dados/fotos/parte', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      headersExtra: { 'X-Upload-Sessao': iniZip.dados.sessaoId },
      body: zipBruto.subarray(0, meio),
    });
    assert.equal(rp1.status, 200);
    const rp2 = await reqBin(base, `/api/admin/dados/fotos/parte?sessao=${iniZip.dados.sessaoId}`, {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: zipBruto.subarray(meio),
    });
    assert.equal(rp2.status, 200);
    const finZip = await req(base, '/api/admin/dados/fotos/finalizar', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({ sessaoId: iniZip.dados.sessaoId }),
    });
    assert.equal(finZip.status, 200);
    assert.equal(finZip.dados.novas, 1);
    assert.deepEqual(finZip.dados.nao_encontrados, ['INEXISTENTE']);
    const img3 = await reqBin(base, '/img/P003.webp', { cookie: ckAdmin });
    assert.equal(img3.status, 200);
    assert.deepEqual(img3.buf, IMG_WEBP_1);
    assert.equal((await reqBin(base, '/img/P002.jpg', { cookie: ckAdmin })).status, 404);

    // 6. Zip Slip dentro de .zip bruto fatiado bloqueia fechado com 400 e apaga temporário
    const zipMal = zipar({ '../escape.jpg': IMG_JPG_1 });
    const iniMal = await req(base, '/api/admin/dados/fotos/iniciar', { method: 'POST', cookie: ckAdmin });
    await reqBin(base, '/api/admin/dados/fotos/parte', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      headersExtra: { 'X-Upload-Sessao': iniMal.dados.sessaoId },
      body: zipMal,
    });
    const finMal = await req(base, '/api/admin/dados/fotos/finalizar', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({ sessaoId: iniMal.dados.sessaoId }),
    });
    assert.equal(finMal.status, 400);
    assert.equal(fs.existsSync(path.join(dir, 'uploads', '.fotos-tmp', iniMal.dados.sessaoId)), false);

    // 7. Cancelar sessão limpa temporários sem alterar catálogo
    const iniCanc = await req(base, '/api/admin/dados/fotos/iniciar', { method: 'POST', cookie: ckAdmin });
    await req(base, '/api/admin/dados/fotos/lote', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({
        sessaoId: iniCanc.dados.sessaoId,
        itens: [{ nome: 'P002.png', dados_base64: IMG_PNG_1.toString('base64') }],
      }),
    });
    const rCanc = await req(base, '/api/admin/dados/fotos/cancelar', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({ sessaoId: iniCanc.dados.sessaoId }),
    });
    assert.equal(rCanc.status, 200);
    assert.equal(fs.existsSync(path.join(dir, 'uploads', '.fotos-tmp', iniCanc.dados.sessaoId)), false);
    assert.equal((await reqBin(base, '/img/P002.png', { cookie: ckAdmin })).status, 404);
  } finally {
    await new Promise((r) => srv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('T-0058: Falha limpa (HTTP 507) quando disco livre está abaixo da reserva de segurança', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bap-fotos-disco-'));
  const app = await subir(dir, { limitesUpload: { espacoLivre: () => 5 * 1024 * 1024 } });
  try {
    const ckAdmin = await logarAdmin(app.base);
    const ini = await req(app.base, '/api/admin/dados/fotos/iniciar', { method: 'POST', cookie: ckAdmin });
    assert.equal(ini.status, 507);
    assert.match(ini.dados.erro, /Espaço insuficiente/i);
  } finally {
    await app.fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('1C-01: Cartão 3 (Base de Produtos) — lê aba VEICULOS, preserva ve/vo, gera mo/an/ss, formata gerado_em em Manaus e mantém TRAVA/FICHA', async () => {
  // 1. Formatação de gerado_em em horário de Manaus (UTC-4) — incluindo virada de dia e meia-noite (nunca "24:xx")
  assert.equal(formatarDataManaus(Date.UTC(2026, 11, 13, 2, 15)), '12/12/2026 22:15');
  assert.equal(formatarDataManaus(Date.UTC(2026, 11, 13, 4, 5)), '13/12/2026 00:05');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bap-upload-1c01-'));
  const relogioFixo = () => Date.UTC(2026, 11, 12, 21, 56); // 12/12/2026 17:56 Manaus
  const app = await subir(dir, { agora: relogioFixo });
  try {
    const ckAdmin = await logarAdmin(app.base);

    const cabProd = [
      'CODIGO_BAP', 'DESCRICAO', 'APLICACAO', 'REFERENCIAS_CRUZADAS', 'DADOS_ADICIONAIS',
      'PRODUTO', 'CATEGORIA', 'SISTEMA', 'FAMILIA', 'LINHA', 'POSICAO', 'LADO',
      'DETALHE_CATALOGO', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO',
    ];
    const cabVeic = [
      'CODIGO_BAP', 'FABRICANTE', 'MODELO', 'VERSAO', 'ANO_INICIO', 'ANO_FIM', 'SITUACAO', 'ANO_DUVIDA',
    ];

    // 2. Upload com abas PRODUTOS + VEICULOS: item novo ROLTESTE01 + edição de APLICACAO em P001 existente
    const xlsxCompleto = xlsxComAbas([
      {
        nome: 'PRODUTOS',
        cabecalho: cabProd,
        linhas: [
          {
            CODIGO_BAP: 'P001',
            DESCRICAO: 'PECA INICIAL EDITADA',
            APLICACAO: 'VW - Gol G5 2009 - 2012',
            REFERENCIAS_CRUZADAS: 'REFERENCIAS CRUZADAS - SCHADEK PN: 10168, SUNRISE PN: 777, AUTO-IMPACT PN: 999',
            DADOS_ADICIONAIS: 'ANO_INICIO: 2009 | PRECO_VENDA: 99.90 | ESTOQUE_ATUAL: 40',
            PRODUTO: 'Filtros',
            CATEGORIA: 'PEÇAS',
            SISTEMA: 'MOTOR',
            FAMILIA: 'FILTROS',
            LINHA: 'LEVE',
            POSICAO: '',
            LADO: '',
            DETALHE_CATALOGO: '',
            NO_CATALOGO_DIGITAL: 'SIM',
            STATUS_CADASTRO: 'ATIVO',
          },
          {
            CODIGO_BAP: 'ROLTESTE01',
            DESCRICAO: 'ROLAMENTO DO ALTERNADOR E CAMBIO',
            APLICACAO: 'TOYOTA - Corolla 2020 - 2024',
            REFERENCIAS_CRUZADAS: 'SKF: 6203',
            DADOS_ADICIONAIS: 'ANO_INICIO: 2020 | ANO_FIM: 2024 | PESO_LIQ_KG: 0.35000000000000003 | CUSTO_IMPORTACAO: 14.50 | FORNECEDOR: INTERNO',
            PRODUTO: 'Rolamentos',
            CATEGORIA: 'PEÇAS',
            SISTEMA: 'RODAGEM',
            FAMILIA: 'ROLAMENTOS',
            LINHA: 'LEVE',
            POSICAO: '',
            LADO: '',
            DETALHE_CATALOGO: 'Aplicação severa',
            NO_CATALOGO_DIGITAL: 'SIM',
            STATUS_CADASTRO: 'ATIVO',
          },
          {
            CODIGO_BAP: 'MODTESTE02',
            DESCRICAO: 'FILTRO DE AR',
            APLICACAO: 'Onix 1.0',
            REFERENCIAS_CRUZADAS: '',
            DADOS_ADICIONAIS: 'MONTADORA: GM / CHEVROLET',
            PRODUTO: 'Filtros',
            CATEGORIA: 'PEÇAS',
            SISTEMA: 'FILTRAÇÃO',
            FAMILIA: 'FILTROS',
            LINHA: 'LEVE',
            POSICAO: '',
            LADO: '',
            DETALHE_CATALOGO: '',
            NO_CATALOGO_DIGITAL: 'SIM',
            STATUS_CADASTRO: 'ATIVO',
          },
        ],
      },
      {
        nome: 'VEICULOS',
        cabecalho: cabVeic,
        linhas: [
          { CODIGO_BAP: 'ROLTESTE01', FABRICANTE: 'TOYOTA', MODELO: 'Corolla', VERSAO: '2.0', ANO_INICIO: 2020, ANO_FIM: 2024, SITUACAO: 'separado', ANO_DUVIDA: '' },
          { CODIGO_BAP: 'ROLTESTE01', FABRICANTE: 'TOYOTA', MODELO: 'Corolla', VERSAO: '2.0', ANO_INICIO: 2020, ANO_FIM: 2024, SITUACAO: 'separado', ANO_DUVIDA: '' }, // duplicado
          { CODIGO_BAP: 'ROLTESTE01', FABRICANTE: 'TOYOTA', MODELO: 'Yaris', VERSAO: '', ANO_INICIO: 2019, ANO_FIM: 2023, SITUACAO: 'separado', ANO_DUVIDA: 'herdado' },
          { CODIGO_BAP: 'ROLTESTE01', FABRICANTE: 'TOYOTA', MODELO: 'Etios', VERSAO: '', ANO_INICIO: '', ANO_FIM: '', SITUACAO: 'separado', ANO_DUVIDA: '' }, // sem ano -> vo
          { CODIGO_BAP: 'ROLTESTE01', FABRICANTE: 'TOYOTA', MODELO: 'Etios', VERSAO: '', ANO_INICIO: '', ANO_FIM: '', SITUACAO: 'separado', ANO_DUVIDA: '' }, // duplicado em vo
          { CODIGO_BAP: 'ROLTESTE01', FABRICANTE: 'HONDA', MODELO: 'Civic', VERSAO: '', ANO_INICIO: 2020, ANO_FIM: 2024, SITUACAO: 'duvidoso', ANO_DUVIDA: '' }, // fora
          { CODIGO_BAP: 'P001', FABRICANTE: 'VOLKSWAGEN', MODELO: 'Gol', VERSAO: 'G5', ANO_INICIO: 2009, ANO_FIM: 2012, SITUACAO: 'separado', ANO_DUVIDA: '' },
        ],
      },
    ]);

    let r = await req(app.base, '/api/admin/dados/produtos', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxCompleto,
    });
    assert.equal(r.status, 200);
    assert.equal(r.dados.total, 3);

    const jsonApos = await req(app.base, '/data/produtos.json', { cookie: ckAdmin });
    assert.equal(jsonApos.status, 200);
    // gerado_em no padrão DD/MM/AAAA HH:MM (Manaus), nunca ISO UTC cru
    assert.equal(jsonApos.dados.gerado_em, '12/12/2026 17:56');
    assert.match(jsonApos.dados.gerado_em, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    assert.ok(jsonApos.dados.sc && Array.isArray(jsonApos.dados.sc.RODAGEM), 'sc (SIS_COMPAT) deve estar presente');

    const rol = jsonApos.dados.produtos.find((x) => x.c === 'ROLTESTE01');
    assert.ok(rol, 'ROLTESTE01 deve existir');
    assert.deepEqual(rol.ve, [
      ['TOYOTA', 'Corolla', '2.0', 2020, 2024],
      ['TOYOTA', 'Yaris'],
    ]);
    assert.deepEqual(rol.vo, [['TOYOTA', 'Etios']]);
    assert.equal(rol.mo, 'TOYOTA');
    assert.deepEqual(rol.an, [2020, 2024]);
    assert.deepEqual(rol.ss, ['CÂMBIO E DIFERENCIAL', 'MOTOR']);
    // FICHA bloqueou CUSTO_IMPORTACAO e FORNECEDOR
    assert.deepEqual(rol.x, [['Peso líquido (kg)', '0.35']]);

    const p1 = jsonApos.dados.produtos.find((x) => x.c === 'P001');
    assert.equal(p1.i, 'P001.jpg');
    assert.equal(p1.mo, 'VOLKSWAGEN');
    assert.deepEqual(p1.an, [2009, 2100]);
    assert.deepEqual(p1.ve, [['VOLKSWAGEN', 'Gol', 'G5', 2009, 2012]]);
    assert.deepEqual(p1.r, [{ m: 'SCHADEK', c: '10168' }, { m: 'AUTOIMPACT', c: '999' }]);
    assert.equal(p1.x, undefined, 'PRECO_VENDA e ESTOQUE_ATUAL não devem entrar na ficha');

    const mod2 = jsonApos.dados.produtos.find((x) => x.c === 'MODTESTE02');
    assert.equal(mod2.mo, 'CHEVROLET');
    assert.equal(mod2.ve, undefined);

    // 3. Upload SEM aba VEICULOS editando APLICACAO de P001 e ROLTESTE01 deve PRESERVAR ve e vo existentes
    const xlsxSemVeic = xlsxComAba('PRODUTOS',
      ['CODIGO_BAP', 'DESCRICAO', 'APLICACAO', 'PRODUTO', 'SISTEMA', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'],
      [
        { CODIGO_BAP: 'P001', DESCRICAO: 'PECA INICIAL EDITADA 2', APLICACAO: 'VW - Gol G5/G6 2009 - 2015', PRODUTO: 'Filtros', SISTEMA: 'MOTOR', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' },
        { CODIGO_BAP: 'ROLTESTE01', DESCRICAO: 'ROLAMENTO DO ALTERNADOR E CAMBIO', APLICACAO: 'TOYOTA - Corolla XEi 2020 - 2024', PRODUTO: 'Rolamentos', SISTEMA: 'RODAGEM', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' },
      ],
    );
    r = await req(app.base, '/api/admin/dados/produtos', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: xlsxSemVeic,
    });
    assert.equal(r.status, 200);
    const jsonPreservado = await req(app.base, '/data/produtos.json', { cookie: ckAdmin });
    assert.equal(jsonPreservado.dados.gerado_em, '12/12/2026 17:56');
    const p1Pres = jsonPreservado.dados.produtos.find((x) => x.c === 'P001');
    const rolPres = jsonPreservado.dados.produtos.find((x) => x.c === 'ROLTESTE01');
    assert.deepEqual(p1Pres.ve, [['VOLKSWAGEN', 'Gol', 'G5', 2009, 2012]], 've de P001 deve ser preservado ao editar APLICACAO sem aba VEICULOS');
    assert.deepEqual(rolPres.ve, [['TOYOTA', 'Corolla', '2.0', 2020, 2024], ['TOYOTA', 'Yaris']], 've de ROLTESTE01 deve ser preservado');
    assert.deepEqual(rolPres.vo, [['TOYOTA', 'Etios']], 'vo de ROLTESTE01 deve ser preservado');

    // 4. Upload de JSON e upload/restauração de Fotos também gravam gerado_em em Manaus (nunca ISO UTC)
    r = await req(app.base, '/api/admin/dados/produtos', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/octet-stream',
      body: Buffer.from(JSON.stringify({
        gerado_em: '2026-12-12T23:59:59.000Z',
        produtos: [{ c: 'P001', d: 'PECA JSON' }],
      })),
    });
    assert.equal(r.status, 200);
    const jsonPosJson = await req(app.base, '/data/produtos.json', { cookie: ckAdmin });
    assert.equal(jsonPosJson.dados.gerado_em, '12/12/2026 17:56');

    const iniFoto = await req(app.base, '/api/admin/dados/fotos/iniciar', { method: 'POST', cookie: ckAdmin });
    await req(app.base, '/api/admin/dados/fotos/lote', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({
        sessaoId: iniFoto.dados.sessaoId,
        itens: [{ nome: 'P001.jpg', dados_base64: IMG_JPG_1.toString('base64') }],
      }),
    });
    const finFoto = await req(app.base, '/api/admin/dados/fotos/finalizar', {
      method: 'POST',
      cookie: ckAdmin,
      tipo: 'application/json',
      body: JSON.stringify({ sessaoId: iniFoto.dados.sessaoId }),
    });
    assert.equal(finFoto.status, 200);
    assert.equal((await req(app.base, '/data/produtos.json', { cookie: ckAdmin })).dados.gerado_em, '12/12/2026 17:56');

    const restFoto = await req(app.base, '/api/admin/dados/fotos/restaurar', { method: 'POST', cookie: ckAdmin });
    assert.equal(restFoto.status, 200);
    assert.equal((await req(app.base, '/data/produtos.json', { cookie: ckAdmin })).dados.gerado_em, '12/12/2026 17:56');

    // 5. TRAVA continua bloqueando preço, estoque, SUNRISE e AUTOIMPACT fora da referência (inclusive na aba VEICULOS!)
    const casosBloqueados = [
      {
        rotulo: 'SUNRISE na descrição',
        xlsx: xlsxComAba('PRODUTOS', ['CODIGO_BAP', 'DESCRICAO', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'],
          [{ CODIGO_BAP: 'BLK01', DESCRICAO: 'PECA SUNRISE IMPORTADA', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' }]),
      },
      {
        rotulo: 'ESTOQUE na aplicação',
        xlsx: xlsxComAba('PRODUTOS', ['CODIGO_BAP', 'DESCRICAO', 'APLICACAO', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'],
          [{ CODIGO_BAP: 'BLK02', DESCRICAO: 'FILTRO', APLICACAO: 'ESTOQUE 50 UN', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' }]),
      },
      {
        rotulo: 'R$ / preço na aba VEICULOS',
        xlsx: xlsxComAbas([
          { nome: 'PRODUTOS', cabecalho: ['CODIGO_BAP', 'DESCRICAO', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'], linhas: [{ CODIGO_BAP: 'BLK03', DESCRICAO: 'FILTRO OK', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' }] },
          { nome: 'VEICULOS', cabecalho: cabVeic, linhas: [{ CODIGO_BAP: 'BLK03', FABRICANTE: 'TOYOTA', MODELO: 'Corolla R$ 99', VERSAO: '', ANO_INICIO: 2020, ANO_FIM: 2024, SITUACAO: 'separado', ANO_DUVIDA: '' }] },
        ]),
      },
      {
        rotulo: 'AUTOIMPACT fora da referência cruzada',
        xlsx: xlsxComAba('PRODUTOS', ['CODIGO_BAP', 'DESCRICAO', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'],
          [{ CODIGO_BAP: 'BLK04', DESCRICAO: 'AMORTECEDOR AUTOIMPACT', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' }]),
      },
      {
        rotulo: 'Aba VEICULOS sem coluna obrigatória SITUACAO',
        xlsx: xlsxComAbas([
          { nome: 'PRODUTOS', cabecalho: ['CODIGO_BAP', 'DESCRICAO', 'NO_CATALOGO_DIGITAL', 'STATUS_CADASTRO'], linhas: [{ CODIGO_BAP: 'BLK05', DESCRICAO: 'FILTRO OK', NO_CATALOGO_DIGITAL: 'SIM', STATUS_CADASTRO: 'ATIVO' }] },
          { nome: 'VEICULOS', cabecalho: ['CODIGO_BAP', 'FABRICANTE', 'MODELO'], linhas: [{ CODIGO_BAP: 'BLK05', FABRICANTE: 'TOYOTA', MODELO: 'Corolla' }] },
        ]),
      },
    ];
    for (const caso of casosBloqueados) {
      const resUnit = processarProdutosUpload(caso.xlsx, null, { agora: relogioFixo });
      assert.equal(resUnit.ok, false, `processarProdutosUpload deve bloquear: ${caso.rotulo}`);
      const resHttp = await req(app.base, '/api/admin/dados/produtos', {
        method: 'POST',
        cookie: ckAdmin,
        tipo: 'application/octet-stream',
        body: caso.xlsx,
      });
      assert.equal(resHttp.status, 400, `POST /api/admin/dados/produtos deve retornar 400 para: ${caso.rotulo}`);
    }
  } finally {
    await app.fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


