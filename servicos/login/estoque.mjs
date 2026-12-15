// Aba Estoque (T-0034). Node 20+, sem dependências: o xlsx é lido só com zlib.
// A fonte é o ESTOQUE_BAP.xlsx da BAP Central (repositório público, leitura sem chave), baixado na partida e
// de novo todo dia (T-0036, recarga.mjs) e guardado SÓ na memória. Nada daqui vai para o disco, para o site/ nem para o log.
// O corte das colunas é feito aqui, no servidor, por lista branca: o vendedor nunca recebe custo, preço nem markup.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import zlib from 'node:zlib';

export const FONTE_ESTOQUE = 'https://raw.githubusercontent.com/aloirr/bapcentral/main/RELATORIOS/ESTOQUE_BAP.xlsx';
const DOWNLOAD_MAX = 50 * 1024 * 1024;      // o xlsx real tem ~2,3 MB
// Descompactado, somando todas as partes (~25 MB hoje). O serviço roda com 512 MB: passou, só a aba dá 503.
export const DESCOMPACTADO_MAX = 64 * 1024 * 1024;
export const LINHAS_MAX = 200000;           // ~18 mil hoje
const DOWNLOAD_MS = 60000;
export const LIMITE_PADRAO = 50;
export const LIMITE_MAX = 200;
const BUSCA_MAX = 200;                      // caracteres da busca
const TERMOS_MAX = 20;
const FILTRO_MAX = 200;                     // caracteres de cada filtro de classificação (T-0035)

// Rótulos e tipos (iguais aos da simulação aprovada, f92b7b6). tipo: texto | numero | dinheiro | markup.
const COLUNAS = {
  CIDADE: ['Filial', 'texto'],
  FILIAL_BAP: ['Nº filial', 'texto'],
  COD_PRODUTO: ['Código', 'texto'],
  DESCRICAO_PRODUTO: ['Descrição', 'texto'],
  FORNECEDOR: ['Fornecedor', 'texto'],
  ESTOQUE: ['Estoque', 'numero'],
  PPEDIDO: ['Custo do produto', 'dinheiro'],
  CUSTO_TOTAL: ['Custo total', 'dinheiro'],
  PRECO_CAPITAL: ['Preço capital', 'dinheiro'],
  PRECO_INTERIOR: ['Preço interior', 'dinheiro'],
  MARKUP_CAPITAL: ['Markup capital', 'markup'],
  MARKUP_INTERIOR: ['Markup interior', 'markup'],
  TABELA_CAPITAL: ['Tabela capital', 'texto'],
  TABELA_INTERIOR: ['Tabela interior', 'texto'],
  SUCATA: ['Sucata', 'dinheiro'],
  ORIGEM_CUSTO: ['Origem do custo', 'texto'],
  ID_PRODUTO: ['ID do produto', 'texto'],
  COD_FORNECEDOR: ['Cód. fornecedor', 'texto'],
  FILIAL_CD: ['Filial CD', 'texto'],
  CATEGORIA: ['Categoria', 'texto'],
  SISTEMA: ['Sistema', 'texto'],
  FAMILIA: ['Família', 'texto'],
  LINHA: ['Linha', 'texto'],
};
// Lista branca do vendedor (decisão 2a), nesta ordem. Nenhuma outra coluna sai para quem não é admin.
export const COLUNAS_VENDEDOR = ['CIDADE', 'FILIAL_BAP', 'COD_PRODUTO', 'DESCRICAO_PRODUTO', 'FORNECEDOR', 'ESTOQUE'];
// Admin: Filial, Nº filial, Código, Descrição, Estoque, os custos, preços e markups e depois as demais (sem DATA e HORA).
export const COLUNAS_ADMIN = [
  'CIDADE', 'FILIAL_BAP', 'COD_PRODUTO', 'DESCRICAO_PRODUTO', 'ESTOQUE',
  'PPEDIDO', 'CUSTO_TOTAL', 'PRECO_CAPITAL', 'PRECO_INTERIOR', 'MARKUP_CAPITAL', 'MARKUP_INTERIOR',
  'FORNECEDOR', 'TABELA_CAPITAL', 'TABELA_INTERIOR', 'SUCATA', 'ORIGEM_CUSTO',
  'ID_PRODUTO', 'COD_FORNECEDOR', 'FILIAL_CD', 'CATEGORIA', 'SISTEMA', 'FAMILIA', 'LINHA',
];
// Sem estas a aba não tem sentido: a carga falha (503). As outras, se sumirem da planilha, vão como null.
const OBRIGATORIAS = ['DATA', 'HORA', 'CIDADE', 'FILIAL_BAP', 'COD_PRODUTO', 'DESCRICAO_PRODUTO', 'ESTOQUE'];
// Colunas dos filtros em cascata (T-0035), nesta ordem. Só filtram: a lista branca do vendedor não muda.
const CLASSIFICACAO = ['CATEGORIA', 'SISTEMA', 'FAMILIA'];
const NUMERICAS = new Set(Object.keys(COLUNAS).filter((c) => COLUNAS[c][1] !== 'texto'));

// Nome de exibição das cidades (mapa da simulação; "Mato Grosso": R-20261124-213943-alexandre).
const CIDADES = {
  'BELÉM': 'Belém', 'BOA VISTA': 'Boa Vista', 'MACAPÁ': 'Macapá', 'MANAUS': 'Manaus',
  'MATOGROSSO': 'Mato Grosso', 'SANTARÉM': 'Santarém', 'SÃO LUIS': 'São Luís',
};
export const nomeCidade = (c) => (c == null ? null : CIDADES[c] || String(c));

export const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------- zip (só o necessário: diretório central, "stored" e "deflate") ----------
// orcamento: bytes que ainda podem sair da descompressão, somando TODAS as partes do xlsx (trava contra zip-bomba).
function lerZip(buf, orcamento) {
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error('zip');
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const entradas = new Map();
  for (let k = 0; k < total; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip');
    const metodo = buf.readUInt16LE(p + 10);
    const tamComp = buf.readUInt32LE(p + 20);
    const tamNome = buf.readUInt16LE(p + 28);
    const tamExtra = buf.readUInt16LE(p + 30);
    const tamComent = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + tamNome);
    entradas.set(nome, { metodo, tamComp, local });
    p += 46 + tamNome + tamExtra + tamComent;
  }
  return (nome) => {
    const e = entradas.get(nome);
    if (!e) return null;
    const l = e.local;
    if (l + 30 > buf.length || buf.readUInt32LE(l) !== 0x04034b50) throw new Error('zip');
    const ini = l + 30 + buf.readUInt16LE(l + 26) + buf.readUInt16LE(l + 28);
    const dados = buf.subarray(ini, ini + e.tamComp);
    let cru;
    if (e.metodo === 0) cru = dados;
    else if (e.metodo === 8) cru = zlib.inflateRawSync(dados, { maxOutputLength: Math.max(1, orcamento.resta) }); // passou: RangeError
    else throw new Error('zip');
    orcamento.resta -= cru.length;
    if (orcamento.resta < 0) throw new Error('grande');
    return cru.toString('utf8');
  };
}

