// Upload e restauração de dados do Catálogo Online pelo Admin (T-0057).
// Node 20+, sem dependências externas.
// Bases suportadas:
//   1. estoque   (ESTOQUE_BAP.xlsx) -> validado e aplicado em memória + salvo em PASTA_DADOS/uploads/
//   2. historico (BASE_CLIENTE.xlsx aba HIST_DETALHADO ou JSON) -> sanitizado sem preço/valor/PII + salvo via lojaHistorico
//   3. produtos  (BASE_BAP_UNIFICADA_PRODUTOS_BAP.xlsx aba PRODUTOS ou JSON) -> lista branca FICHA + trava dura TRAVA
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { lerXlsx, normalizar, textoData } from './estoque.mjs';
import { gravarAtomico, limparTexto, normCnpj, temCampoProibido, validarPayloadHistorico } from './historico.mjs';

export const UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
export const BASES_UPLOAD = new Set(['estoque', 'historico', 'produtos']);

const MARCAS_PROPRIAS = new Set(['BAP', 'BAP PN_2', 'BAPTA PN']);
const FORNECEDORES = ['SUNRISE'];
const FORNECEDORES_RE = /S[\W_]{0,3}U[\W_]{0,3}N[\W_]{0,3}R[\W_]{0,3}I[\W_]{0,3}S[\W_]{0,3}E/i;
const CONCORRENTE_RE = /A[\W_]{0,3}U[\W_]{0,3}T[\W_]{0,3}O[\W_]{0,3}I[\W_]{0,3}M[\W_]{0,3}P[\W_]{0,3}A[\W_]{0,3}C[\W_]{0,3}T/i;
const TRAVA = new RegExp(
  'ESTOQUE|\\bFOB\\b|\\bUSD\\b|\\bMOQ\\b|PRE[CÇ]O|BAP\\s+BOX|CUSTO\\s+(?:DE\\s+)?(?:COMPRA|IMPORT)|FORNECEDOR|R\\$|' +
  FORNECEDORES_RE.source + '|' + CONCORRENTE_RE.source,
  'i',
);

// Lista branca fechada FICHA — espelho exato de scripts/gerar_site.py:153-179 (Regra 1).
const FICHA = [
  [/^(?:CODIGO_?(?:DE_?)?BARRAS?|COD\.?_?BARRAS|EAN)(?:_?BAP)?$/, 'Código de barras'],
  [/^MODELOS?$/, 'Modelos'],
  [/^MOTORIZACAO$/, 'Motorização'],
  [/^(?:POSICAO_?LADO|LADO_ESQUERDO_\/_DIREITO)$/, 'Posição e lado'],
  [/^TYPE.*GAS.*OIL/, 'Tipo (gás ou óleo)'],
  [/^MECANISMO_DE_DIRECAO$/, 'Mecanismo de direção'],
  [/^ESPECIFICACAO$/, 'Especificação'],
  [/^ESPECIFICACOES$/, 'Especificações'],
  [/^ESPEC_TECNICA$/, 'Especificação técnica'],
  [/^CAMARA$/, 'Câmara'],
  [/^CAMARA_BAP$/, 'Câmara BAP'],
  [/^PNEUS_COMPATIVEIS$/, 'Pneus compatíveis'],
  [/^TENSAO_NOMINAL$/, 'Tensão nominal'],
  [/^(?:TIPO|TECNOLOGIA|MATERIAL|COR|NATUREZA|VISCOSIDADE|MEDIDA|TAMANHO|ARO|TAMANHO_ARO|DETALHES|EMBALAGEM|AMPERAGEM|GARANTIA|C20\(AH\)|RESERVA_DE_CAPACIDADE|CCA-18°|CA_\+25C|OFFSET|P\.C\.D\._MM|C\.B\.D\._MM)$/, null],
  [/^MEDIDA_(?:POLEGADA|EM_MM)$/, null],
  [/^(?:QTD_POR_CAIXA|QUA\._POR_EMBALAGEM|MULTIPLO_POR_CAIXA)/, 'Qtd. por caixa'],
  [/^PESO_LIQ(?:UIDO)?(?:_KG)?$/, 'Peso líquido (kg)'],
  [/^PESO_BRUTO(?:_KG)?$/, 'Peso bruto (kg)'],
  [/^TAMANHO_BATERIA/, 'Dimensões'],
  [/^(?:ALT|ALTURA)_CM$/, 'Altura (cm)'],
  [/^(?:COMPR|COMPRIMENTO)_CM$/, 'Comprimento (cm)'],
  [/^(?:LARG|LARGURA)_CM$/, 'Largura (cm)'],
  [/^ESPESSURA_DO_DISCO/, 'Espessura do disco (mm)'],
  [/^NUMERO_DE_FUROS/, 'Número de furos'],
  [/^CAPACIDADE_DE_CARGA/, 'Capacidade de carga'],
];

