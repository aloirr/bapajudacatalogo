// Testes da aba Upload de dados (/api/admin/dados) — T-0057.
// Todos os dados são 100% fictícios (zero dado real de cliente, preço ou estoque).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarServico } from './server.mjs';
import { xlsxFicticio, zipar } from './xlsx-ficticio.mjs';

const SENHA_ADMIN = 'Admin#2026!';
const SENHA_ADMIN_NOVA = 'Admin#2026@Nova';
const SENHA_USER = 'Teste#2026!';
const SEGREDO = 'segredo-de-teste-com-mais-de-dezesseis-caracteres';

function xlsxComAba(nomeAba, cabecalho, linhas) {
  const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const letra = (i) => (i < 26 ? String.fromCharCode(65 + i) : letra(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
  const cel = (ref, v) => {
    if (v === null || v === undefined) return `<c r="${ref}"/>`;
    if (typeof v === 'number') return `<c r="${ref}" t="n"><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(v)}</t></is></c>`;
  };
  const rows = [cabecalho.map((h, i) => cel(`${letra(i)}1`, h)).join('')];
  linhas.forEach((l, k) => rows.push(cabecalho.map((h, i) => cel(`${letra(i)}${k + 2}`, l[h])).join('')));
  const sheet = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + rows.map((r, i) => `<row r="${i + 1}">${r}</row>`).join('') + '</sheetData></worksheet>';
  return zipar({
    '[Content_Types].xml': '<Types/>',
    'xl/workbook.xml': `<workbook xmlns:r="r"><sheets><sheet name="${xmlEsc(nomeAba)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet,
  });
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