// ---------- xml (o mínimo do SpreadsheetML), varredura LINEAR com indexOf ----------
// Percorre os elementos <tag ...>...</tag> ou <tag .../> de um trecho, sem regex com retrocesso.
// Sem o fechamento: erro (não volta a procurar do começo). Não serve para tag aninhada nela mesma (o xlsx não tem).
const FIM_NOME = new Set([' ', '>', '/', '\t', '\n', '\r']);
function* elementos(xml, tag) {
  const abre = '<' + tag;
  const fecha = '</' + tag + '>';
  let pos = 0;
  for (;;) {
    const p = xml.indexOf(abre, pos);
    if (p < 0) return;
    if (!FIM_NOME.has(xml[p + abre.length])) { pos = p + abre.length; continue; } // <cols>, <rowX>...
    const gt = xml.indexOf('>', p);
    if (gt < 0) throw new Error('xml');
    if (xml[gt - 1] === '/') { yield [xml.slice(p + abre.length, gt - 1), '']; pos = gt + 1; continue; }
    const f = xml.indexOf(fecha, gt);
    if (f < 0) throw new Error('xml');
    yield [xml.slice(p + abre.length, gt), xml.slice(gt + 1, f)];
    pos = f + fecha.length;
  }
}
const primeiro = (xml, tag) => { for (const e of elementos(xml, tag)) return e; return null; };
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) => {
  if (e[0] !== '#') return ENT[e];
  const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
// Junta os <t> de um <si> ou <is> (texto com formatação vem em vários <r><t>).
const textoDe = (xml) => {
  let s = '';
  for (const [, t] of elementos(xml, 't')) s += t;
  return desescapar(s);
};
const atributo = (attrs, nome) => {
  const m = new RegExp(`(?:^|\\s)${nome}="([^"]*)"`).exec(attrs);
  return m ? m[1] : null;
};
const COLUNAS_MAX = 16384; // o limite do Excel (XFD)
function indiceColuna(ref) {
  const m = /^([A-Z]{1,3})\d/.exec(ref || '');
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// Lê uma aba do xlsx (1ª aba por padrão, ou a aba cujo nome case com nomeAba): devolve as linhas como arrays.
// Planilha grande demais (descompressão total, linhas ou colunas): erro, nunca derruba o serviço.
export function lerXlsx(buf, { descompactadoMax = DESCOMPACTADO_MAX, linhasMax = LINHAS_MAX, nomeAba = null } = {}) {
  const ler = lerZip(buf, { resta: descompactadoMax });
  let alvo = 'xl/worksheets/sheet1.xml';
  const wb = ler('xl/workbook.xml');
  const rels = ler('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    let sheet = null;
    if (nomeAba) {
      const alvoNorm = normalizar(nomeAba).trim();
      for (const s of elementos(wb, 'sheet')) {
        const nm = atributo(s[0], 'name');
        if (nm && normalizar(nm).trim() === alvoNorm) { sheet = s; break; }
      }
      if (!sheet) throw new Error('aba');
    } else {
      sheet = primeiro(wb, 'sheet');
    }
    const rid = sheet ? atributo(sheet[0], 'r:id') : null;
    for (const [attrs] of elementos(rels, 'Relationship')) {
      if (rid && atributo(attrs, 'Id') === rid) {
        const t = atributo(attrs, 'Target');
        if (t) alvo = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
      }
    }
  }
  const compartilhadas = [];
  const ss = ler('xl/sharedStrings.xml');
  if (ss) for (const [, si] of elementos(ss, 'si')) compartilhadas.push(textoDe(si));
  const xml = ler(alvo);
  if (!xml) throw new Error('aba');
  const linhas = [];
  for (const [, dentroLinha] of elementos(xml, 'row')) {
    if (linhas.length >= linhasMax) throw new Error('linhas');
    const linha = [];
    let pos = 0;
    for (const [attrs, dentro] of elementos(dentroLinha, 'c')) {
      const i = indiceColuna(atributo(attrs, 'r'));
      const col = i >= 0 ? i : pos;
      if (col >= COLUNAS_MAX) throw new Error('colunas');
      pos = col + 1;
      const t = atributo(attrs, 't') || 'n';
      const ve = primeiro(dentro, 'v');
      const v = ve ? ve[1] : null;
      let valor = null;
      if (t === 'inlineStr') valor = textoDe(dentro);
      else if (t === 's') valor = v !== null ? compartilhadas[Number(v)] ?? null : null;
      else if (t === 'str') valor = v !== null ? desescapar(v) : null;
      else if (t === 'b') valor = v !== null ? v === '1' : null;
      else if (t === 'e') valor = null;
      else if (v !== null && v !== '') { const n = Number(v); valor = Number.isFinite(n) ? n : null; }
      if (typeof valor === 'string' && valor === '') valor = null;
      linha[col] = valor;
    }
    for (let k = 0; k < linha.length; k++) if (linha[k] === undefined) linha[k] = null;
    linhas.push(linha);
  }
  return linhas;
}

// Data e hora da posição: texto ("01/01/2000", "08:00") ou número de série do Excel.
const dois = (n) => String(n).padStart(2, '0');
export function textoData(v) {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${dois(d.getUTCDate())}/${dois(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  }
  return v == null ? null : String(v).trim();
}
function textoHora(v) {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const min = Math.round((v - Math.floor(v)) * 1440) % 1440;
    return `${dois(Math.floor(min / 60))}:${dois(min % 60)}`;
  }
  return v == null ? null : String(v).trim();
}
const textoCelula = (v) => (v == null ? null : typeof v === 'string' ? v.trim() || null : String(v));
const numeroCelula = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

const ANO_MIN = 1950;
const ANO_FIM_ATUAL = 2026;
const ANO_MAX = ANO_FIM_ATUAL + 1;
const CONECTIVOS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'A', 'O', 'AS', 'OS', 'EM', 'NO', 'NA', 'NOS', 'NAS', 'PARA', 'PRA', 'P/']);
const SIGLAS = new Set(['VW', 'GM', 'BMW', 'BYD', 'JAC', 'GWM', 'MG', 'DS', 'RAM', 'CAOA', 'JCB', 'DAF', 'MAN', 'AGCO', 'DOT']);
const LIGA = new Set(['E', 'DE', 'DA', 'DO', 'DAS', 'DOS', 'COM', 'SEM', 'PARA']);
const APELIDOS = {
  CHEVROLET: 'GM CHEVY',
  GM: 'CHEVROLET CHEVY',
  CHEVY: 'CHEVROLET GM',
  VOLKSWAGEN: 'VW VOLKS',
  VW: 'VOLKSWAGEN VOLKS',
  VOLKS: 'VOLKSWAGEN VW',
  'MERCEDES-BENZ': 'MB MERCEDES BENZ',
  'MERCEDES BENZ': 'MB MERCEDES-BENZ',
  MB: 'MERCEDES-BENZ MERCEDES BENZ',
  MERCEDES: 'MB MERCEDES-BENZ BENZ',
};
const MONTADORAS_CANON = {
  GM: 'CHEVROLET', 'GENERAL MOTORS': 'CHEVROLET', 'CHEVROLET/GM': 'CHEVROLET', 'GM/CHEVROLET': 'CHEVROLET',
  'CHEVROLET / GM': 'CHEVROLET', 'GM / CHEVROLET': 'CHEVROLET', CHEVY: 'CHEVROLET',
  VW: 'VOLKSWAGEN', VOLKS: 'VOLKSWAGEN',
  MB: 'MERCEDES-BENZ', MERCEDES: 'MERCEDES-BENZ', 'MERCEDES BENZ': 'MERCEDES-BENZ', 'M.BENZ': 'MERCEDES-BENZ',
  'M. BENZ': 'MERCEDES-BENZ', MBENZ: 'MERCEDES-BENZ',
  CITROEN: 'CITROEN', 'HYUNDAI / KIA': 'HYUNDAI/KIA', 'HYUNDAI/KIA MOTORS': 'HYUNDAI/KIA', 'KIA/HYUNDAI': 'HYUNDAI/KIA',
};
const RX_MONTADORA = Object.entries(APELIDOS).map(([m, ap]) => [
  new RegExp('(^|[^A-Z0-9])' + m.replace(/[-\s]/g, '[\\s-]?') + '(?![A-Z0-9])'),
  ap,
]);
const GRUPOS_COLS = ['LINHA', 'CATEGORIA', 'SISTEMA', 'FAMILIA'];
const GRUPOS_CHAVES = ['linha', 'categoria', 'sistema', 'familia'];