// Lista branca fechada de chaves aceitas em produtos.json (topo e por item) — espelho de scripts/gerar_site.py.
const CHAVES_TOPO_PRODUTOS = new Set(['gerado_em', 'fonte', 'total', 'sc', 'produtos']);
const CHAVES_ITEM_PRODUTO = new Set([
  'c', 'd', 'a', 'r', 'x', 'mo', 'an', 'p', 'ca', 'si', 'fa', 'li', 'po', 'la', 'de', 'oj', 'ss', 've', 'vo', 'i',
]);

const PREFIXO_SRC = '(?:(?:CROSS\\s+)?REFER[ÊE]NC(?:IA|E)S?(?:\\s+CRUZADAS?)?\\s*-|REFER[ÊE]NC(?:IA|E)S?\\s+CROSS\\b|REF\\.?\\s+CRUZADAS?\\s*-)\\s*';
const PREFIXO_E_PN = new RegExp(`^${PREFIXO_SRC}|\\s+PN$`, 'i');
const SPLIT_REFS_RE = new RegExp(
  `\\s*[;,]\\s*(?=(?:${PREFIXO_SRC})?[A-ZÀ-Ú0-9 .&/\\-]{2,30}:)|\\s+/\\s+(?=[A-ZÀ-Úa-z][\\w .&-]{1,30}\\s+\\S)`,
  'i',
);

const MONTADORAS = {
  GM: 'CHEVROLET', 'GENERAL MOTORS': 'CHEVROLET', 'CHEVROLET/GM': 'CHEVROLET', 'GM/CHEVROLET': 'CHEVROLET',
  VW: 'VOLKSWAGEN', VOLKS: 'VOLKSWAGEN', MB: 'MERCEDES-BENZ', MERCEDES: 'MERCEDES-BENZ',
  'MERCEDES BENZ': 'MERCEDES-BENZ', CITROEN: 'CITROËN', 'CHEVROLET / GM': 'CHEVROLET', 'GM / CHEVROLET': 'CHEVROLET',
  'HYUNDAI / KIA': 'HYUNDAI/KIA', 'HYUNDAI/KIA MOTORS': 'HYUNDAI/KIA', 'KIA/HYUNDAI': 'HYUNDAI/KIA',
};

function limparCelula(v) {
  if (v == null) return '';
  const s = String(v).trim();
  const low = s.toLowerCase();
  return (low === 'nan' || low === 'none' || low === '-') ? '' : s;
}

