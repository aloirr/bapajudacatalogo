// Upload e restauração de dados do Catálogo Online pelo Admin (T-0057, T-0058).
// Node 20+, sem dependências externas.
// Bases suportadas:
//   1. estoque   (ESTOQUE_BAP.xlsx) -> validado e aplicado em memória + salvo em PASTA_DADOS/uploads/
//   2. historico (BASE_CLIENTE.xlsx aba HIST_DETALHADO ou JSON) -> sanitizado sem preço/valor/PII + salvo via lojaHistorico
//   3. produtos  (BASE_BAP_UNIFICADA_PRODUTOS_BAP.xlsx aba PRODUTOS ou JSON) -> lista branca FICHA + trava dura TRAVA
//   4. fotos     (FOTOS_PRODUTOS.zip em lotes/partes sem limite artificial) -> magic bytes, anti Zip Slip/Bomb + /uploads/img/
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { lerXlsx, normalizar, textoData } from './estoque.mjs';
import { gravarAtomico, limparTexto, normCnpj, temCampoProibido, validarPayloadHistorico } from './historico.mjs';

export const UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
export const FOTOS_LOTE_MAX_BYTES = 16 * 1024 * 1024;
export const FOTOS_IMAGEM_MAX_BYTES = 10 * 1024 * 1024;
export const FOTOS_LOTE_MAX_ITENS = 200;
export const DISCO_RESERVA_MIN_BYTES = 20 * 1024 * 1024;
export const BASES_UPLOAD = new Set(['estoque', 'historico', 'produtos', 'fotos']);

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
const PREFIXO_E_PN = new RegExp(`^${PREFIXO_SRC}|\\s+PN$`, 'ig');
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

// Espelho fiel de scripts/gerar_site.py:223-245 ("Leve também" e sistemas de rolamentos).
const SIS_COMPAT = {
  SUSPENSÃO: ['SUSPENSÃO', 'DIREÇÃO'],
  DIREÇÃO: ['DIREÇÃO', 'SUSPENSÃO'],
  TRANSMISSÃO: ['TRANSMISSÃO', 'CÂMBIO E DIFERENCIAL', 'RODAGEM'],
  'CÂMBIO E DIFERENCIAL': ['CÂMBIO E DIFERENCIAL', 'TRANSMISSÃO'],
  RODAGEM: ['RODAGEM', 'FREIO'],
  FREIO: ['FREIO', 'RODAGEM', 'QUÍMICOS'],
  ARREFECIMENTO: ['ARREFECIMENTO', 'MOTOR', 'QUÍMICOS'],
  MOTOR: ['MOTOR', 'ARREFECIMENTO', 'FILTRAÇÃO', 'ELÉTRICA'],
  ELÉTRICA: ['ELÉTRICA', 'MOTOR', 'LUBRIFICANTES'],
  FILTRAÇÃO: ['FILTRAÇÃO', 'MOTOR', 'LUBRIFICANTES'],
  LUBRIFICANTES: ['LUBRIFICANTES', 'FILTRAÇÃO', 'ELÉTRICA'],
  QUÍMICOS: ['QUÍMICOS', 'ARREFECIMENTO', 'FREIO'],
};

const ROL_SISTEMAS = [
  [/CAMBIO|DIFERENCIAL|COROA|PINHAO|SATELITE|CAIXA DE (?:MUDANCA|MARCHA)|EIXO (?:PILOTO|PRIMARIO|SECUNDARIO|INTERMEDIARIO)|CONTRA ?EIXO|TRANSMISSAO MANUAL|REDUTOR|TOMADA DE FORCA/, 'CÂMBIO E DIFERENCIAL'],
  [/CARDA|SEMI.?EIXO|EMBREAGEM|MANCAL CENTRAL/, 'TRANSMISSÃO'],
  [/\bRODA|\bCUBO/, 'RODAGEM'],
  [/ALTERNADOR|POLIA|TENSOR|INDUZIDO|ELETROVENTILADOR|COMANDO/, 'MOTOR'],
];

const VE_SITUACAO = 'separado';
const FUSO_MANAUS_MS = -4 * 60 * 60 * 1000;