const normUpper = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const normCod = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const anoOk = (n) => n >= ANO_MIN && n <= ANO_MAX;

function bonitoTxt(txt) {
  return String(txt || '').toUpperCase().replace(/\s+/g, ' ').trim().replace(/[A-ZÀ-Ý0-9.]+/g, (w, i, todo) => {
    if (SIGLAS.has(w) || /\d/.test(w)) return w;
    if (i > 0 && LIGA.has(w) && todo[i - 1] === ' ') return w.toLowerCase();
    if (w.length <= 2 && (todo[i - 1] === '-' || todo[i + w.length] === '-')) return w;
    return w.charAt(0) + w.slice(1).toLowerCase();
  });
}

function montadoraCanon(s) {
  const n = normUpper(s);
  if (!n) return '';
  if (MONTADORAS_CANON[n]) return MONTADORAS_CANON[n];
  const parte = n.split(/\s*\/\s*|\s+-\s+/)[0];
  return MONTADORAS_CANON[parte] || n;
}

function expandirApelidos(txt) {
  if (!txt) return '';
  const extras = [];
  for (const [rx, ap] of RX_MONTADORA) {
    if (rx.test(txt)) extras.push(ap);
  }
  return extras.length ? `${txt} | ${extras.join(' ')}` : txt;
}

function comJuntos(s) {
  if (!s) return '';
  const ts = [];
  for (const m of s.matchAll(/[A-Z0-9]+/g)) ts.push({ w: m[0], i: m.index, f: m.index + m[0].length });
  const out = new Set();
  for (let k = 0; k + 1 < ts.length; k++) {
    const a = ts[k], b = ts[k + 1], sep = s.slice(a.f, b.i);
    if (sep !== '-' && sep !== ' ') continue;
    const na = /^\d+$/.test(a.w), nb = /^\d+$/.test(b.w);
    if (na && nb) continue;
    if ((na && a.i > 1 && /\d[.,/]/.test(s.slice(a.i - 2, a.i))) || (nb && b.f + 1 < s.length && /[.,/]\d/.test(s.slice(b.f, b.f + 2)))) continue;
    if (sep === ' ' && (CONECTIVOS.has(a.w) || CONECTIVOS.has(b.w))) continue;
    if (sep === ' ' && (a.w.length === 1 || b.w.length === 1)) continue;
    out.add(a.w + b.w);
  }
  return out.size ? `${s} | ${[...out].join(' ')}` : s;
}

function palavraRx(t, inicio = false) {
  const classe = (c) => (/[A-Z]/.test(c) ? 'A-Z' : /[0-9]/.test(c) ? '0-9' : '');
  const a = classe(t[0]), b = classe(t[t.length - 1]);
  const corpo = t.split('-').filter(Boolean).map(reEsc).join('[\\s-]?') || reEsc(t);
  return new RegExp((a ? `(^|[^${a}])` : '') + corpo + (b && !inicio ? `(?![${b}])` : ''));
}

function extrairMotorDeVersao(ver) {
  const s = String(ver || '').trim();
  if (!s) return '';
  const mLit = s.match(/(?<![\dA-Za-z.-])(\d{1,2})[.,](\d)\s*L?\b/i);
  if (mLit) return `${mLit[1]}.${mLit[2]}`;
  if (/^\d{2,4}$/.test(s)) return s;
  return '';
}