function soCodigo(s) {
  return normalizar(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function ehFornecedor(marca) {
  const rot = soCodigo(marca);
  return FORNECEDORES.some((f) => rot.includes(f)) || FORNECEDORES_RE.test(marca || '');
}

function ehConcorrente(marca) {
  return soCodigo(marca) === 'AUTOIMPACT';
}

function rotuloFicha(k) {
  const limpo = String(k || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (!limpo) return '';
  return (limpo === limpo.toUpperCase() || limpo === limpo.toLowerCase())
    ? limpo[0].toUpperCase() + limpo.slice(1).toLowerCase()
    : limpo;
}

function numeroCurto(v) {
  if (!/^-?\d+\.\d{7,}$/.test(v)) return v;
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  const s = n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return (s === '-0' || s === '') ? '0' : s;
}

function parseNumeroBr(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const s = String(v ?? '').trim();
  if (!s) return NaN;
  if (s.includes('.') && s.includes(',')) return Number(s.replace(/\./g, '').replace(',', '.'));
  if (s.includes(',')) return Number(s.replace(',', '.'));
  return Number(s);
}

// Espelho fiel de scripts/gerar_site.py:108-148.
function refsDe(texto, codigoBap) {
  if (!texto) return [];
  const proprio = soCodigo(codigoBap);
  let t = String(texto).replace(/^\s*REFER[ÊE]NCIAS?\s+CRUZADAS?\s*[-:]\s*/i, '');
  t = t.split(/\s*;\s*/).map((x) => x.split(' | ')[0]).join('; ');
  t = t.replace(/\s*[\r\n]+\s*/g, ', ');

  const saida = [];
  for (const parteBruta of t.split(SPLIT_REFS_RE)) {
    const parte = parteBruta.replace(/^[\s;,]+|[\s;,]+$/g, '');
    if (!parte) continue;
    const m = /^([^:]{1,40}):\s*(.+)$/.exec(parte);
    if (m) {
      const cod = m[2].replace(/\s*BAP\s+BOX\b.*$/i, '').trim();
      const codUp = cod.toUpperCase();
      if (cod && !['-', '0', '--', 'N/A', '#N/A'].includes(codUp)) {
        const bruta = m[1].trim();
        const marca = bruta.replace(PREFIXO_E_PN, '').trim();
        const ehPropria = [bruta, marca].some((x) => MARCAS_PROPRIAS.has(x.toUpperCase().replace(/\s+/g, ' ')));
        if (!ehPropria && !ehFornecedor(bruta)) {
          saida.push({ m: ehConcorrente(marca) ? soCodigo(marca) : marca, c: cod });
        }
      }
    } else {
      saida.push({ m: '', c: parte });
    }
  }
  const vistos = new Set();
  const unicas = [];
  for (const x of saida) {
    const codNorm = soCodigo(x.c);
    const k = `${normalizar(x.m).toUpperCase().replace(/\W/g, '')}|${codNorm}`;
    if (!vistos.has(k) && !(proprio && codNorm === proprio)) {
      vistos.add(k);
      unicas.push(x);
    }
  }
  unicas.sort((a, b) => Number(ehConcorrente(a.m)) - Number(ehConcorrente(b.m)));
  return unicas;
}

function extrasDe(texto) {
  if (!texto) return [];
  const itens = [];
  const vistos = new Set();
  for (const parte of texto.split('|')) {
    const idx = parte.indexOf(':');
    if (idx < 0) continue;
    const k = parte.slice(0, idx).trim();
    const v = numeroCurto(parte.slice(idx + 1).trim());
    const low = v.toLowerCase();
    if (!v || low.startsWith('http') || low === 'nan' || low === 'none' || low === '-' || low === '0') continue;
    const chave = normalizar(k).toUpperCase().replace(/\s+/g, '_');
    for (const [rx, nome] of FICHA) {
      if (rx.test(chave)) {
        const r = nome || rotuloFicha(k);
        if (r && !vistos.has(r)) {
          vistos.add(r);
          itens.push([r, v]);
        }
        break;
      }
    }
  }
  return itens;
}

function montadoraDe(dadosAdicionais) {
  if (!dadosAdicionais) return '';
  for (const parte of dadosAdicionais.split('|')) {
    const idx = parte.indexOf(':');
    if (idx < 0) continue;
    const k = normalizar(parte.slice(0, idx)).toUpperCase().trim();
    if (k === 'MONTADORA' || k === 'MARCA_VEICULO' || k === 'MARCA VEICULO') {
      const v = parte.slice(idx + 1).trim().toUpperCase();
      return MONTADORAS[v] || v;
    }
  }
  return '';
}

function semMarcaConcorrente(p) {
  if (!Array.isArray(p?.r) || p.r.length === 0) return p;
  return { ...p, r: p.r.map((x) => (ehConcorrente(x?.m) ? { ...x, m: '*' } : x)) };
}

function conferirTravaProdutos(produtos) {
  for (const p of produtos) {
    const m = TRAVA.exec(JSON.stringify(semMarcaConcorrente(p)));
    if (m) return { codigo: p.c || 'sem código', termo: m[0] };
  }
  return null;
}

// 2ª passada completa no JSON final (espelho de scripts/gerar_site.py:572) + bloqueio de chaves proibidas/fora da lista branca.
function validarJsonProdutosSeguro(dados) {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
    return { ok: false, erro: 'Arquivo de produtos inválido.' };
  }
  if (!Array.isArray(dados.produtos) || dados.produtos.length === 0) {
    return { ok: false, erro: 'Arquivo de produtos sem lista válida.' };
  }
  if (temCampoProibido(dados)) {
    return { ok: false, erro: 'Base de Produtos bloqueada: campo interno ou proibido detectado.' };
  }
  for (const k of Object.keys(dados)) {
    if (!CHAVES_TOPO_PRODUTOS.has(k)) {
      return { ok: false, erro: `Base de Produtos bloqueada: chave não permitida na raiz (${k}).` };
    }
  }
  for (const p of dados.produtos) {
    if (!p || typeof p !== 'object' || Array.isArray(p) || typeof p.c !== 'string' || !p.c.trim()) {
      return { ok: false, erro: 'Base de Produtos bloqueada: produto inválido na lista.' };
    }
    for (const k of Object.keys(p)) {
      if (!CHAVES_ITEM_PRODUTO.has(k)) {
        return { ok: false, erro: `Base de Produtos bloqueada: campo não permitido (${k}) no código ${p.c}.` };
      }
    }
  }
  const viol = conferirTravaProdutos(dados.produtos);
  if (viol) {
    return { ok: false, erro: `Base de Produtos bloqueada: termo interno proibido encontrado no código ${viol.codigo}.` };
  }
  const textoFinal = JSON.stringify({
    ...dados,
    produtos: dados.produtos.map(semMarcaConcorrente),
  });
  const mGlobal = TRAVA.exec(textoFinal);
  if (mGlobal) {
    return { ok: false, erro: 'Base de Produtos bloqueada: termo interno proibido detectado no arquivo final.' };
  }
  return { ok: true, dados };
}

function dataIsoDe(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    const br = textoData(v);
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br || '');
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  }
  const s = String(v).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return null;
}

function pareceJson(buf) {
  for (let i = 0; i < Math.min(buf.length, 32); i++) {
    const b = buf[i];
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) continue;
    return b === 0x7b || b === 0x5b;
  }
  return false;
}