// Espelho de scripts/gerar_site.py:568 — "DD/MM/AAAA HH:MM" em horário de Manaus (UTC-4 fixo, sem horário de verão).
export function formatarDataManaus(ts = Date.now()) {
  const n = typeof ts === 'number' && Number.isFinite(ts) ? ts : Date.now();
  const d = new Date(n + FUSO_MANAUS_MS);
  const p = (v) => String(v).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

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

// Espelho fiel de scripts/gerar_site.py:248-360 (pares, sistemas, anos, montadora e aba VEICULOS).
function paresDe(brutos) {
  if (!brutos) return [];
  const pares = [];
  for (const parte of String(brutos).split('|')) {
    const idx = parte.indexOf(':');
    if (idx < 0) continue;
    pares.push([parte.slice(0, idx).trim(), parte.slice(idx + 1).trim()]);
  }
  return pares;
}

function sistemaBase(s) {
  const limpo = String(s || '').trim();
  return limpo ? [limpo.toUpperCase()] : [];
}

function sistemasDe(produto, sistema, descricao, detalhe, posicao) {
  if (String(produto || '').trim() !== 'Rolamentos') {
    return sistemaBase(sistema);
  }
  const t = normalizar([descricao, detalhe, posicao].filter(Boolean).join(' | ')).toUpperCase();
  const achou = new Set();
  for (const [rx, nome] of ROL_SISTEMAS) {
    if (rx.test(t)) achou.add(nome);
  }
  const lista = [...achou].sort();
  return lista.length ? lista : sistemaBase(sistema);
}

function anosDe(texto) {
  if (!texto) return [];
  const ini = /ANO_INICIO:\s*(\d{4})/.exec(texto);
  if (!ini) return [];
  const fim = /ANO_FIM:\s*(\d{4})/.exec(texto);
  return [Number(ini[1]), fim ? Number(fim[1]) : 2100];
}

function montadoraDe(pares, aplicacao) {
  let nome = '';
  for (const [k, v] of pares) {
    const kNorm = normalizar(k).toUpperCase().trim();
    if (kNorm === 'MONTADORA' || kNorm === 'MARCA_VEICULO' || kNorm === 'MARCA VEICULO') {
      nome = v.toUpperCase();
      break;
    }
  }
  if (!nome && aplicacao) {
    const m = /^\s*([A-ZÀ-Ú][A-ZÀ-Ú /&-]{1,25}?)\s+-\s+/.exec(aplicacao);
    nome = m ? m[1].trim() : '';
  }
  nome = nome.replace(/\s+/g, ' ').replace(/^[ /-]+|[ /-]+$/g, '');
  nome = nome.replace(/\s*\/\s*/g, '/');
  return MONTADORAS[nome] || nome;
}

function anoVe(v) {
  const s = limparCelula(v);
  if (!s) return 0;
  const n = Math.trunc(Number(s));
  return Number.isFinite(n) && n >= 1900 && n <= 2100 ? n : 0;
}

function extrairVeiculosTabela(tabela) {
  const cab = (tabela[0] || []).map((h) => normalizar(h).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, ''));
  const pos = Object.fromEntries(cab.map((h, i) => [h, i]).filter(([h]) => h));
  const faltam = ['CODIGO_BAP', 'FABRICANTE', 'MODELO', 'SITUACAO'].filter((c) => !(c in pos));
  if (faltam.length) {
    return { ok: false, erro: `Faltam as colunas obrigatórias ${faltam.join(', ')} na aba VEICULOS.` };
  }
  const cel = (l, col) => (col in pos ? limparCelula(l[pos[col]]) : '');
  const ano = (l, col) => (col in pos ? anoVe(l[pos[col]]) : 0);

  const ve = new Map();
  const vo = new Map();
  const vistos = new Set();
  for (let r = 1; r < tabela.length; r++) {
    const l = tabela[r];
    if (!l) continue;
    const cod = cel(l, 'CODIGO_BAP').toUpperCase();
    if (!cod || normalizar(cel(l, 'SITUACAO')).toLowerCase() !== VE_SITUACAO) continue;
    const fab = cel(l, 'FABRICANTE');
    const mod = cel(l, 'MODELO');
    const ver = cel(l, 'VERSAO');
    if (!fab || !mod) continue;
    let ini = ano(l, 'ANO_INICIO');
    let fim = ano(l, 'ANO_FIM');
    if (!ini && !fim) {
      let oc = vo.get(cod);
      if (!oc) { oc = []; vo.set(cod, oc); }
      if (!oc.some(([f, m]) => f === fab && m === mod)) oc.push([fab, mod]);
      continue;
    }
    if (cel(l, 'ANO_DUVIDA')) {
      ini = 0;
      fim = 0;
    }
    const chave = `${cod}\0${fab}\0${mod}\0${ver}\0${ini}\0${fim}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    let lista = ve.get(cod);
    if (!lista) { lista = []; ve.set(cod, lista); }
    lista.push(ini || fim ? [fab, mod, ver, ini, fim] : (ver ? [fab, mod, ver] : [fab, mod]));
  }
  return { ok: true, ve, vo };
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

// Lê BASE_BAP_UNIFICADA_PRODUTOS_BAP.xlsx (abas PRODUTOS + VEICULOS) ou JSON, aplicando lista branca FICHA e trava dura TRAVA.
export function processarProdutosUpload(buf, baseAtual, limites = {}) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, erro: 'Arquivo vazio.' };
  }
  const agoraMs = typeof limites.agora === 'function'
    ? limites.agora()
    : (typeof limites.agora === 'number' ? limites.agora : Date.now());
  const geradoEm = formatarDataManaus(agoraMs);

  if (pareceJson(buf)) {
    let parsed;
    try { parsed = JSON.parse(buf.toString('utf8')); } catch { return { ok: false, erro: 'Arquivo JSON inválido.' }; }
    const verif = validarJsonProdutosSeguro(parsed);
    if (!verif.ok) return verif;
    const produtosJson = limites.fotosUploads instanceof Map && limites.fotosUploads.size > 0
      ? parsed.produtos.map((p) => {
          const cod = typeof p?.c === 'string' ? p.c.trim().toUpperCase() : '';
          const fotoUp = limites.fotosUploads.get(cod);
          return fotoUp ? { ...p, i: fotoUp } : p;
        })
      : parsed.produtos;
    const sanitizado = {
      gerado_em: geradoEm,
      fonte: typeof parsed.fonte === 'string' && parsed.fonte.trim() ? parsed.fonte.trim() : 'upload-admin',
      total: produtosJson.length,
      sc: parsed.sc && typeof parsed.sc === 'object' ? parsed.sc : (baseAtual?.sc || SIS_COMPAT),
      produtos: produtosJson,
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

  let temAbaVeiculos = false;
  let veMapa = new Map();
  let voMapa = new Map();
  try {
    const tabVe = lerXlsx(buf, { ...limites, nomeAba: 'VEICULOS' });
    const extVe = extrairVeiculosTabela(tabVe);
    if (!extVe.ok) return extVe;
    temAbaVeiculos = true;
    veMapa = extVe.ve;
    voMapa = extVe.vo;
  } catch (e) {
    if (e.message !== 'aba') {
      return { ok: false, erro: e.message === 'grande' ? 'Planilha acima do limite permitido.' : 'Aba VEICULOS da planilha .xlsx inválida.' };
    }
  }

  const cab = (tabela[0] || []).map((h) => normalizar(h).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, ''));
  const pos = Object.fromEntries(cab.map((h, i) => [h, i]).filter(([h]) => h));
  const faltam = ['CODIGO_BAP', 'DESCRICAO'].filter((c) => !(c in pos));
  if (faltam.length) {
    return { ok: false, erro: `Faltam as colunas obrigatórias ${faltam.join(', ')} na aba PRODUTOS.` };
  }

  const temColAplicOuDados = ('APLICACAO' in pos) || ('DADOS_ADICIONAIS' in pos);
  const temColDadosAd = 'DADOS_ADICIONAIS' in pos;
  const temColProduto = 'PRODUTO' in pos;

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
    const pares = paresDe(dadosAd);
    // Cortes T-0047 P4/P5 idênticos a gerar_site.py:395-400
    const extras = extrasDe(dadosAd).filter(([rot]) => {
      const up = normalizar(rot).toUpperCase();
      if (up === 'CATEGORIA' || up === 'MONTADORA') return false;
      if (rot === 'Posição e lado' && (po || la)) return false;
      if (rot === 'Modelos' && aplic) return false;
      return true;
    });
    const moCalc = montadoraDe(pares, aplic);
    const mo = moCalc || (!temColAplicOuDados && prev?.mo ? prev.mo : '');
    const anCalc = anosDe(dadosAd);
    const an = anCalc.length
      ? anCalc
      : (!temColDadosAd && Array.isArray(prev?.an) && prev.an.length ? prev.an : []);

    const item = { c: codigo, d: desc };
    if (aplic) item.a = aplic;
    if (refs.length) item.r = refs;
    if (extras.length) item.x = extras;
    if (mo) item.mo = mo;
    if (an.length) item.an = an;
    const mapCampos = [
      ['p', 'PRODUTO'], ['ca', 'CATEGORIA'], ['si', 'SISTEMA'], ['fa', 'FAMILIA'], ['li', 'LINHA'],
      ['po', 'POSICAO'], ['la', 'LADO'], ['de', 'DETALHE_CATALOGO'], ['oj', 'OFERECA_JUNTO'],
    ];
    for (const [k, col] of mapCampos) {
      const v = cel(l, col);
      if (v) item[k] = v;
    }

    // Sistemas do "Leve também" (ss) — espelho de gerar_site.py:420-422
    let posicaoAd = '';
    for (const [k, v] of pares) {
      if (k === 'POSICAO') posicaoAd = v;
    }
    const ssCalc = sistemasDe(item.p || '', item.si || '', desc, item.de || '', posicaoAd);
    const sisBase = sistemaBase(item.si || '');
    const ssDiferente = ssCalc.length !== sisBase.length || ssCalc.some((v, idx) => v !== sisBase[idx]);
    if (ssDiferente) {
      item.ss = ssCalc;
    } else if (!temColProduto && Array.isArray(prev?.ss) && prev.ss.length) {
      item.ss = prev.ss;
    }

    // Preserva foto real (`i`) e aplica veículos (`ve`/`vo`) da aba VEICULOS (ou preserva existentes se não houver aba VEICULOS)
    if (prev && prev.i && typeof prev.i === 'string') {
      item.i = prev.i;
    }
    if (temAbaVeiculos) {
      const veItem = veMapa.get(codigo);
      if (veItem && veItem.length) item.ve = veItem;
      const voItem = voMapa.get(codigo);
      if (voItem && voItem.length) item.vo = voItem;
    } else if (prev) {
      if (Array.isArray(prev.ve) && prev.ve.length) item.ve = prev.ve;
      if (prev.vo) item.vo = prev.vo;
    }
    if (limites.fotosUploads instanceof Map && limites.fotosUploads.has(codigo)) {
      item.i = limites.fotosUploads.get(codigo);
    }
    produtos.push(item);
  }

  if (produtos.length === 0) {
    return { ok: false, erro: 'Nenhum produto ativo encontrado na aba PRODUTOS.' };
  }

  const dados = {
    gerado_em: geradoEm,
    fonte: 'upload-admin',
    total: produtos.length,
    sc: baseAtual?.sc && typeof baseAtual.sc === 'object' ? baseAtual.sc : SIS_COMPAT,
    produtos,
  };
  return validarJsonProdutosSeguro(dados);
}

// ===== T-0058 · Fotos dos produtos (.zip sem limite artificial) =====
const RE_CODIGO_FOTO = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;
const RE_ARQ_FOTO_SERVIR = /^\/img\/([A-Za-z0-9][A-Za-z0-9._-]{0,70})$/;
const RE_SESSAO_FOTOS = /^[a-f0-9]{24}$/;
const EXTS_IMAGEM = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const EXTS_SERVIR = new Set(['.jpg', '.png', '.webp']);
const META_LIXO_ZIP = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
const MSG_ZIP_INVALIDO = 'Arquivo .zip inválido ou corrompido.';
const MSG_ZIP_CAMINHO_INVALIDO = 'Arquivo .zip bloqueado: caminho inválido.';
const MSG_DISCO_CHEIO = 'Espaço insuficiente no disco para enviar as fotos.';
const MSG_SESSAO_FOTOS = 'Sessão de envio de fotos não encontrada ou expirada.';
const contarComFoto = (lista) => lista.reduce((acc, p) => acc + (typeof p?.i === 'string' && p.i.trim() ? 1 : 0), 0);

// Confere magic bytes reais (nunca confia na extensão informada pelo cliente).
export function detectarTipoImagem(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

// Proteção anti Zip Slip + extração do código BAP (aceita fotos dentro de subpastas normais).
export function analisarNomeFoto(nomeBruto) {
  if (typeof nomeBruto !== 'string' || !nomeBruto || nomeBruto.includes('\0')) {
    return { acao: 'zip_slip' };
  }
  if (nomeBruto.startsWith('/') || nomeBruto.startsWith('\\') || /^[a-zA-Z]:/.test(nomeBruto)) {
    return { acao: 'zip_slip' };
  }
  const partes = nomeBruto.split(/[\\/]+/);
  if (partes.some((p) => p === '..')) {
    return { acao: 'zip_slip' };
  }
  if (nomeBruto.endsWith('/') || nomeBruto.endsWith('\\')) {
    return { acao: 'ignorar' };
  }
  if (partes.some((p) => p.toUpperCase() === '__MACOSX')) {
    return { acao: 'ignorar' };
  }
  const base = (partes[partes.length - 1] || '').trim();
  if (!base || base.startsWith('._') || META_LIXO_ZIP.has(base.toLowerCase())) {
    return { acao: 'ignorar' };
  }
  const ext = path.extname(base).toLowerCase();
  if (!EXTS_IMAGEM.has(ext)) {
    return { acao: 'ignorar' };
  }
  const semExt = base.slice(0, base.length - ext.length).trim().toUpperCase();
  if (!RE_CODIGO_FOTO.test(semExt)) {
    return { acao: 'invalido' };
  }
  return { acao: 'foto', codigo: semExt, basename: base };
}

async function lerFaixaArquivo(fh, pos, len) {
  const buf = Buffer.allocUnsafe(len);
  let lidos = 0;
  while (lidos < len) {
    const r = await fh.read(buf, lidos, len - lidos, pos + lidos);
    if (r.bytesRead <= 0) break;
    lidos += r.bytesRead;
  }
  return lidos === len ? buf : buf.subarray(0, lidos);
}

// Leitor ZIP streaming (ZIP padrão + ZIP64): lê EOCD e Central Directory sem carregar o ZIP inteiro na RAM,
// descomprime 1 imagem por vez com proteção contra Zip Slip e Zip Bomb.
export async function extrairFotosDoZipStream(arquivoZip, aoFoto, opcoes = {}) {
  const maxImagem = opcoes.maxImagemBytes ?? FOTOS_IMAGEM_MAX_BYTES;
  const maxCentralDir = opcoes.maxCentralDirBytes ?? 32 * 1024 * 1024;
  const fh = await fsp.open(arquivoZip, 'r');
  try {
    const st = await fh.stat();
    const tamArq = st.size;
    if (tamArq < 22) return { ok: false, erro: MSG_ZIP_INVALIDO };

    const tamCauda = Math.min(tamArq, 65557);
    const posCauda = tamArq - tamCauda;
    const cauda = await lerFaixaArquivo(fh, posCauda, tamCauda);

    let eocdPos = -1;
    for (let i = cauda.length - 22; i >= 0; i--) {
      if (cauda.readUInt32LE(i) === 0x06054b50) {
        const tamCom = cauda.readUInt16LE(i + 20);
        if (i + 22 + tamCom === cauda.length) { eocdPos = i; break; }
      }
    }
    if (eocdPos < 0) return { ok: false, erro: MSG_ZIP_INVALIDO };

    let totalEntradas = cauda.readUInt16LE(eocdPos + 10);
    let cdTam = cauda.readUInt32LE(eocdPos + 12);
    let cdOff = cauda.readUInt32LE(eocdPos + 16);

    // Suporte a ZIP64 (> 4 GB ou > 65.535 arquivos)
    if (totalEntradas === 0xffff || cdTam === 0xffffffff || cdOff === 0xffffffff) {
      const locRel = eocdPos - 20;
      if (locRel < 0 || cauda.readUInt32LE(locRel) !== 0x07064b50) {
        return { ok: false, erro: MSG_ZIP_INVALIDO };
      }
      const z64Off = Number(cauda.readBigUInt64LE(locRel + 8));
      if (!Number.isSafeInteger(z64Off) || z64Off < 0 || z64Off + 56 > tamArq) {
        return { ok: false, erro: MSG_ZIP_INVALIDO };
      }
      const z64 = await lerFaixaArquivo(fh, z64Off, 56);
      if (z64.length < 56 || z64.readUInt32LE(0) !== 0x06064b50) {
        return { ok: false, erro: MSG_ZIP_INVALIDO };
      }
      totalEntradas = Number(z64.readBigUInt64LE(32));
      cdTam = Number(z64.readBigUInt64LE(40));
      cdOff = Number(z64.readBigUInt64LE(48));
    }

    if (
      !Number.isSafeInteger(cdOff) || !Number.isSafeInteger(cdTam) ||
      cdOff < 0 || cdTam <= 0 || cdTam > maxCentralDir || cdOff + cdTam > tamArq
    ) {
      return { ok: false, erro: MSG_ZIP_INVALIDO };
    }

    const cd = await lerFaixaArquivo(fh, cdOff, cdTam);
    let ptr = 0;
    let processadas = 0;
    let ignoradas = 0;

    while (ptr + 46 <= cd.length && processadas < totalEntradas) {
      if (cd.readUInt32LE(ptr) !== 0x02014b50) {
        return { ok: false, erro: MSG_ZIP_INVALIDO };
      }
      const metodo = cd.readUInt16LE(ptr + 10);
      let tamComp = cd.readUInt32LE(ptr + 20);
      let tamReal = cd.readUInt32LE(ptr + 24);
      const tamNome = cd.readUInt16LE(ptr + 28);
      const tamExtra = cd.readUInt16LE(ptr + 30);
      const tamCom = cd.readUInt16LE(ptr + 32);
      let offLocal = cd.readUInt32LE(ptr + 42);

      const fimEntrada = ptr + 46 + tamNome + tamExtra + tamCom;
      if (fimEntrada > cd.length) return { ok: false, erro: MSG_ZIP_INVALIDO };

      const nome = cd.subarray(ptr + 46, ptr + 46 + tamNome).toString('utf8');

      // Campos ZIP64 por entrada
      if (tamReal === 0xffffffff || tamComp === 0xffffffff || offLocal === 0xffffffff) {
        let ep = ptr + 46 + tamNome;
        const epFim = ep + tamExtra;
        while (ep + 4 <= epFim) {
          const hid = cd.readUInt16LE(ep);
          const hsz = cd.readUInt16LE(ep + 2);
          if (ep + 4 + hsz > epFim) break;
          if (hid === 0x0001) {
            let zp = ep + 4;
            if (tamReal === 0xffffffff && zp + 8 <= ep + 4 + hsz) { tamReal = Number(cd.readBigUInt64LE(zp)); zp += 8; }
            if (tamComp === 0xffffffff && zp + 8 <= ep + 4 + hsz) { tamComp = Number(cd.readBigUInt64LE(zp)); zp += 8; }
            if (offLocal === 0xffffffff && zp + 8 <= ep + 4 + hsz) { offLocal = Number(cd.readBigUInt64LE(zp)); zp += 8; }
            break;
          }
          ep += 4 + hsz;
        }
      }

      ptr = fimEntrada;
      processadas++;

      const analise = analisarNomeFoto(nome);
      if (analise.acao === 'zip_slip') {
        return { ok: false, erro: MSG_ZIP_CAMINHO_INVALIDO };
      }
      if (analise.acao !== 'foto') {
        ignoradas++;
        continue;
      }
      if (metodo !== 0 && metodo !== 8) {
        ignoradas++;
        continue;
      }
      if (tamReal > maxImagem || tamComp > maxImagem * 2 || offLocal + 30 > tamArq) {
        ignoradas++;
        continue;
      }

      const lfh = await lerFaixaArquivo(fh, offLocal, 30);
      if (lfh.length < 30 || lfh.readUInt32LE(0) !== 0x04034b50) {
        return { ok: false, erro: MSG_ZIP_INVALIDO };
      }
      const lfhNome = lfh.readUInt16LE(26);
      const lfhExtra = lfh.readUInt16LE(28);
      const offDados = offLocal + 30 + lfhNome + lfhExtra;
      if (offDados + tamComp > tamArq) {
        return { ok: false, erro: MSG_ZIP_INVALIDO };
      }

      const compBuf = await lerFaixaArquivo(fh, offDados, tamComp);
      let imgBuf;
      try {
        imgBuf = metodo === 0
          ? compBuf
          : zlib.inflateRawSync(compBuf, { maxOutputLength: maxImagem + 1 });
      } catch {
        ignoradas++;
        continue;
      }
      if (imgBuf.length > maxImagem) {
        ignoradas++;
        continue;
      }
      const rFoto = await aoFoto({ nome, codigo: analise.codigo, buf: imgBuf });
      if (rFoto && rFoto.parar) return rFoto;
    }

    return { ok: true, ignoradas };
  } finally {
    await fh.close();
  }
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
  const pastaFotos = path.join(pastaUploads, 'img');
  const pastaFotosTmp = path.join(pastaUploads, '.fotos-tmp');
  const pastaFotosAnt = path.join(pastaUploads, '.fotos-anterior');
  const arqFotosSnap = path.join(pastaFotosAnt, 'snapshot.json');
  const arqMeta = path.join(pastaUploads, 'meta.json');
  const arqEstoque = path.join(pastaUploads, 'ESTOQUE_BAP.xlsx');
  const arqEstoqueAnt = path.join(pastaUploads, 'ESTOQUE_BAP.xlsx.anterior');
  const arqHistorico = path.join(pastaDados, 'historico-clientes.json');
  const arqHistoricoAnt = path.join(pastaUploads, 'historico-clientes.json.anterior');
  const arqProdutos = path.join(pastaUploads, 'produtos.json');
  const arqProdutosAnt = path.join(pastaUploads, 'produtos.json.anterior');

  let meta = { estoque: {}, historico: {}, produtos: {}, fotos: {} };
  try {
    const lido = JSON.parse(fs.readFileSync(arqMeta, 'utf8'));
    if (lido && typeof lido === 'object') {
      meta = {
        estoque: lido.estoque && typeof lido.estoque === 'object' ? lido.estoque : {},
        historico: lido.historico && typeof lido.historico === 'object' ? lido.historico : {},
        produtos: lido.produtos && typeof lido.produtos === 'object' ? lido.produtos : {},
        fotos: lido.fotos && typeof lido.fotos === 'object' ? lido.fotos : {},
      };
    }
  } catch { /* sem meta ainda */ }

  let fila = Promise.resolve();
  const emFila = (fn) => { const r = fila.then(fn, fn); fila = r.catch(() => {}); return r; };
  const sessoesFotos = new Map();
  const SESSAO_FOTOS_TTL_MS = 2 * 60 * 60 * 1000;
  const reservaDiscoBytes = limites.reservaDiscoBytes ?? DISCO_RESERVA_MIN_BYTES;

  async function garantirPasta() {
    await fsp.mkdir(pastaUploads, { recursive: true, mode: 0o700 });
  }

  async function garantirPastaFotos() {
    await garantirPasta();
    await fsp.mkdir(pastaFotos, { recursive: true, mode: 0o700 });
  }

  async function espacoLivreDisco() {
    if (typeof limites.espacoLivre === 'function') {
      return Number(await limites.espacoLivre());
    }
    try {
      await garantirPasta();
      const s = await fsp.statfs(pastaUploads);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }

  async function temEspacoDisco(bytesAdicionais = 0) {
    const livre = await espacoLivreDisco();
    return { ok: livre >= (bytesAdicionais + reservaDiscoBytes), livre };
  }

  async function faxinaSessoesFotos() {
    const limiteTs = agora() - SESSAO_FOTOS_TTL_MS;
    for (const [id, s] of sessoesFotos.entries()) {
      if (s.atualizadaEm < limiteTs) {
        sessoesFotos.delete(id);
        await fsp.rm(s.pasta, { recursive: true, force: true }).catch(() => {});
      }
    }
    try {
      const entradas = await fsp.readdir(pastaFotosTmp);
      for (const nome of entradas) {
        if (sessoesFotos.has(nome)) continue;
        const p = path.join(pastaFotosTmp, nome);
        const st = await fsp.stat(p).catch(() => null);
        if (st && st.mtimeMs < limiteTs) {
          await fsp.rm(p, { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch { /* pasta ainda não existe */ }
  }

  async function listarFotosUploads() {
    const mapa = new Map();
    try {
      const arqs = await fsp.readdir(pastaFotos);
      for (const nome of arqs) {
        const ext = path.extname(nome).toLowerCase();
        if (!EXTS_SERVIR.has(ext)) continue;
        const cod = nome.slice(0, nome.length - ext.length).toUpperCase();
        if (RE_CODIGO_FOTO.test(cod)) mapa.set(cod, nome);
      }
    } catch { /* sem uploads de fotos ainda */ }
    return mapa;
  }

  async function acharFotoEnviada(logico) {
    const m = RE_ARQ_FOTO_SERVIR.exec(logico || '');
    if (!m) return null;
    const nome = m[1];
    if (nome.includes('..')) return null;
    const ext = path.extname(nome).toLowerCase();
    if (!EXTS_SERVIR.has(ext)) return null;
    let pastaReal;
    try { pastaReal = await fsp.realpath(pastaFotos); } catch { return null; }
    const alvo = path.join(pastaReal, nome);
    if (!alvo.startsWith(pastaReal + path.sep)) return null;
    try {
      const real = await fsp.realpath(alvo);
      const st = await fsp.stat(real);
      if (real !== alvo || !st.isFile()) return null;
      return { arquivo: real, st, ext };
    } catch {
      return null;
    }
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
    const listaProd = Array.isArray(prod?.produtos) ? prod.produtos : [];
    const comFoto = contarComFoto(listaProd);
    const temAntEst = fs.existsSync(arqEstoqueAnt);
    const temAntHist = fs.existsSync(arqHistoricoAnt);
    const temAntProd = fs.existsSync(arqProdutosAnt);
    const temAntFotos = fs.existsSync(arqFotosSnap);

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
        disponivel: listaProd.length > 0,
        atualizado_em: meta.produtos.atualizado_em || prod?.gerado_em || null,
        total: listaProd.length,
        responsavel: meta.produtos.responsavel || null,
        anterior: temAntProd ? {
          salva_em: meta.produtos.anterior_salva_em || null,
          responsavel: meta.produtos.anterior_responsavel || 'Administrador',
        } : null,
      },
      fotos: {
        disponivel: comFoto > 0,
        atualizado_em: meta.fotos.atualizado_em || prod?.gerado_em || null,
        com_foto: comFoto,
        total_produtos: listaProd.length,
        responsavel: meta.fotos.responsavel || null,
        anterior: temAntFotos ? {
          salva_em: meta.fotos.anterior_salva_em || null,
          responsavel: meta.fotos.anterior_responsavel || 'Administrador',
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
      const fotosUploads = await listarFotosUploads();
      const res = processarProdutosUpload(buf, atual, { ...limites, fotosUploads, agora });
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

  async function iniciarUploadFotos({ responsavel = 'Administrador' } = {}) {
    await faxinaSessoesFotos();
    const disco = await temEspacoDisco(0);
    if (!disco.ok) {
      return { ok: false, status: 507, erro: MSG_DISCO_CHEIO };
    }
    const atual = await lerProdutosAtual();
    const listaProd = Array.isArray(atual?.produtos) ? atual.produtos : [];
    if (listaProd.length === 0) {
      return { ok: false, status: 400, erro: 'Base de Produtos vazia. Carregue os produtos antes das fotos.' };
    }
    const codigosAtivos = new Set();
    for (const p of listaProd) {
      if (p && typeof p.c === 'string' && p.c.trim()) codigosAtivos.add(p.c.trim().toUpperCase());
    }
    const sessaoId = crypto.randomBytes(12).toString('hex');
    const pasta = path.join(pastaFotosTmp, sessaoId);
    const pastaImg = path.join(pasta, 'img');
    await fsp.mkdir(pastaImg, { recursive: true, mode: 0o700 });
    const ts = agora();
    sessoesFotos.set(sessaoId, {
      id: sessaoId,
      pasta,
      pastaImg,
      arqZip: path.join(pasta, 'upload.zip'),
      temZip: false,
      bytesZip: 0,
      responsavel,
      criadaEm: ts,
      atualizadaEm: ts,
      codigosAtivos,
      staged: new Map(),
      naoEncontrados: new Set(),
      ignorados: 0,
    });
    return {
      ok: true,
      status: 200,
      sessaoId,
      total_produtos: codigosAtivos.size,
      espaco_livre_bytes: Number.isFinite(disco.livre) ? disco.livre : null,
    };
  }

  function obterSessaoFotos(sessaoId) {
    if (typeof sessaoId !== 'string' || !RE_SESSAO_FOTOS.test(sessaoId)) return null;
    return sessoesFotos.get(sessaoId) || null;
  }

  async function limparSessaoFotos(sessaoId) {
    const s = sessoesFotos.get(sessaoId);
    sessoesFotos.delete(sessaoId);
    if (s) {
      await fsp.rm(s.pasta, { recursive: true, force: true }).catch(() => {});
    } else if (typeof sessaoId === 'string' && RE_SESSAO_FOTOS.test(sessaoId)) {
      await fsp.rm(path.join(pastaFotosTmp, sessaoId), { recursive: true, force: true }).catch(() => {});
    }
  }

  async function registrarImagemNaSessao(sessao, { nome, buf }) {
    const analise = analisarNomeFoto(nome);
    if (analise.acao === 'zip_slip') {
      return { ok: false, status: 400, erro: MSG_ZIP_CAMINHO_INVALIDO };
    }
    if (analise.acao !== 'foto') {
      sessao.ignorados++;
      return { ok: true, acao: 'ignorado' };
    }
    if (!Buffer.isBuffer(buf) || buf.length < 12 || buf.length > FOTOS_IMAGEM_MAX_BYTES) {
      sessao.ignorados++;
      return { ok: true, acao: 'ignorado' };
    }
    const tipo = detectarTipoImagem(buf);
    if (!tipo) {
      sessao.ignorados++;
      return { ok: true, acao: 'ignorado' };
    }
    if (!sessao.codigosAtivos.has(analise.codigo)) {
      sessao.naoEncontrados.add(analise.codigo);
      return { ok: true, acao: 'nao_encontrado' };
    }
    const disco = await temEspacoDisco(buf.length);
    if (!disco.ok) {
      return { ok: false, status: 507, erro: MSG_DISCO_CHEIO };
    }
    const arqNome = `${analise.codigo}${tipo.ext}`;
    const destino = path.join(sessao.pastaImg, arqNome);
    // Se já havia uma foto do mesmo código no mesmo envio com outra extensão, remove a antiga no staging
    const prev = sessao.staged.get(analise.codigo);
    if (prev && prev.arquivo !== arqNome) {
      await fsp.rm(path.join(sessao.pastaImg, prev.arquivo), { force: true }).catch(() => {});
    }
    await gravarBinarioAtomico(destino, buf);
    sessao.staged.set(analise.codigo, { codigo: analise.codigo, arquivo: arqNome, tamanho: buf.length });
    return { ok: true, acao: 'staged' };
  }

  const nomeArquivoSeguro = (n) => typeof n === 'string' && n.length > 0 && !n.includes('..') && !n.includes('/') && !n.includes('\\') && !n.includes('\0');

  async function enviarLoteFotos(sessaoId, itens) {
    const sessao = obterSessaoFotos(sessaoId);
    if (!sessao) return { ok: false, status: 404, erro: MSG_SESSAO_FOTOS };
    if (sessao.finalizando) return { ok: false, status: 409, erro: 'Envio de fotos já está em finalização.' };
    if (!Array.isArray(itens) || itens.length === 0 || itens.length > FOTOS_LOTE_MAX_ITENS) {
      return { ok: false, status: 400, erro: 'Lote de fotos inválido.' };
    }
    sessao.atualizadaEm = agora();
    let aceitas = 0;
    for (const it of itens) {
      if (!it || typeof it.nome !== 'string' || typeof it.dados_base64 !== 'string') {
        sessao.ignorados++;
        continue;
      }
      const buf = Buffer.from(it.dados_base64, 'base64');
      const r = await registrarImagemNaSessao(sessao, { nome: it.nome, buf });
      if (!r.ok) {
        await limparSessaoFotos(sessaoId);
        return r;
      }
      if (r.acao === 'staged') aceitas++;
    }
    return {
      ok: true,
      status: 200,
      aceitas,
      staged: sessao.staged.size,
      nao_encontrados: sessao.naoEncontrados.size,
      ignorados: sessao.ignorados,
    };
  }

  async function enviarParteZipFotos(sessaoId, chunkBuf) {
    const sessao = obterSessaoFotos(sessaoId);
    if (!sessao) return { ok: false, status: 404, erro: MSG_SESSAO_FOTOS };
    if (sessao.finalizando) return { ok: false, status: 409, erro: 'Envio de fotos já está em finalização.' };
    if (!Buffer.isBuffer(chunkBuf) || chunkBuf.length === 0) {
      return { ok: false, status: 400, erro: 'Parte do arquivo .zip vazia.' };
    }
    const disco = await temEspacoDisco(chunkBuf.length);
    if (!disco.ok) {
      await limparSessaoFotos(sessaoId);
      return { ok: false, status: 507, erro: MSG_DISCO_CHEIO };
    }
    sessao.atualizadaEm = agora();
    await fsp.appendFile(sessao.arqZip, chunkBuf, { mode: 0o600 });
    sessao.temZip = true;
    sessao.bytesZip += chunkBuf.length;
    return { ok: true, status: 200, bytes_recebidos: sessao.bytesZip };
  }

  async function cancelarUploadFotos(sessaoId) {
    const sessao = obterSessaoFotos(sessaoId);
    if (sessao && sessao.finalizando) {
      return { ok: false, status: 409, erro: 'Envio de fotos já está em finalização.' };
    }
    await limparSessaoFotos(sessaoId);
    return { ok: true, status: 200, cancelado: true };
  }

  async function finalizarUploadFotos(sessaoId, { responsavel = 'Administrador' } = {}) {
    const sessaoIni = obterSessaoFotos(sessaoId);
    if (!sessaoIni) return { ok: false, status: 404, erro: MSG_SESSAO_FOTOS };
    if (sessaoIni.finalizando) return { ok: false, status: 409, erro: 'Envio de fotos já está em finalização.' };
    sessaoIni.finalizando = true;

    return emFila(async () => {
      const sessao = obterSessaoFotos(sessaoId);
      if (!sessao) return { ok: false, status: 404, erro: MSG_SESSAO_FOTOS };
      let pastaSnapNovo = null;
      let snapPromovido = false;
      try {
        // Caso a sessão tenha usado upload fatiado do .zip bruto, descompacta entrada por entrada com streaming
        if (sessao.temZip) {
          let falhaStream = null;
          const rZip = await extrairFotosDoZipStream(sessao.arqZip, async ({ nome, buf }) => {
            const r = await registrarImagemNaSessao(sessao, { nome, buf });
            if (!r.ok) {
              falhaStream = r;
              return { parar: true, ...r };
            }
            return null;
          });
          await fsp.rm(sessao.arqZip, { force: true }).catch(() => {});
          if (falhaStream) return falhaStream;
          if (!rZip.ok) return { ok: false, status: 400, erro: rZip.erro };
          sessao.ignorados += rZip.ignoradas || 0;
        }

        const atual = await lerProdutosAtual();
        if (!atual || !Array.isArray(atual.produtos) || atual.produtos.length === 0) {
          return { ok: false, status: 400, erro: 'Base de Produtos vazia.' };
        }
        const naoEncontrados = [...sessao.naoEncontrados].sort();
        const totalProdutos = atual.produtos.length;

        if (sessao.staged.size === 0) {
          const comFoto = contarComFoto(atual.produtos);
          return {
            ok: true,
            status: 200,
            novas: 0,
            substituidas: 0,
            nao_encontrados: naoEncontrados,
            ignorados: sessao.ignorados,
            total_com_foto: comFoto,
            total_produtos: totalProdutos,
          };
        }

        await garantirPastaFotos();
        pastaSnapNovo = path.join(pastaUploads, `.fotos-anterior-novo-${process.pid}-${Date.now()}`);
        const pastaSnapImg = path.join(pastaSnapNovo, 'img');
        await fsp.mkdir(pastaSnapImg, { recursive: true, mode: 0o700 });

        let novas = 0;
        let substituidas = 0;
        const itensSnapshot = [];
        const novosProdutos = atual.produtos.map((p) => {
          const cod = typeof p?.c === 'string' ? p.c.trim().toUpperCase() : '';
          const staged = sessao.staged.get(cod);
          if (!staged) return p;
          const antI = typeof p.i === 'string' && p.i.trim() ? p.i.trim() : null;
          if (antI) substituidas++;
          else novas++;
          itensSnapshot.push({ codigo: cod, anterior_i: antI, novo_i: staged.arquivo, tinha_upload_anterior: false });
          return { ...p, i: staged.arquivo };
        });

        const novoDados = {
          ...atual,
          gerado_em: formatarDataManaus(agora()),
          total: novosProdutos.length,
          produtos: novosProdutos,
        };
        const verif = validarJsonProdutosSeguro(novoDados);
        if (!verif.ok) return { ok: false, status: 400, erro: verif.erro };

        // Calcula espaço necessário para backup das fotos sobrescritas antes de gravar
        let bytesBackup = 0;
        const backupsPendentes = [];
        for (const it of itensSnapshot) {
          if (nomeArquivoSeguro(it.anterior_i)) {
            const origAnt = path.join(pastaFotos, it.anterior_i);
            const stAnt = await fsp.stat(origAnt).catch(() => null);
            if (stAnt && stAnt.isFile()) {
              bytesBackup += stAnt.size;
              backupsPendentes.push({ it, origAnt });
            }
          }
        }
        if (bytesBackup > 0) {
          const disco = await temEspacoDisco(bytesBackup);
          if (!disco.ok) return { ok: false, status: 507, erro: MSG_DISCO_CHEIO };
        }
        for (const { it, origAnt } of backupsPendentes) {
          await copiarBackupAtomico(origAnt, path.join(pastaSnapImg, it.anterior_i));
          it.tinha_upload_anterior = true;
        }
        await gravarAtomico(
          path.join(pastaSnapNovo, 'snapshot.json'),
          JSON.stringify({ versao: 1, itens: itensSnapshot }, null, 2) + '\n',
        );

        // Move fotos validadas do staging para PASTA_DADOS/uploads/img/
        for (const it of itensSnapshot) {
          const origem = path.join(sessao.pastaImg, it.novo_i);
          const destino = path.join(pastaFotos, it.novo_i);
          if (nomeArquivoSeguro(it.anterior_i) && it.anterior_i !== it.novo_i) {
            await fsp.rm(path.join(pastaFotos, it.anterior_i), { force: true }).catch(() => {});
          }
          await fsp.rename(origem, destino);
        }

        // Substitui snapshot anterior atomicamente
        await fsp.rm(pastaFotosAnt, { recursive: true, force: true }).catch(() => {});
        await fsp.rename(pastaSnapNovo, pastaFotosAnt);
        snapPromovido = true;

        // Grava produtos.json atualizado com os novos campos `i`
        await gravarAtomico(arqProdutos, JSON.stringify(verif.dados));
        const antesEm = meta.fotos.atualizado_em || atual.gerado_em || new Date(agora()).toISOString();
        const antesResp = meta.fotos.responsavel || responsavel;
        meta.fotos.anterior_salva_em = antesEm;
        meta.fotos.anterior_responsavel = antesResp;
        meta.fotos.atualizado_em = new Date(agora()).toISOString();
        meta.fotos.responsavel = responsavel;
        await salvarMeta();
        onProdutosMudou();

        const totalComFoto = contarComFoto(novosProdutos);
        log(`upload fotos ok ${novas} novas ${substituidas} substituidas`);
        return {
          ok: true,
          status: 200,
          novas,
          substituidas,
          nao_encontrados: naoEncontrados,
          ignorados: sessao.ignorados,
          total_com_foto: totalComFoto,
          total_produtos: totalProdutos,
        };
      } finally {
        if (pastaSnapNovo && !snapPromovido) {
          await fsp.rm(pastaSnapNovo, { recursive: true, force: true }).catch(() => {});
        }
        await limparSessaoFotos(sessaoId);
      }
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
      if (base === 'fotos') {
        if (!fs.existsSync(arqFotosSnap)) return { ok: false, status: 404, erro: 'Nenhuma versão anterior de Fotos dos produtos.' };
        let snap;
        try { snap = JSON.parse(await fsp.readFile(arqFotosSnap, 'utf8')); } catch { return { ok: false, status: 400, erro: 'Versão anterior de Fotos inválida.' }; }
        if (!snap || !Array.isArray(snap.itens)) return { ok: false, status: 400, erro: 'Versão anterior de Fotos inválida.' };
        const atual = await lerProdutosAtual();
        if (!atual || !Array.isArray(atual.produtos)) return { ok: false, status: 400, erro: 'Base de Produtos indisponível.' };

        const mapaSnap = new Map();
        for (const it of snap.itens) {
          if (it && typeof it.codigo === 'string') mapaSnap.set(it.codigo.toUpperCase(), it);
        }
        const produtosRestaurados = atual.produtos.map((p) => {
          const cod = typeof p?.c === 'string' ? p.c.trim().toUpperCase() : '';
          const it = mapaSnap.get(cod);
          if (!it) return p;
          const copia = { ...p };
          if (typeof it.anterior_i === 'string' && it.anterior_i.trim()) copia.i = it.anterior_i.trim();
          else delete copia.i;
          return copia;
        });

        const novoDados = {
          ...atual,
          gerado_em: formatarDataManaus(agora()),
          total: produtosRestaurados.length,
          produtos: produtosRestaurados,
        };
        const verif = validarJsonProdutosSeguro(novoDados);
        if (!verif.ok) return { ok: false, status: 400, erro: verif.erro };

        await garantirPastaFotos();
        for (const it of snap.itens) {
          if (it.novo_i && typeof it.novo_i === 'string' && !it.novo_i.includes('..') && !it.novo_i.includes('/')) {
            await fsp.rm(path.join(pastaFotos, it.novo_i), { force: true }).catch(() => {});
          }
          if (it.tinha_upload_anterior && it.anterior_i && !it.anterior_i.includes('..') && !it.anterior_i.includes('/')) {
            const origSnap = path.join(pastaFotosAnt, 'img', it.anterior_i);
            if (fs.existsSync(origSnap)) {
              await copiarBackupAtomico(origSnap, path.join(pastaFotos, it.anterior_i));
            }
          }
        }
        await gravarAtomico(arqProdutos, JSON.stringify(verif.dados));
        await fsp.rm(pastaFotosAnt, { recursive: true, force: true });
        meta.fotos.atualizado_em = new Date(agora()).toISOString();
        meta.fotos.responsavel = responsavel;
        meta.fotos.anterior_salva_em = null;
        meta.fotos.anterior_responsavel = null;
        await salvarMeta();
        onProdutosMudou();
        const totalComFoto = contarComFoto(produtosRestaurados);
        log('restaurar fotos ok');
        return { ok: true, status: 200, base, total_com_foto: totalComFoto, total_produtos: produtosRestaurados.length };
      }
      return { ok: false, status: 404, erro: 'Base não encontrada.' };
    });
  }

  return {
    arqEstoque,
    arquivoProdutosAtivo,
    acharFotoEnviada,
    status,
    enviarEstoque,
    enviarHistorico,
    enviarProdutos,
    iniciarUploadFotos,
    enviarLoteFotos,
    enviarParteZipFotos,
    finalizarUploadFotos,
    cancelarUploadFotos,
    restaurar,
  };
}