function extrairVersaoLivre(ver) {
  const s = normUpper(ver);
  if (!s) return '';
  const limpa = s
    .replace(/\b\d{1,2}[.,]\d\s*L?\b/g, ' ')
    .replace(/\b\d{1,2}V\b/g, ' ')
    .replace(/\b(SOHC|DOHC|OHC|OHV|SOHV|L[3456]|V[68]|FLEX|TOTALFLEX|GASOLINA|ALCOOL|DIESEL|GNV)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return limpa.length >= 2 ? limpa : '';
}

const TERMOS_COMERCIAIS_REF = new Set([
  'ORIGINAL', 'GENUINO', 'GENUINA', 'FLUIDO', 'FREIO', 'FREIOS', 'FLUIDTECH', 'DELLA', 'ROSA', 'MOTORS', 'MOTOR',
  'AUTOMOTIVE', 'AUTO', 'PECA', 'PECAS', 'LINHA', 'SUNRISE', 'COFAP', 'NAKATA', 'MONROE', 'BOSCH', 'NGK', 'SKF',
  'VARGA', 'MOTORCRAFT', 'INA', 'DENSO', 'CHAMPION', 'RADNAQ', 'TIRRENO', 'TRW', 'TECFIL', 'MANN', 'FRAM', 'MAHLE',
  'WEGA', 'VOX', 'COBREQ', 'FRASLE', 'SYL', 'SAMPEL', 'AUTOIMPACT', 'AMPRI', 'KYB', 'MOBIL', 'CASTROL', 'PETRONAS',
  'IPIRANGA', 'LUBRAX', 'SHELL', 'VALVOLINE', 'HAVOLINE', 'MOTUL', 'HELIAR', 'MOURA', 'ZETTA', 'ACDELCO',
  'ZF', 'PEER', 'FTE', 'FRM', 'MIL', 'WABCO', 'DAF',
  'VW', 'GM', 'FIAT', 'FORD', 'HONDA', 'YAMAHA', 'TOYOTA', 'HYUNDAI', 'KIA', 'RENAULT', 'NISSAN', 'PEUGEOT',
  'CITROEN', 'CHEVROLET', 'VOLKSWAGEN', 'MERCEDES', 'BENZ', 'BMW', 'AUDI', 'MITSUBISHI', 'SUZUKI', 'JEEP',
]);
const RX_NORMA_GENERICA = /^(?:DOT\s*[345](?:\.\d)?|\d{1,2}W\s*-?\s*\d{2})$/i;

export function coletarMarcasCatalogo(catalogo) {
  const proibidas = new Set(TERMOS_COMERCIAIS_REF);
  for (const p of catalogo) {
    for (const r of Array.isArray(p?.r) ? p.r : []) {
      const m = normUpper(r?.m || '');
      if (!m) continue;
      proibidas.add(m);
      for (const w of m.split(/[^A-Z0-9]+/)) {
        if (w.length >= 2 && !/\d/.test(w)) proibidas.add(w);
      }
    }
  }
  return proibidas;
}

export function extrairCodigosRef(refObj, marcasProibidas = TERMOS_COMERCIAIS_REF) {
  const out = [];
  const bruto = String(refObj?.c || '');
  const marcaItem = new Set(marcasProibidas);
  const mProp = normUpper(refObj?.m || '');
  if (mProp) {
    marcaItem.add(mProp);
    for (const w of mProp.split(/[^A-Z0-9]+/)) {
      if (w.length >= 2 && !/\d/.test(w)) marcaItem.add(w);
    }
  }
  for (const pd of bruto.split(/[\/;,|=()\n]|\s+[-–]\s+|\s+OU\s+/i)) {
    const semRot = pd.replace(/^[^:]{1,28}:/, '').trim();
    if (!semRot) continue;
    const tokens = semRot
      .split(/\s+/)
      .map((t) => t.replace(/#+/g, '').replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''))
      .filter(Boolean);
    const limpos = [];
    for (let idx = 0; idx < tokens.length; idx++) {
      const tok = tokens[idx];
      const nu = normUpper(tok).replace(/^[^A-Z0-9]+|[^A-Z0-9]+$/g, '');
      if (!nu) continue;
      const soLetras = /^[A-Z]+$/.test(nu);
      if (marcaItem.has(nu)) continue;
      if (soLetras && nu.length >= 5) continue;
      if (soLetras && !limpos.length) {
        // Permite sigla técnica curta (até 4 letras) apenas quando o próximo token começa com dígito (ex.: HG 33010, VKHB 2218)
        const prox = tokens[idx + 1] || '';
        if (!/^\d/.test(prox) || nu.length > 4) continue;
      }
      limpos.push(tok);
    }
    const rotulo = limpos.join(' ').trim();
    if (!rotulo || RX_NORMA_GENERICA.test(rotulo)) continue;
    const normR = normCod(rotulo);
    if (normR.length >= 2 && /\d/.test(normR)) out.push({ rotulo, norm: normR });
  }
  return out;
}

function extrairFaixasAno(p) {
  const faixas = [];
  if (Array.isArray(p.an) && (p.an[0] || p.an[1])) {
    faixas.push([p.an[0] || ANO_MIN, p.an[1] || ANO_FIM_ATUAL]);
  }
  if (Array.isArray(p.ve)) {
    for (const v of p.ve) {
      if (!Array.isArray(v)) continue;
      const de = Number(v[3]) || 0;
      const ate = Number(v[4]) || 0;
      if (de || ate) faixas.push([de || ANO_MIN, ate || ANO_FIM_ATUAL]);
    }
  }
  const apl = String(p.a || '');
  if (apl) {
    for (const m of apl.matchAll(/\b((?:19|20)\d{2})\s*[-–/]\s*((?:19|20)\d{2})\b/g)) {
      const a = Number(m[1]), b = Number(m[2]);
      if (anoOk(a) && anoOk(b) && b >= a) faixas.push([a, b]);
    }
    for (const m of apl.matchAll(/\b((?:19|20)\d{2})\s*(?:\+|->|>|→|em\s+diante\b|–(?!\d))/gi)) {
      const a = Number(m[1]);
      if (anoOk(a)) faixas.push([a, ANO_FIM_ATUAL]);
    }
    if (!faixas.length) {
      for (const m of apl.matchAll(/\b((?:19|20)\d{2})\b/g)) {
        const a = Number(m[1]);
        if (anoOk(a)) faixas.push([a, a]);
      }
    }
  }
  return faixas;
}

function formatarFaixaVe(de, ate) {
  if (de && ate) return de === ate ? String(de) : `${de}–${ate}`;
  if (de) return `${de}–${ANO_FIM_ATUAL}`;
  if (ate) return `até ${ate}`;
  return '';
}

function montarIndiceCatalogo(catalogo) {
  const mapa = new Map();
  if (!Array.isArray(catalogo)) return mapa;
  const marcasProibidas = coletarMarcasCatalogo(catalogo);
  for (const p of catalogo) {
    if (!p || typeof p.c !== 'string' || !p.c.trim()) continue;
    const cod = normCod(p.c);
    if (!cod) continue;
    const refs = [];
    const vistosRef = new Set();
    for (const r of Array.isArray(p.r) ? p.r : []) {
      for (const item of extrairCodigosRef(r, marcasProibidas)) {
        if (!vistosRef.has(item.norm)) {
          vistosRef.add(item.norm);
          refs.push(item);
        }
      }
    }
    const eans = [];
    const extrasTxt = [];
    for (const par of Array.isArray(p.x) ? p.x : []) {
      if (!Array.isArray(par) || par.length < 2) continue;
      extrasTxt.push(`${par[0]} ${par[1]}`);
      if (/barras|ean/i.test(String(par[0]))) {
        const e = normCod(par[1]);
        if (e.length >= 6) eans.push(e);
      }
    }
    const codsTxt = ` ${[cod, ...refs.map((x) => x.norm), ...eans].join(' ')} `;
    const ve = [];
    const veTxtPartes = [];
    for (const v of Array.isArray(p.ve) ? p.ve : []) {
      if (!Array.isArray(v) || v.length < 2) continue;
      const marca = String(v[0] || '').trim();
      const modelo = String(v[1] || '').trim();
      if (!marca || !modelo) continue;
      const versaoBruta = String(v[2] || '').trim();
      const de = Number(v[3]) || 0;
      const ate = Number(v[4]) || (de ? ANO_FIM_ATUAL : 0);
      const motor = extrairMotorDeVersao(versaoBruta);
      const versaoLivre = extrairVersaoLivre(versaoBruta);
      ve.push({
        marca,
        marcaCanon: montadoraCanon(marca),
        modelo,
        modeloNorm: normUpper(modelo),
        modeloComp: normCod(modelo),
        motor,
        versaoNorm: normUpper(versaoBruta),
        versaoLivre,
        de,
        ate,
      });
      veTxtPartes.push(`${marca} ${modelo} ${versaoBruta}`);
    }
    const desc = comJuntos(normUpper([p.d, p.p].filter(Boolean).join(' | ')));
    const apl = comJuntos(expandirApelidos(normUpper([p.a, ...veTxtPartes].filter(Boolean).join(' ; '))));
    const marcas = normUpper((Array.isArray(p.r) ? p.r : []).map((x) => `${x?.m || ''} ${x?.c || ''}`).join(' | '));
    const outros = normUpper([p.mo, p.li, p.ca, p.si, p.fa, p.po, p.la, p.de, ...extrasTxt].filter(Boolean).join(' | '))
      .replace(/(\d)\s*-?\s*AH\b/g, '$1AH')
      .replace(/\bARO\s*-?\s*(\d+)\b/g, 'ARO$1');
    const faixas = extrairFaixasAno(p);
    mapa.set(cod, {
      cod,
      refs,
      eans,
      codsTxt,
      desc,
      apl,
      marcas,
      outros,
      ve,
      faixas,
      grupos: [p.li, p.ca, p.si, p.fa].map((v) => (v == null || v === '' ? null : String(v))),
    });
  }
  return mapa;
}

function prepararTermosBusca(qBruto) {
  const limpo = normUpper(String(qBruto || '').slice(0, BUSCA_MAX))
    .replace(/(\d)\s*-?\s*AH\b/g, '$1AH')
    .replace(/\bARO\s*-?\s*(\d+)\b/g, 'ARO$1')
    .replace(/([A-Z])-+(?=[A-Z])/g, '$1 ');
  let ps = limpo.split(/[\s,;]+/).filter((w) => w.replace(/-/g, '')).slice(0, TERMOS_MAX);
  if (ps.some((w) => !CONECTIVOS.has(w))) ps = ps.filter((w) => !CONECTIVOS.has(w));
  const termos = ps.map((t) => {
    const semH = t.replace(/-/g, '');
    const pc = normCod(t);
    const numAno = /^\d{4}$/.test(semH) ? Number(semH) : 0;
    const ano = anoOk(numAno) ? numAno : 0;
    return {
      t,
      semH,
      pc,
      ano,
      rx: palavraRx(t, false),
      rxIni: semH.length >= 4 && /[A-Z]/.test(semH) ? palavraRx(t, true) : null,
      planilha: normalizar(t),
    };
  });
  const compactoTodo = ps.length >= 2 && ps.length <= 4 ? normCod(ps.join('')) : '';
  return { termos, compactoTodo };
}

function casaAnoCatalogo(cat, ano, modeloTermos) {
  if (cat.ve.length) {
    const relevantes = modeloTermos.length
      ? cat.ve.filter((v) => modeloTermos.some((mt) => v.modeloNorm.includes(mt.t) || (mt.pc.length >= 2 && v.modeloComp.includes(mt.pc))))
      : cat.ve;
    const alvo = relevantes.length ? relevantes : cat.ve;
    return alvo.some((v) => (!v.de || ano >= v.de) && (!v.ate || ano <= v.ate));
  }
  if (!cat.faixas.length) return true;
  return cat.faixas.some(([de, ate]) => ano >= de && ano <= ate);
}

function casaVeiculoCatalogo(cat, vei) {
  if (!cat) return null;
  if (cat.ve.length) {
    for (const v of cat.ve) {
      if (v.marcaCanon !== vei.vmCanon) continue;
      if (vei.vmoComp && v.modeloComp !== vei.vmoComp && v.modeloNorm !== vei.vmoNorm) continue;
      if (vei.vaNum && ((v.de && vei.vaNum < v.de) || (v.ate && vei.vaNum > v.ate))) continue;
      if (vei.vmt && v.motor && v.motor !== vei.vmt) continue;
      if (vei.vvNorm && v.versaoLivre && !v.versaoNorm.includes(vei.vvNorm)) continue;
      return v;
    }
    return null;
  }
  // Sem ve estruturado: só casa quando o texto de aplicação menciona marca (e modelo, se houver) e o ano cabe
  if (!cat.apl) return null;
  if (!palavraRx(vei.vmCanon).test(cat.apl)) return null;
  if (vei.vmoNorm && !palavraRx(vei.vmoNorm).test(cat.apl) && !(vei.vmoComp.length >= 2 && cat.apl.includes(vei.vmoComp))) return null;
  if (vei.vaNum && cat.faixas.length && !cat.faixas.some(([de, ate]) => vei.vaNum >= de && vei.vaNum <= ate)) return null;
  return {
    marca: vei.vmCanon,
    modelo: vei.vmoNorm || '',
    de: cat.faixas[0]?.[0] || 0,
    ate: cat.faixas[0]?.[1] || 0,
  };
}

function avaliarBuscaLinha(cat, indicePlanilha, busca, termosPlanilha) {
  if (!busca.termos.length) return { ok: true, nota: 0, motivo: '' };
  if (!cat) {
    const ok = termosPlanilha.every((t) => indicePlanilha.includes(t));
    return { ok, nota: ok ? 50 : 0, motivo: '' };
  }
  // Checa código/referência exato juntando tokens ("16900 255S")
  if (busca.compactoTodo.length >= 4 && cat.codsTxt.includes(busca.compactoTodo)) {
    if (cat.cod === busca.compactoTodo) return { ok: true, nota: 1000, motivo: '' };
    const refEx = cat.refs.find((r) => r.norm === busca.compactoTodo);
    if (refEx) return { ok: true, nota: 800, motivo: `Ref.: ${refEx.rotulo}` };
    if (cat.eans.includes(busca.compactoTodo)) return { ok: true, nota: 800, motivo: '' };
  }
  const modeloTermos = busca.termos.filter((t) => !t.ano && t.t.length >= 2);
  let notaTotal = 0;
  let refCasada = null;
  let veCasado = null;
  for (const k of busca.termos) {
    let nota = 0;
    if (k.pc.length >= 2 && cat.codsTxt.includes(k.pc)) {
      if (cat.cod === k.pc) nota = 1000;
      else {
        const refEx = cat.refs.find((r) => r.norm === k.pc);
        if (refEx) { nota = 800; refCasada ||= refEx; }
        else if (cat.eans.includes(k.pc)) nota = 800;
        else if (!k.ano && k.pc.length >= 3) {
          if (cat.cod.startsWith(k.pc)) nota = 600;
          else {
            const refPar = cat.refs.find((r) => r.norm.includes(k.pc));
            if (refPar) { nota = 400; refCasada ||= refPar; }
            else if (k.pc.length >= 6 && cat.eans.some((e) => e.includes(k.pc))) nota = 400;
          }
        }
      }
    }
    let txt = 0;
    if (k.ano) {
      if (casaAnoCatalogo(cat, k.ano, modeloTermos)) txt = 40;
    } else {
      const casa = (s) => s && (k.rx.test(s) || (k.rxIni && k.rxIni.test(s)));
      if (casa(cat.desc)) txt = 50;
      else if (cat.apl && k.rx.test(cat.apl)) {
        txt = 40;
        if (!veCasado && cat.ve.length) {
          veCasado = cat.ve.find((v) => k.rx.test(v.modeloNorm) || (k.pc.length >= 2 && v.modeloComp === k.pc)) || null;
        }
      } else if (casa(cat.marcas)) {
        txt = 30;
        if (!refCasada) refCasada = cat.refs.find((r) => r.norm.includes(k.pc)) || cat.refs[0] || null;
      } else if (casa(cat.outros)) {
        txt = 20;
      }
    }
    if (!nota && !txt && indicePlanilha.includes(k.planilha)) {
      txt = 25;
    }
    const melhor = Math.max(nota, txt);
    if (!melhor) return { ok: false, nota: 0, motivo: '' };
    notaTotal += melhor;
  }
  let motivo = '';
  if (refCasada) motivo = `Ref.: ${refCasada.rotulo}`;
  else if (veCasado) {
    const faixa = formatarFaixaVe(veCasado.de, veCasado.ate);
    motivo = `Compatível · ${bonitoTxt(veCasado.marca)} ${bonitoTxt(veCasado.modelo)}${faixa ? ` ${faixa}` : ''}`;
  }
  return { ok: true, nota: notaTotal, motivo };
}

// Planilha (arrays) -> base em memória: linhas na ordem de COLUNAS_ADMIN, índice de busca e filiais.
export function montarBase(tabela) {
  const cab = (tabela[0] || []).map((h) => (h == null ? '' : String(h).trim().toUpperCase()));
  const pos = Object.fromEntries(cab.map((h, i) => [h, i]).filter(([h]) => h));
  const faltam = OBRIGATORIAS.filter((c) => !(c in pos));
  if (faltam.length) {
    const e = new Error('colunas');
    e.faltam = faltam;
    throw e;
  }
  const linhas = [];
  const codsNorm = [];
  const indice = [];
  const classes = [];                       // por linha: [categoria, sistema, família] normalizados (T-0035)
  const grupos = [];                        // por linha: [linha, categoria, sistema, família] normalizados (T-0061)
  const trios = new Map();                  // combinações distintas, para montar as opções em cascata
  const nomes = new Map();                  // normalizado -> 1º texto visto na planilha (o que vai para a tela)
  const filiais = new Map();
  let posicao = null;
  const idxCol = Object.fromEntries(COLUNAS_ADMIN.map((c, i) => [c, i]));
  for (let r = 1; r < tabela.length; r++) {
    const bruta = tabela[r];
    if (!bruta || bruta.every((v) => v == null)) continue;
    if (!posicao) posicao = { data: textoData(bruta[pos.DATA]), hora: textoHora(bruta[pos.HORA]) };
    const linha = COLUNAS_ADMIN.map((c) => {
      const v = c in pos ? bruta[pos[c]] : null;
      return NUMERICAS.has(c) ? numeroCelula(v) : textoCelula(v);
    });
    const cidadeBruta = linha[0];
    linha[0] = nomeCidade(cidadeBruta);
    const val = (c) => linha[idxCol[c]];
    codsNorm.push(normCod(val('COD_PRODUTO')));
    indice.push(normalizar([val('COD_PRODUTO'), val('COD_FORNECEDOR'), val('ID_PRODUTO'), val('DESCRICAO_PRODUTO'),
      val('FORNECEDOR'), cidadeBruta, linha[0], val('FILIAL_BAP')].filter((x) => x != null).join(' ')));
    if (val('FILIAL_BAP') != null && !filiais.has(val('FILIAL_BAP'))) filiais.set(val('FILIAL_BAP'), linha[0]);
    const classe = CLASSIFICACAO.map((c) => {
      const v = val(c);
      if (v == null) return '';
      const n = normalizar(v);
      if (!nomes.has(n)) nomes.set(n, v);
      return n;
    });
    const grupo = GRUPOS_COLS.map((c) => {
      const v = val(c);
      if (v == null) return '';
      const n = normalizar(v);
      if (!nomes.has(n)) nomes.set(n, v);
      return n;
    });
    classes.push(classe);
    grupos.push(grupo);
    trios.set(classe.join('\u0000'), classe);
    linhas.push(linha);
  }
  if (!linhas.length) throw new Error('vazia');
  const listaFiliais = [...filiais].map(([numero, nome]) => ({ numero, nome }))
    .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR') || a.numero.localeCompare(b.numero));
  return { posicao, linhas, codsNorm, indice, classes, grupos, trios: [...trios.values()], nomes, filiais: listaFiliais };
}

// ---------- filtros de classificação em cascata (T-0035) ----------
// Categoria -> Sistema -> Família. As opções vêm da planilha INTEIRA (não dependem de q, filial nem com_estoque).
// escolha: [categoria, sistema, família] já normalizados ('' = Todas). Um valor que não existe no seu nível
// (ex.: sistema de outra categoria) é IGNORADO junto com os níveis abaixo dele [SUPOSIÇÃO, contrato T-0035].
// Devolve os filtros que valem e as listas de opções (texto da planilha, ordem alfabética, sem vazio nem repetição).
function cascata(base, escolha) {
  const valem = ['', '', ''];
  const listas = [];
  let trios = base.trios;
  let segue = true;
  for (let k = 0; k < CLASSIFICACAO.length; k++) {
    const nivel = new Set(trios.map((t) => t[k]).filter(Boolean));
    listas.push([...nivel].map((n) => base.nomes.get(n)).sort((a, b) => a.localeCompare(b, 'pt-BR')));
    if (!segue || !escolha[k]) continue;
    if (!nivel.has(escolha[k])) { segue = false; continue; }
    valem[k] = escolha[k];
    trios = trios.filter((t) => t[k] === escolha[k]);
  }
  return { valem, opcoes: { categorias: listas[0], sistemas: listas[1], familias: listas[2] } };
}

function normalizarListaFiltro(v) {
  const arr = Array.isArray(v) ? v : (v ? [v] : []);
  const out = [];
  for (const item of arr) {
    const n = normalizar(String(item).slice(0, FILTRO_MAX)).trim();
    if (n) out.push(n);
  }
  return new Set(out);
}

// Baixa a fonte (com limite de tamanho e de tempo). Erro: exceção sem dado nenhum da resposta.
// Lê em pedaços e para assim que passa do limite (com ou sem Content-Length).
async function baixar(url, max = DOWNLOAD_MAX) {
  const r = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_MS), redirect: 'follow' });
  if (!r.ok || !r.body) throw new Error('http');
  const decl = Number(r.headers.get('content-length'));
  if (Number.isFinite(decl) && decl > max) { await r.body.cancel().catch(() => {}); throw new Error('grande'); }
  const partes = [];
  let tam = 0;
  const leitor = r.body.getReader();
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    tam += value.length;
    if (tam > max) { await leitor.cancel().catch(() => {}); throw new Error('grande'); }
    partes.push(value);
  }
  return Buffer.concat(partes, tam);
}