// Lê BASE_CLIENTE.xlsx (aba HIST_DETALHADO) ou JSON já sanitizado, descartando 100% de preço/valor/PII.
export function processarHistoricoUpload(buf, limites = {}) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, erro: 'Arquivo vazio.' };
  }
  if (pareceJson(buf)) {
    let parsed;
    try { parsed = JSON.parse(buf.toString('utf8')); } catch { return { ok: false, erro: 'Arquivo JSON inválido.' }; }
    return validarPayloadHistorico(parsed);
  }
  let tabela;
  try {
    tabela = lerXlsx(buf, { ...limites, nomeAba: 'HIST_DETALHADO' });
  } catch (e) {
    if (e.message === 'aba') {
      try {
        tabela = lerXlsx(buf, limites);
      } catch (e2) {
        return { ok: false, erro: e2.message === 'grande' ? 'Planilha acima do limite permitido.' : 'Planilha .xlsx inválida.' };
      }
    } else {
      return { ok: false, erro: e.message === 'grande' ? 'Planilha acima do limite permitido.' : 'Planilha .xlsx inválida.' };
    }
  }
  const cab = (tabela[0] || []).map((h) => normalizar(h).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim());
  const achar = (...nomes) => cab.findIndex((h) => nomes.includes(h));
  const iCnpj = achar('CNPJ', 'CGC');
  const iCod = achar('COD PRODUTO', 'CODIGO PRODUTO', 'CODIGO BAP', 'CODIGO', 'COD_PRODUTO');
  const iQtd = achar('QTD', 'QUANTIDADE', 'QTD TOTAL');
  const iDesc = achar('DESCRICAO PRODUTO', 'DESCRICAO', 'PRODUTO');
  const iData = achar('DT COMPRA', 'DATA COMPRA', 'ULTIMA COMPRA', 'DATA NF', 'DATA');
  const iNome = achar('NOME CLIENTE', 'RAZAO SOCIAL', 'CLIENTE', 'NOME FANTASIA');
  const faltam = [];
  if (iCnpj < 0) faltam.push('CNPJ');
  if (iCod < 0) faltam.push('COD PRODUTO');
  if (iQtd < 0) faltam.push('QTD');
  if (faltam.length) {
    return { ok: false, erro: `Faltam as colunas obrigatórias ${faltam.join(', ')} na aba HIST_DETALHADO.` };
  }

  // Mapa opcional de nomes da aba BASE_CLIENTE (só CNPJ -> NOME_CLIENTE, sem dado pessoal)
  const nomesPorCnpj = new Map();
  try {
    const tabCli = lerXlsx(buf, { ...limites, nomeAba: 'BASE_CLIENTE' });
    const cabCli = (tabCli[0] || []).map((h) => normalizar(h).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim());
    const cCnpj = cabCli.findIndex((h) => h === 'CNPJ');
    const cNome = cabCli.findIndex((h) => h === 'NOME CLIENTE' || h === 'NOME FANTASIA');
    if (cCnpj >= 0 && cNome >= 0) {
      for (let r = 1; r < tabCli.length; r++) {
        const l = tabCli[r];
        if (!l) continue;
        const cnpj = normCnpj(l[cCnpj]);
        const nome = limparTexto(String(l[cNome] ?? ''), 140);
        if (cnpj && nome && !nomesPorCnpj.has(cnpj)) nomesPorCnpj.set(cnpj, nome);
      }
    }
  } catch { /* aba BASE_CLIENTE opcional */ }

  const porCnpj = new Map();
  let maxData = null;
  for (let r = 1; r < tabela.length; r++) {
    const l = tabela[r];
    if (!l) continue;
    const cnpj = normCnpj(l[iCnpj]);
    const codigo = limparTexto(String(l[iCod] ?? ''), 40).toUpperCase();
    const qtdBruta = parseNumeroBr(l[iQtd]);
    if (!cnpj || !codigo || !Number.isFinite(qtdBruta) || qtdBruta <= 0) continue;
    const desc = iDesc >= 0 ? limparTexto(String(l[iDesc] ?? ''), 160) : '';
    const dt = iData >= 0 ? dataIsoDe(l[iData]) : null;
    if (dt && (!maxData || dt > maxData)) maxData = dt;
    let cli = porCnpj.get(cnpj);
    if (!cli) {
      const nome = (iNome >= 0 ? limparTexto(String(l[iNome] ?? ''), 140) : '') || nomesPorCnpj.get(cnpj) || '';
      cli = { cnpj, nome, mapa: new Map() };
      porCnpj.set(cnpj, cli);
    }
    const prev = cli.mapa.get(codigo);
    if (prev) {
      prev.qtd_total += qtdBruta;
      prev.compras += 1;
      if (dt && (!prev.ultima_compra || dt > prev.ultima_compra)) prev.ultima_compra = dt;
      if (!prev.descricao && desc) prev.descricao = desc;
    } else {
      cli.mapa.set(codigo, { codigo, descricao: desc, qtd_total: qtdBruta, compras: 1, ultima_compra: dt });
    }
  }

  const clientes = [];
  for (const cli of porCnpj.values()) {
    const itens = [...cli.mapa.values()];
    if (itens.length > 0) clientes.push({ cnpj: cli.cnpj, nome: cli.nome, itens });
  }
  if (clientes.length === 0) {
    return { ok: false, erro: 'Nenhum histórico válido encontrado na planilha.' };
  }
  return validarPayloadHistorico({
    referencia: maxData ? maxData.slice(0, 7) : null,
    gerado_em: new Date().toISOString(),
    clientes,
  });
}

// Lê BASE_BAP_UNIFICADA_PRODUTOS_BAP.xlsx (aba PRODUTOS) ou JSON, aplicando lista branca FICHA e trava dura TRAVA.
export function processarProdutosUpload(buf, baseAtual, limites = {}) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, erro: 'Arquivo vazio.' };
  }
  if (pareceJson(buf)) {
    let parsed;
    try { parsed = JSON.parse(buf.toString('utf8')); } catch { return { ok: false, erro: 'Arquivo JSON inválido.' }; }
    const verif = validarJsonProdutosSeguro(parsed);
    if (!verif.ok) return verif;
    const sanitizado = {
      gerado_em: new Date().toISOString(),
      fonte: typeof parsed.fonte === 'string' && parsed.fonte.trim() ? parsed.fonte.trim() : 'upload-admin',
      total: parsed.produtos.length,
      ...(parsed.sc && typeof parsed.sc === 'object' ? { sc: parsed.sc } : (baseAtual?.sc ? { sc: baseAtual.sc } : {})),
      produtos: parsed.produtos,
    };
    return validarJsonProdutosSeguro(sanitizado);
  }

  let tabela;
  try {
    tabela = lerXlsx(buf, { ...limites, nomeAba: 'PRODUTOS' });
  } catch (e) {
    if (e.message === 'aba') {
      try { tabela = lerXlsx(buf, limites); } catch (e2) {
        return { ok: false, erro: e2.message === 'grande' ? 'Planilha acima do limite permitido.' : 'Planilha .xlsx inválida.' };
      }
    } else {
      return { ok: false, erro: e.message === 'grande' ? 'Planilha acima do limite permitido.' : 'Planilha .xlsx inválida.' };
    }
  }

  const cab = (tabela[0] || []).map((h) => normalizar(h).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, ''));
  const pos = Object.fromEntries(cab.map((h, i) => [h, i]).filter(([h]) => h));
  const faltam = ['CODIGO_BAP', 'DESCRICAO'].filter((c) => !(c in pos));
  if (faltam.length) {
    return { ok: false, erro: `Faltam as colunas obrigatórias ${faltam.join(', ')} na aba PRODUTOS.` };
  }

  const existentes = new Map();
  for (const p of Array.isArray(baseAtual?.produtos) ? baseAtual.produtos : []) {
    if (p && typeof p.c === 'string') existentes.set(p.c.trim().toUpperCase(), p);
  }

  const cel = (l, col) => (col in pos ? limparCelula(l[pos[col]]) : '');
  const produtos = [];
  const vistos = new Set();

  for (let r = 1; r < tabela.length; r++) {
    const l = tabela[r];
    if (!l) continue;
    const codigo = cel(l, 'CODIGO_BAP').toUpperCase();
    const desc = cel(l, 'DESCRICAO');
    if (!codigo || !desc || vistos.has(codigo)) continue;

    const noCat = normalizar(cel(l, 'NO_CATALOGO_DIGITAL')).toUpperCase();
    if (noCat === 'NAO' || noCat === '0' || noCat === 'FALSE' || noCat === 'N') continue;
    const status = normalizar(cel(l, 'STATUS_CADASTRO')).toUpperCase();
    if (status === 'INATIVO' || status === 'EXCLUIDO') continue;

    vistos.add(codigo);
    const prev = existentes.get(codigo) || null;
    const aplic = cel(l, 'APLICACAO');
    const po = cel(l, 'POSICAO');
    const la = cel(l, 'LADO');
    const refs = refsDe(cel(l, 'REFERENCIAS_CRUZADAS'), codigo);
    const dadosAd = cel(l, 'DADOS_ADICIONAIS');
    // Cortes T-0047 P4/P5 idênticos a gerar_site.py:395-400
    const extras = extrasDe(dadosAd).filter(([rot]) => {
      const up = normalizar(rot).toUpperCase();
      if (up === 'CATEGORIA' || up === 'MONTADORA') return false;
      if (rot === 'Posição e lado' && (po || la)) return false;
      if (rot === 'Modelos' && aplic) return false;
      return true;
    });
    const mo = montadoraDe(dadosAd) || (prev?.mo || '');

    const item = { c: codigo, d: desc };
    if (aplic) item.a = aplic;
    if (refs.length) item.r = refs;
    if (extras.length) item.x = extras;
    if (mo) item.mo = mo;
    const mapCampos = [
      ['p', 'PRODUTO'], ['ca', 'CATEGORIA'], ['si', 'SISTEMA'], ['fa', 'FAMILIA'], ['li', 'LINHA'],
      ['po', 'POSICAO'], ['la', 'LADO'], ['de', 'DETALHE_CATALOGO'], ['oj', 'OFERECA_JUNTO'],
    ];
    for (const [k, col] of mapCampos) {
      const v = cel(l, col);
      if (v) item[k] = v;
    }
    // Preserva foto real (campo `i`), veículos (`ve` e `vo`), sistemas (`ss`) e anos (`an`) do produto existente
    if (prev) {
      if (prev.i && typeof prev.i === 'string') item.i = prev.i;
      if (Array.isArray(prev.ve) && prev.ve.length && (!aplic || prev.a === aplic)) item.ve = prev.ve;
      if (prev.vo && (!aplic || prev.a === aplic)) item.vo = prev.vo;
      if (Array.isArray(prev.ss) && prev.ss.length) item.ss = prev.ss;
      if (Array.isArray(prev.an) && prev.an.length) item.an = prev.an;
    }
    produtos.push(item);
  }

  if (produtos.length === 0) {
    return { ok: false, erro: 'Nenhum produto ativo encontrado na aba PRODUTOS.' };
  }

  const dados = {
    gerado_em: new Date().toISOString(),
    fonte: 'upload-admin',
    total: produtos.length,
    ...(baseAtual?.sc ? { sc: baseAtual.sc } : {}),
    produtos,
  };
  return validarJsonProdutosSeguro(dados);
}