// Estado da aba: 'carregando' -> 'ok' | 'falhou'. carregar() nunca rejeita (o catálogo segue no ar).
// limites: só os testes trocam ({ downloadMax, descompactadoMax, linhasMax }).
// Recarga diária (T-0036, agendada por recarga.mjs): a base nova é montada à parte e entra numa única atribuição;
// se falhar, a anterior fica (consultar() é síncrono: nunca vê um estado pela metade).
export function criarEstoque({ url = FONTE_ESTOQUE, arquivoLocal = null, log = () => {}, agora = Date.now, limites = {} } = {}) {
  let base = null;
  let estado = 'carregando';
  let emCurso = null;
  let cacheCat = { ref: null, mapa: new Map() };

  function indiceCat(catalogo) {
    if (!Array.isArray(catalogo) || !catalogo.length) return new Map();
    if (cacheCat.ref === catalogo) return cacheCat.mapa;
    const mapa = montarIndiceCatalogo(catalogo);
    cacheCat = { ref: catalogo, mapa };
    return mapa;
  }

  async function carregar() {
    const t0 = agora();
    try {
      let buf = null;
      if (arquivoLocal && fs.existsSync(arquivoLocal)) {
        buf = await fsp.readFile(arquivoLocal);
      } else {
        if (!url) throw new Error('sem fonte');
        buf = await baixar(url, limites.downloadMax);
      }
      const nova = montarBase(lerXlsx(buf, limites));
      base = nova;
      estado = 'ok';
      log(`estoque ok ${base.linhas.length} linhas ${agora() - t0}ms`);
    } catch {
      if (base) { log('estoque recarga falhou, mantida a anterior'); return; }
      estado = 'falhou';
      log('estoque indisponivel');
    }
  }
  function validarBuffer(buf) {
    return montarBase(lerXlsx(buf, limites));
  }
  function aplicarBase(nova, t0 = agora()) {
    base = nova;
    estado = 'ok';
    log(`estoque ok ${base.linhas.length} linhas ${agora() - t0}ms`);
    return { total: nova.linhas.length, posicao: { ...nova.posicao } };
  }
  function aplicarBuffer(buf) {
    const t0 = agora();
    const nova = validarBuffer(buf);
    return aplicarBase(nova, t0);
  }
  // Uma carga por vez: quem chamar durante uma carga recebe a mesma promessa.
  const recarregar = () => emCurso ?? (emCurso = carregar().finally(() => { emCurso = null; }));
  const pronto = recarregar();

  // Consulta. admin = true: as 23 colunas; senão, só a lista branca do vendedor.
  // Retrocompatível com T-0034/T-0035 (categoria, sistema, familia) e ampliado na T-0061 para busca de Produtos
  // (referências cruzadas sem marca concorrente, veículo vm/vmo/va/vmt/vv, filtros múltiplos li/ca/si/fa sobre universo).
  function consultar({
    q = '', filial = '', comEstoque = false,
    categoria = '', sistema = '', familia = '',
    li = [], ca = [], si = [], fa = [],
    vm = '', vmo = '', va = '', vmt = '', vv = '',
    catalogo = null,
    desde = 0, limite = LIMITE_PADRAO, admin = false,
  }) {
    if (!base) return null;
    const catMapa = indiceCat(catalogo);
    const campos = admin ? COLUNAS_ADMIN : COLUNAS_VENDEDOR;
    const idx = campos.map((c) => COLUNAS_ADMIN.indexOf(c));
    const iFilial = COLUNAS_ADMIN.indexOf('FILIAL_BAP');
    const iEstoque = COLUNAS_ADMIN.indexOf('ESTOQUE');

    const termosPlanilha = normalizar(String(q).slice(0, BUSCA_MAX)).split(/\s+/).filter(Boolean).slice(0, TERMOS_MAX);
    const busca = prepararTermosBusca(q);
    const { valem, opcoes } = cascata(base, [categoria, sistema, familia].map((v) => normalizar(String(v).slice(0, FILTRO_MAX)).trim()));

    const nomesGrupo = new Map(base.nomes);
    const registrarBrutos = (v) => {
      const arr = Array.isArray(v) ? v : (v ? [v] : []);
      for (const item of arr) {
        const raw = String(item).slice(0, FILTRO_MAX).trim();
        const n = normalizar(raw);
        if (n && !nomesGrupo.has(n)) nomesGrupo.set(n, raw);
      }
    };
    registrarBrutos(li);
    registrarBrutos(ca);
    registrarBrutos(si);
    registrarBrutos(fa);

    const selGrupos = [
      normalizarListaFiltro(li),
      normalizarListaFiltro(ca),
      normalizarListaFiltro(si),
      normalizarListaFiltro(fa),
    ];
    if (valem[0]) selGrupos[1].add(valem[0]);
    if (valem[1]) selGrupos[2].add(valem[1]);
    if (valem[2]) selGrupos[3].add(valem[2]);

    const vmCanon = montadoraCanon(String(vm || '').slice(0, FILTRO_MAX));
    const vmoNorm = normUpper(String(vmo || '').slice(0, FILTRO_MAX));
    const vmoComp = normCod(vmoNorm);
    const vaStr = String(va || '').trim();
    const vaNum = /^\d{4}$/.test(vaStr) && anoOk(Number(vaStr)) ? Number(vaStr) : 0;
    const vmtNorm = String(vmt || '').trim().replace(',', '.').slice(0, 20);
    const vvNorm = normUpper(String(vv || '').slice(0, FILTRO_MAX));
    const vei = vmCanon ? { vmCanon, vmoNorm, vmoComp, vaNum, vmt: vmtNorm, vvNorm } : null;

    // Opções da faixa Meu veículo (produtos distintos no estoque respeitando filial e comEstoque)
    const veMarcas = new Map();
    const veModelos = new Map();
    const veAnos = new Map();
    const veMotores = new Map();
    const veVersoes = new Map();
    const marcaRotulo = new Map();
    const modeloRotulo = new Map();
    const addVeSet = (mp, key, cod) => {
      if (!key) return;
      let s = mp.get(key);
      if (!s) { s = new Set(); mp.set(key, s); }
      s.add(cod);
    };

    // Universo = linhas que passam por filial + veículo + busca q (sem comEstoque e sem grupos laterais)
    const universo = [];
    const uMaps = [new Map(), new Map(), new Map(), new Map()];
    const nMaps = [new Map(), new Map(), new Map(), new Map()];
    let comEstoqueTotal = 0;

    for (let i = 0; i < base.linhas.length; i++) {
      const l = base.linhas[i];
      if (filial && l[iFilial] !== filial) continue;
      const temEst = l[iEstoque] != null && l[iEstoque] !== 0;
      const codNorm = base.codsNorm[i];
      const cat = catMapa.size ? catMapa.get(codNorm) : null;

      // Coleta opções de veículo antes do filtro de veículo e de q
      if (cat && cat.ve.length && (!comEstoque || temEst)) {
        for (const v of cat.ve) {
          if (!marcaRotulo.has(v.marcaCanon) || /[À-ÿ]/.test(v.marca)) marcaRotulo.set(v.marcaCanon, v.marca);
          addVeSet(veMarcas, v.marcaCanon, codNorm);
          if (vmCanon && v.marcaCanon === vmCanon) {
            if (!modeloRotulo.has(v.modeloNorm)) modeloRotulo.set(v.modeloNorm, v.modelo);
            addVeSet(veModelos, v.modeloNorm, codNorm);
            if (vmoComp && (v.modeloComp === vmoComp || v.modeloNorm === vmoNorm)) {
              const d0 = Math.max(ANO_MIN, v.de || ANO_MIN);
              const a0 = Math.min(ANO_FIM_ATUAL, v.ate || ANO_FIM_ATUAL);
              if (v.de || v.ate) {
                for (let a = d0; a <= a0; a++) addVeSet(veAnos, String(a), codNorm);
              }
              if (vaNum && (!v.de || vaNum >= v.de) && (!v.ate || vaNum <= v.ate)) {
                if (v.motor) addVeSet(veMotores, v.motor, codNorm);
                if (v.versaoLivre && (!vmtNorm || !v.motor || v.motor === vmtNorm)) {
                  addVeSet(veVersoes, v.versaoLivre, codNorm);
                }
              }
            }
          }
        }
      }

      let veiMatch = null;
      if (vei) {
        veiMatch = casaVeiculoCatalogo(cat, vei);
        if (!veiMatch) continue;
      }

      const b = avaliarBuscaLinha(cat, base.indice[i], busca, termosPlanilha);
      if (!b.ok) continue;

      let motivo = b.motivo;
      if (!motivo && veiMatch) {
        const faixa = formatarFaixaVe(veiMatch.de, veiMatch.ate);
        const modTxt = veiMatch.modelo ? ` ${bonitoTxt(veiMatch.modelo)}` : '';
        motivo = `Compatível · ${bonitoTxt(veiMatch.marca)}${modTxt}${faixa ? ` ${faixa}` : ''}`;
      }

      // Grupos [li, ca, si, fa] com fallback ao catálogo se a planilha não preencher
      const gLinha = base.grupos[i].slice();
      if (cat) {
        for (let k = 0; k < 4; k++) {
          if (!gLinha[k] && cat.grupos[k]) {
            const gn = normalizar(cat.grupos[k]);
            if (!nomesGrupo.has(gn)) nomesGrupo.set(gn, cat.grupos[k]);
            gLinha[k] = gn;
          }
        }
      }

      for (let k = 0; k < 4; k++) {
        if (gLinha[k]) uMaps[k].set(gLinha[k], (uMaps[k].get(gLinha[k]) || 0) + 1);
      }
      universo.push({ i, l, gLinha, temEst, nota: b.nota, motivo });
    }

    const achadas = [];
    for (const item of universo) {
      let passaTodosGrupos = true;
      for (let k = 0; k < 4; k++) {
        if (selGrupos[k].size && !selGrupos[k].has(item.gLinha[k])) {
          passaTodosGrupos = false;
          break;
        }
      }
      if (passaTodosGrupos && item.temEst) comEstoqueTotal++;

      if (!comEstoque || item.temEst) {
        for (let k = 0; k < 4; k++) {
          if (!item.gLinha[k]) continue;
          let passaOutros = true;
          for (let j = 0; j < 4; j++) {
            if (j === k) continue;
            if (selGrupos[j].size && !selGrupos[j].has(item.gLinha[j])) {
              passaOutros = false;
              break;
            }
          }
          if (passaOutros) nMaps[k].set(item.gLinha[k], (nMaps[k].get(item.gLinha[k]) || 0) + 1);
        }
      }

      if (!passaTodosGrupos) continue;
      if (comEstoque && !item.temEst) continue;
      achadas.push(item);
    }

    if (busca.termos.length) {
      achadas.sort((a, b) => b.nota - a.nota || a.i - b.i);
    }

    const filtros = { com_estoque_total: comEstoqueTotal };
    for (let k = 0; k < 4; k++) {
      const chaves = new Set([...uMaps[k].keys(), ...selGrupos[k]]);
      filtros[GRUPOS_CHAVES[k]] = [...chaves]
        .map((n) => ({
          valor: nomesGrupo.get(n) || n.toUpperCase(),
          n: nMaps[k].get(n) || 0,
          u: uMaps[k].get(n) || 0,
        }))
        .sort((a, b) => b.u - a.u || a.valor.localeCompare(b.valor, 'pt-BR'));
    }

    const toVeList = (mp, rotMap, descNum) => [...mp.entries()]
      .map(([k, set]) => ({ valor: rotMap ? (rotMap.get(k) || k) : k, chave: k, n: set.size }))
      .sort((a, b) => (descNum ? Number(b.valor) - Number(a.valor) : a.valor.localeCompare(b.valor, 'pt-BR')));

    const pag = achadas.slice(desde, desde + limite);
    return {
      posicao: { ...base.posicao },
      colunas: campos.map((c) => ({ campo: c, rotulo: COLUNAS[c][0], tipo: COLUNAS[c][1] })),
      total: achadas.length,
      desde,
      limite,
      linhas: pag.map((it) => Object.fromEntries(campos.map((c, k) => [c, it.l[idx[k]]]))),
      motivos: pag.map((it) => it.motivo),
      filiais: base.filiais.map((f) => ({ ...f })),
      opcoes,
      filtros,
      veiculos: {
        marcas: toVeList(veMarcas, marcaRotulo, false),
        modelos: toVeList(veModelos, modeloRotulo, false),
        anos: toVeList(veAnos, null, true),
        motores: toVeList(veMotores, null, false),
        versoes: toVeList(veVersoes, null, false),
      },
    };
  }
  return {
    pronto,
    recarregar,
    validarBuffer,
    aplicarBase,
    aplicarBuffer,
    consultar,
    estado: () => estado,
    tamanho: () => (base ? base.linhas.length : 0),
    posicao: () => (base ? { ...base.posicao } : null),
  };
}