async function gravarBinarioAtomico(arq, buf) {
  const tmp = `${arq}.${process.pid}.${Date.now()}.tmp`;
  const h = await fsp.open(tmp, 'w', 0o600);
  try {
    await h.writeFile(buf);
    await h.sync();
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  } finally {
    await h.close();
  }
  try {
    await fsp.rename(tmp, arq);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

async function copiarBackupAtomico(origem, destino) {
  const buf = await fsp.readFile(origem);
  await gravarBinarioAtomico(destino, buf);
}

export function criarGestorUploads({
  pastaDados,
  estoque,
  lojaHistorico,
  arquivoProdutosPadrao,
  onProdutosMudou = () => {},
  agora = Date.now,
  log = () => {},
  limites = {},
}) {
  const pastaUploads = path.join(pastaDados, 'uploads');
  const arqMeta = path.join(pastaUploads, 'meta.json');
  const arqEstoque = path.join(pastaUploads, 'ESTOQUE_BAP.xlsx');
  const arqEstoqueAnt = path.join(pastaUploads, 'ESTOQUE_BAP.xlsx.anterior');
  const arqHistorico = path.join(pastaDados, 'historico-clientes.json');
  const arqHistoricoAnt = path.join(pastaUploads, 'historico-clientes.json.anterior');
  const arqProdutos = path.join(pastaUploads, 'produtos.json');
  const arqProdutosAnt = path.join(pastaUploads, 'produtos.json.anterior');

  let meta = { estoque: {}, historico: {}, produtos: {} };
  try {
    const lido = JSON.parse(fs.readFileSync(arqMeta, 'utf8'));
    if (lido && typeof lido === 'object') {
      meta = {
        estoque: lido.estoque && typeof lido.estoque === 'object' ? lido.estoque : {},
        historico: lido.historico && typeof lido.historico === 'object' ? lido.historico : {},
        produtos: lido.produtos && typeof lido.produtos === 'object' ? lido.produtos : {},
      };
    }
  } catch { /* sem meta ainda */ }

  let fila = Promise.resolve();
  const emFila = (fn) => { const r = fila.then(fn, fn); fila = r.catch(() => {}); return r; };

  async function garantirPasta() {
    await fsp.mkdir(pastaUploads, { recursive: true, mode: 0o700 });
  }

  async function salvarMeta() {
    await garantirPasta();
    await gravarAtomico(arqMeta, JSON.stringify(meta, null, 2) + '\n');
  }

  function arquivoProdutosAtivo() {
    return fs.existsSync(arqProdutos) ? arqProdutos : arquivoProdutosPadrao;
  }

  async function lerProdutosAtual() {
    try {
      const arq = arquivoProdutosAtivo();
      return JSON.parse(await fsp.readFile(arq, 'utf8'));
    } catch {
      return null;
    }
  }

  async function status() {
    const posEst = estoque.posicao ? estoque.posicao() : null;
    const hist = lojaHistorico.metadados();
    const prod = await lerProdutosAtual();
    const temAntEst = fs.existsSync(arqEstoqueAnt);
    const temAntHist = fs.existsSync(arqHistoricoAnt);
    const temAntProd = fs.existsSync(arqProdutosAnt);

    return {
      estoque: {
        disponivel: estoque.estado() === 'ok',
        posicao: posEst,
        linhas: estoque.tamanho(),
        atualizado_em: meta.estoque.atualizado_em || null,
        responsavel: meta.estoque.responsavel || null,
        anterior: temAntEst ? {
          salva_em: meta.estoque.anterior_salva_em || null,
          responsavel: meta.estoque.anterior_responsavel || 'Administrador',
        } : null,
      },
      historico: {
        disponivel: hist.total_clientes > 0,
        atualizado_em: meta.historico.atualizado_em || hist.atualizado_em || null,
        clientes: hist.total_clientes,
        itens: hist.total_itens,
        responsavel: meta.historico.responsavel || null,
        anterior: temAntHist ? {
          salva_em: meta.historico.anterior_salva_em || null,
          responsavel: meta.historico.anterior_responsavel || 'Administrador',
        } : null,
      },
      produtos: {
        disponivel: Boolean(prod && Array.isArray(prod.produtos) && prod.produtos.length > 0),
        atualizado_em: meta.produtos.atualizado_em || prod?.gerado_em || null,
        total: Array.isArray(prod?.produtos) ? prod.produtos.length : 0,
        responsavel: meta.produtos.responsavel || null,
        anterior: temAntProd ? {
          salva_em: meta.produtos.anterior_salva_em || null,
          responsavel: meta.produtos.anterior_responsavel || 'Administrador',
        } : null,
      },
    };
  }

  async function enviarEstoque(buf, { responsavel = 'Administrador' } = {}) {
    return emFila(async () => {
      if (!Buffer.isBuffer(buf) || buf.length === 0) return { ok: false, status: 400, erro: 'Arquivo vazio.' };
      const antesPos = estoque.posicao ? estoque.posicao() : null;
      const antesEm = meta.estoque.atualizado_em || (antesPos?.data && antesPos?.hora ? `${antesPos.data} ${antesPos.hora}` : null);
      const antesResp = meta.estoque.responsavel || responsavel;

      const t0 = agora();
      let baseValidada;
      try {
        baseValidada = estoque.validarBuffer ? estoque.validarBuffer(buf) : null;
      } catch (e) {
        if (e.message === 'colunas' && Array.isArray(e.faltam) && e.faltam.length) {
          return {
            ok: false,
            status: 400,
            erro: `Estoque e Preços bloqueado: faltam as colunas ${e.faltam.join(', ')}. Corrija a planilha e selecione novamente.`,
          };
        }
        if (e.message === 'grande' || e.message === 'linhas' || e.message === 'colunas') {
          return { ok: false, status: 400, erro: 'Estoque e Preços bloqueado: planilha acima do limite permitido.' };
        }
        if (e.message === 'vazia') {
          return { ok: false, status: 400, erro: 'Estoque e Preços bloqueado: a planilha não tem linhas de dados.' };
        }
        return { ok: false, status: 400, erro: 'Estoque e Preços bloqueado: arquivo .xlsx inválido.' };
      }

      // Grava em disco (backup 0600 atômico + nova planilha 0600 atômica) ANTES de trocar a memória
      await garantirPasta();
      if (fs.existsSync(arqEstoque)) {
        await copiarBackupAtomico(arqEstoque, arqEstoqueAnt);
        meta.estoque.anterior_salva_em = antesEm;
        meta.estoque.anterior_responsavel = antesResp;
      }
      await gravarBinarioAtomico(arqEstoque, buf);
      const aplicado = baseValidada && estoque.aplicarBase
        ? estoque.aplicarBase(baseValidada, t0)
        : estoque.aplicarBuffer(buf);
      meta.estoque.atualizado_em = new Date(agora()).toISOString();
      meta.estoque.responsavel = responsavel;
      await salvarMeta();
      log(`upload estoque ok ${aplicado.total} linhas`);
      return { ok: true, status: 200, ...aplicado };
    });
  }

  async function enviarHistorico(buf, { responsavel = 'Administrador' } = {}) {
    return emFila(async () => {
      const res = processarHistoricoUpload(buf, limites);
      if (!res.ok) return { ok: false, status: 400, erro: `Histórico de clientes bloqueado: ${res.erro}` };
      const histAntes = lojaHistorico.metadados();
      await garantirPasta();
      if (fs.existsSync(arqHistorico)) {
        await copiarBackupAtomico(arqHistorico, arqHistoricoAnt);
        meta.historico.anterior_salva_em = meta.historico.atualizado_em || histAntes.atualizado_em || new Date(agora()).toISOString();
        meta.historico.anterior_responsavel = meta.historico.responsavel || responsavel;
      }
      await lojaHistorico.substituir(res.dados);
      const depois = lojaHistorico.metadados();
      meta.historico.atualizado_em = new Date(agora()).toISOString();
      meta.historico.responsavel = responsavel;
      await salvarMeta();
      log(`upload historico ok ${depois.total_clientes} clientes`);
      return { ok: true, status: 200, total_clientes: depois.total_clientes, total_itens: depois.total_itens };
    });
  }

  async function enviarProdutos(buf, { responsavel = 'Administrador' } = {}) {
    return emFila(async () => {
      const atual = await lerProdutosAtual();
      const res = processarProdutosUpload(buf, atual, limites);
      if (!res.ok) return { ok: false, status: 400, erro: res.erro };
      await garantirPasta();
      const origemAnt = arquivoProdutosAtivo();
      if (origemAnt && fs.existsSync(origemAnt)) {
        await copiarBackupAtomico(origemAnt, arqProdutosAnt);
        meta.produtos.anterior_salva_em = meta.produtos.atualizado_em || atual?.gerado_em || new Date(agora()).toISOString();
        meta.produtos.anterior_responsavel = meta.produtos.responsavel || responsavel;
      }
      await gravarAtomico(arqProdutos, JSON.stringify(res.dados));
      meta.produtos.atualizado_em = new Date(agora()).toISOString();
      meta.produtos.responsavel = responsavel;
      await salvarMeta();
      onProdutosMudou();
      log(`upload produtos ok ${res.dados.total} itens`);
      return { ok: true, status: 200, total: res.dados.total };
    });
  }

  async function restaurar(base, { responsavel = 'Administrador' } = {}) {
    return emFila(async () => {
      if (!BASES_UPLOAD.has(base)) return { ok: false, status: 404, erro: 'Base não encontrada.' };
      if (base === 'estoque') {
        if (!fs.existsSync(arqEstoqueAnt)) return { ok: false, status: 404, erro: 'Nenhuma versão anterior de Estoque e Preços.' };
        const bufAnt = await fsp.readFile(arqEstoqueAnt);
        const t0 = agora();
        const baseValidada = estoque.validarBuffer ? estoque.validarBuffer(bufAnt) : null;
        await gravarBinarioAtomico(arqEstoque, bufAnt);
        const aplicado = baseValidada && estoque.aplicarBase
          ? estoque.aplicarBase(baseValidada, t0)
          : estoque.aplicarBuffer(bufAnt);
        await fsp.rm(arqEstoqueAnt, { force: true });
        meta.estoque.atualizado_em = new Date(agora()).toISOString();
        meta.estoque.responsavel = responsavel;
        meta.estoque.anterior_salva_em = null;
        meta.estoque.anterior_responsavel = null;
        await salvarMeta();
        log(`restaurar estoque ok ${aplicado.total} linhas`);
        return { ok: true, status: 200, base, ...aplicado };
      }
      if (base === 'historico') {
        if (!fs.existsSync(arqHistoricoAnt)) return { ok: false, status: 404, erro: 'Nenhuma versão anterior de Histórico de clientes.' };
        let bruto;
        try { bruto = JSON.parse(await fsp.readFile(arqHistoricoAnt, 'utf8')); } catch { return { ok: false, status: 400, erro: 'Versão anterior de Histórico inválida.' }; }
        if (!bruto || typeof bruto !== 'object' || temCampoProibido(bruto)) {
          return { ok: false, status: 400, erro: 'Restauração bloqueada: versão anterior de Histórico contém dados proibidos.' };
        }
        const payload = Array.isArray(bruto.clientes)
          ? bruto
          : (bruto.porCnpj && typeof bruto.porCnpj === 'object'
            ? { referencia: bruto.referencia ?? null, gerado_em: bruto.gerado_em ?? null, clientes: Object.values(bruto.porCnpj) }
            : null);
        const verif = validarPayloadHistorico(payload);
        if (!verif.ok) return { ok: false, status: 400, erro: `Restauração bloqueada: ${verif.erro}` };
        await lojaHistorico.substituir(verif.dados);
        await fsp.rm(arqHistoricoAnt, { force: true });
        meta.historico.atualizado_em = new Date(agora()).toISOString();
        meta.historico.responsavel = responsavel;
        meta.historico.anterior_salva_em = null;
        meta.historico.anterior_responsavel = null;
        await salvarMeta();
        log('restaurar historico ok');
        return { ok: true, status: 200, base };
      }
      if (base === 'produtos') {
        if (!fs.existsSync(arqProdutosAnt)) return { ok: false, status: 404, erro: 'Nenhuma versão anterior de Base de Produtos.' };
        let parsed;
        try { parsed = JSON.parse(await fsp.readFile(arqProdutosAnt, 'utf8')); } catch { return { ok: false, status: 400, erro: 'Versão anterior de Base de Produtos inválida.' }; }
        const verif = validarJsonProdutosSeguro(parsed);
        if (!verif.ok) return { ok: false, status: 400, erro: verif.erro };
        await gravarAtomico(arqProdutos, JSON.stringify(verif.dados));
        await fsp.rm(arqProdutosAnt, { force: true });
        meta.produtos.atualizado_em = new Date(agora()).toISOString();
        meta.produtos.responsavel = responsavel;
        meta.produtos.anterior_salva_em = null;
        meta.produtos.anterior_responsavel = null;
        await salvarMeta();
        onProdutosMudou();
        log('restaurar produtos ok');
        return { ok: true, status: 200, base };
      }
      return { ok: false, status: 404, erro: 'Base não encontrada.' };
    });
  }

  return {
    arqEstoque,
    arquivoProdutosAtivo,
    status,
    enviarEstoque,
    enviarHistorico,
    enviarProdutos,
    restaurar,
  };
}
