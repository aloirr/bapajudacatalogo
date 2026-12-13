// Orçamentos do BAP Catálogo (CAT-SIM / CAT-COMPROU, 04/12/2026). Node 20+, sem dependências externas.
// Numeração ORC-AAAA-NNNN, persistência atômica, link público assinado (7 dias, HMAC-SHA256)
// e geração de PDF A4 puro (PDF 1.4), 100% SEM PREÇO E SEM ESTOQUE (trava dura compartilhada com historico.mjs).
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { formatarCnpj, gravarAtomico, limparTexto, normCnpj, temCampoProibido } from './historico.mjs';

export const ORCAMENTO_MAX_BYTES = 128 * 1024;
export const ORCAMENTO_LINK_TTL_SEG = 7 * 24 * 60 * 60; // 7 dias
const RE_NUMERO_ORC = /^ORC-\d{4}-\d{4,6}$/;
const RE_EXP = /^\d{10,12}$/;
const RE_SIG_HEX = /^[0-9a-f]{64}$/i;
const ITENS_MAX = 200;
const OBS_MAX = 500;
const ORCAMENTOS_MAX = 5000;

export const MSG_LINK_INVALIDO = 'Link inválido.';

function hmacLinkPdf(segredo, numero, exp) {
  return crypto.createHmac('sha256', segredo).update(`orcamento-pdf:v1:${numero}:${exp}`).digest('hex');
}

export function assinarLinkPdfOrcamento({ numero, segredo, agoraMs = Date.now(), ttlSeg = ORCAMENTO_LINK_TTL_SEG }) {
  if (!RE_NUMERO_ORC.test(String(numero || '')) || typeof segredo !== 'string' || segredo.length < 16) {
    throw new Error('Parâmetros inválidos para assinar link do orçamento.');
  }
  const exp = Math.floor(agoraMs / 1000) + ttlSeg;
  const sig = hmacLinkPdf(segredo, numero, exp);
  return {
    numero,
    url_relativa: `/orcamento-pdf/${encodeURIComponent(numero)}?exp=${exp}&sig=${sig}`,
    expira_em: new Date(exp * 1000).toISOString(),
  };
}

export function verificarLinkPdfOrcamento({ numero, exp, sig, segredo, agoraMs = Date.now() }) {
  const numStr = String(numero || '');
  const expStr = String(exp || '');
  const sigStr = String(sig || '');
  if (!RE_NUMERO_ORC.test(numStr) || !RE_EXP.test(expStr) || !RE_SIG_HEX.test(sigStr) || typeof segredo !== 'string' || segredo.length < 16) {
    return { ok: false, status: 403, erro: MSG_LINK_INVALIDO };
  }
  const esperadoHex = hmacLinkPdf(segredo, numStr, expStr);
  const bufInformado = Buffer.from(sigStr.toLowerCase(), 'hex');
  const bufEsperado = Buffer.from(esperadoHex, 'hex');
  if (bufInformado.length !== bufEsperado.length || !crypto.timingSafeEqual(bufInformado, bufEsperado)) {
    return { ok: false, status: 403, erro: MSG_LINK_INVALIDO };
  }
  const expNum = Number(expStr);
  if (agoraMs >= expNum * 1000) {
    return { ok: false, status: 410, erro: 'Link expirado. Solicite um novo link do orçamento.' };
  }
  return { ok: true, exp: expNum };
}

export function dataManaus(iso) {
  const d = iso ? new Date(iso) : new Date();
  const ms = d.getTime() - 4 * 60 * 60 * 1000;
  const m = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    ano: m.getUTCFullYear(),
    texto: `${pad(m.getUTCDate())}/${pad(m.getUTCMonth() + 1)}/${m.getUTCFullYear()} ${pad(m.getUTCHours())}:${pad(m.getUTCMinutes())} (Manaus)`,
  };
}

export function validarNovoOrcamento(bruto, { usuario, nomeUsuario, proprioCnpj, podeQualquerCnpj }) {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) {
    return { ok: false, status: 400, erro: 'Pedido inválido.' };
  }
  if (temCampoProibido(bruto)) {
    return { ok: false, status: 400, erro: 'Orçamento não aceita campos de preço, valor, estoque ou dado pessoal.' };
  }
  const itensBrutos = Array.isArray(bruto.itens) ? bruto.itens : [];
  if (!itensBrutos.length || itensBrutos.length > ITENS_MAX) {
    return { ok: false, status: 400, erro: `Informe entre 1 e ${ITENS_MAX} itens no orçamento.` };
  }
  const itens = [];
  for (const it of itensBrutos) {
    if (!it || typeof it !== 'object') return { ok: false, status: 400, erro: 'Item inválido.' };
    const codigo = limparTexto(it.codigo ?? it.codigo_bap, 40).toUpperCase();
    const descricao = limparTexto(it.descricao, 160);
    const aplicacao = limparTexto(it.aplicacao || '', 160);
    const quantidade = Number(it.quantidade);
    if (!codigo || !descricao) return { ok: false, status: 400, erro: 'Todo item precisa de código e descrição.' };
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 99999) {
      return { ok: false, status: 400, erro: 'Quantidade deve ser um número inteiro entre 1 e 99999.' };
    }
    itens.push({ codigo, descricao, aplicacao, quantidade });
  }

  const cnpjBruto = bruto.cliente?.cnpj ?? bruto.cnpj ?? '';
  const cnpjInformado = normCnpj(cnpjBruto);
  if (String(cnpjBruto || '').trim() && !cnpjInformado) {
    return { ok: false, status: 400, erro: 'CNPJ inválido: informe 14 dígitos.' };
  }

  // Isolamento CAT2 A: cliente comum nunca pode informar CNPJ diferente do próprio (mesmo sem CNPJ vinculado -> 403).
  if (!podeQualquerCnpj) {
    if (cnpjInformado && cnpjInformado !== proprioCnpj) {
      return { ok: false, status: 403, erro: 'Cliente só pode gerar orçamento para o próprio CNPJ.' };
    }
  }
  const cnpj = podeQualquerCnpj ? (cnpjInformado || proprioCnpj) : proprioCnpj;
  const clienteNome = limparTexto(bruto.cliente?.nome ?? bruto.cliente_nome ?? '', 140);
  const observacao = limparTexto(bruto.observacao ?? '', OBS_MAX);
  return {
    ok: true,
    dados: {
      usuario,
      solicitante: limparTexto(nomeUsuario || usuario, 100),
      cliente: { cnpj, cnpj_formatado: formatarCnpj(cnpj), nome: clienteNome },
      observacao,
      itens,
    },
  };
}

export function criarLojaOrcamentos(pasta, { agora = Date.now } = {}) {
  const arq = path.join(pasta, 'orcamentos.json');
  let estado = { versao: 1, sequenciaPorAno: {}, itens: [] };
  let fila = Promise.resolve();

  function abrir() {
    if (!fs.existsSync(arq)) return;
    const j = JSON.parse(fs.readFileSync(arq, 'utf8'));
    if (j && j.versao === 1 && Array.isArray(j.itens) && j.sequenciaPorAno) {
      estado = j;
    }
  }

  function criar(dados) {
    const p = fila.then(async () => {
      await fsp.mkdir(pasta, { recursive: true, mode: 0o700 });
      const agoraIso = new Date(agora()).toISOString();
      const { ano, texto: dataTexto } = dataManaus(agoraIso);
      const prox = (Number(estado.sequenciaPorAno[String(ano)]) || 0) + 1;
      const numero = `ORC-${ano}-${String(prox).padStart(4, '0')}`;
      const registro = {
        numero,
        criado_em: agoraIso,
        data_manaus: dataTexto,
        ...dados,
      };
      const novoEstado = {
        versao: 1,
        sequenciaPorAno: { ...estado.sequenciaPorAno, [String(ano)]: prox },
        itens: [registro, ...estado.itens].slice(0, ORCAMENTOS_MAX),
      };
      await gravarAtomico(arq, JSON.stringify(novoEstado, null, 1));
      estado = novoEstado;
      return registro;
    });
    fila = p.catch(() => {});
    return p;
  }

  function buscar(numero) {
    return estado.itens.find((x) => x.numero === numero) || null;
  }

  function listar({ usuario, cnpj, todos }) {
    if (todos) return estado.itens.slice(0, 100);
    return estado.itens.filter((x) => x.usuario === usuario || (cnpj && x.cliente?.cnpj === cnpj)).slice(0, 100);
  }

  return { abrir, criar, buscar, listar };
}

// ---------- Gerador de PDF A4 puro (PDF 1.4, WinAnsi, Helvetica) ----------
const WINANSI_EXTRA = {
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
};

function codificarPdfTexto(str) {
  const s = String(str ?? '');
  let out = '(';
  for (let i = 0; i < s.length; i++) {
    const cp = s.charCodeAt(i);
    let b = 0x3f;
    if (cp >= 0x20 && cp <= 0x7e) b = cp;
    else if (cp >= 0xa0 && cp <= 0xff) b = cp;
    else if (WINANSI_EXTRA[cp]) b = WINANSI_EXTRA[cp];
    if (b === 0x28 || b === 0x29 || b === 0x5c) {
      out += '\\' + String.fromCharCode(b);
    } else if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    } else {
      out += '\\' + b.toString(8).padStart(3, '0');
    }
  }
  return out + ')';
}

function quebrarLinhas(texto, maxChars) {
  const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean);
  if (!palavras.length) return [''];
  const linhas = [];
  let atual = '';
  for (const p of palavras) {
    if (!atual) {
      atual = p.length > maxChars ? p.slice(0, maxChars) : p;
    } else if (atual.length + 1 + p.length <= maxChars) {
      atual += ' ' + p;
    } else {
      linhas.push(atual);
      atual = p.length > maxChars ? p.slice(0, maxChars) : p;
    }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

const CAMINHO_LOGO_BRANCO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../site/assets/logo_branco.png',
);

let _cacheLogoPdf = null;

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodificarPngRgbaParaPdf(buf) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(sig)) {
    throw new Error('Ativo PNG do logotipo oficial inválido.');
  }
  let pos = 8;
  let largura = 0;
  let altura = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idats = [];
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const tipo = buf.toString('ascii', pos + 4, pos + 8);
    const dadosIni = pos + 8;
    const dadosFim = dadosIni + len;
    if (dadosFim + 4 > buf.length) break;
    if (tipo === 'IHDR') {
      largura = buf.readUInt32BE(dadosIni);
      altura = buf.readUInt32BE(dadosIni + 4);
      bitDepth = buf[dadosIni + 8];
      colorType = buf[dadosIni + 9];
      interlace = buf[dadosIni + 12];
    } else if (tipo === 'IDAT') {
      idats.push(buf.subarray(dadosIni, dadosFim));
    } else if (tipo === 'IEND') {
      break;
    }
    pos = dadosFim + 4;
  }
  if (!largura || !altura || bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || interlace !== 0) {
    throw new Error(`Formato PNG não suportado no logotipo oficial (ct=${colorType}, bd=${bitDepth}, il=${interlace}).`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = largura * bpp;
  const inflado = zlib.inflateSync(Buffer.concat(idats));
  const rgb = Buffer.alloc(largura * altura * 3);
  const alpha = colorType === 6 ? Buffer.alloc(largura * altura) : null;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < altura; y++) {
    const rowOff = y * (stride + 1);
    const filtro = inflado[rowOff];
    const atual = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const raw = inflado[rowOff + 1 + i];
      const a = i >= bpp ? atual[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let val = raw;
      if (filtro === 1) val = (raw + a) & 0xff;
      else if (filtro === 2) val = (raw + b) & 0xff;
      else if (filtro === 3) val = (raw + ((a + b) >> 1)) & 0xff;
      else if (filtro === 4) val = (raw + paethPredictor(a, b, c)) & 0xff;
      atual[i] = val;
    }
    prev = atual;
    for (let x = 0; x < largura; x++) {
      const px = x * bpp;
      const dstRgb = (y * largura + x) * 3;
      rgb[dstRgb] = atual[px];
      rgb[dstRgb + 1] = atual[px + 1];
      rgb[dstRgb + 2] = atual[px + 2];
      if (alpha) alpha[y * largura + x] = atual[px + 3];
    }
  }
  return {
    largura,
    altura,
    rgbDeflate: zlib.deflateSync(rgb),
    alphaDeflate: alpha ? zlib.deflateSync(alpha) : null,
  };
}

function carregarLogoBrancoPdf() {
  if (_cacheLogoPdf) return _cacheLogoPdf;
  const bytes = fs.readFileSync(CAMINHO_LOGO_BRANCO);
  _cacheLogoPdf = decodificarPngRgbaParaPdf(bytes);
  return _cacheLogoPdf;
}

export function gerarPdfOrcamento(orc) {
  const W = 595.28;
  const H = 841.89;
  const M = 36;
  const UW = W - 2 * M;
  const logo = carregarLogoBrancoPdf();
  const logoAlt = 48;
  const logoLarg = Number((logoAlt * (logo.largura / logo.altura)).toFixed(2));

  const paginas = [];
  let cmds = [];
  const texto = (x, y, s, { tam = 10, fonte = 'F1', rgb = [0.1, 0.14, 0.2] } = {}) => {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg BT /${fonte} ${tam} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td ${codificarPdfTexto(s)} Tj ET`);
  };
  const retangulo = (x, y, w, h, rgb) => {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  };
  const linha = (x1, y1, x2, y2, rgb = [0.85, 0.87, 0.9], larg = 0.6) => {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} RG ${larg} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  };
  const misturar = (a, b, t) => [
    Number((a[0] + (b[0] - a[0]) * t).toFixed(4)),
    Number((a[1] + (b[1] - a[1]) * t).toFixed(4)),
    Number((a[2] + (b[2] - a[2]) * t).toFixed(4)),
  ];

  // Paleta oficial Catálogo BAP (--g-catalogo aprovado na V4)
  const corEscuro = [0.0824, 0.0824, 0.0824];     // #151515
  const corTexto = [0.1216, 0.1412, 0.1333];      // #1F2422
  const corPontaVerde = [0.2196, 0.4902, 0.1569]; // color-mix(#3E8F2B 85%, #151515)
  const corVerde = [0.3843, 0.7333, 0.2784];      // #62BB47
  const corVerdeEsc = [0.1804, 0.4196, 0.1216];   // #2E6B1F
  const corCinza = [0.3569, 0.3843, 0.3686];      // #5B625E
  const corZebra = [0.9569, 0.9608, 0.9569];      // #F4F5F4
  const corSubCab = [0.8627, 0.9412, 0.8471];     // #DCF0D8
  const corRodapeTxt = [0.8471, 0.8863, 0.8588];  // #D8E2DB
  const corBranco = [1, 1, 1];

  const desenharDegradeCabecalho = (yBase, altura) => {
    const passos = 48;
    const largFatia = W / passos;
    for (let i = 0; i < passos; i++) {
      const t = (i + 0.5) / passos;
      const rgb = t <= 0.55
        ? misturar(corEscuro, corTexto, t / 0.55)
        : misturar(corTexto, corPontaVerde, (t - 0.55) / 0.45);
      const x = i * largFatia;
      const w = i === passos - 1 ? W - x : largFatia + 0.6;
      retangulo(x, yBase, w, altura, rgb);
    }
  };

  const iniciarPagina = (numPag) => {
    cmds = [];
    // Faixa superior com degradê oficial --g-catalogo + fio verde #62BB47
    desenharDegradeCabecalho(H - 72, 72);
    retangulo(0, H - 75, W, 3, corVerde);
    // Logotipo oficial BAP AUTOPARTS (XObject /ImLogo com área de proteção vertical de 12 pt)
    const logoY = H - 60;
    cmds.push(`q ${logoLarg.toFixed(2)} 0 0 ${logoAlt.toFixed(2)} ${M.toFixed(2)} ${logoY.toFixed(2)} cm /ImLogo Do Q`);
    // Identificação do documento ao lado do logotipo oficial (nunca remonta a marca em texto puro)
    texto(M + logoLarg + 14, H - 40, 'SOLICITAÇÃO DE ORÇAMENTO DE PEÇAS', { tam: 9.5, fonte: 'F2', rgb: corSubCab });
    // Número do orçamento e data/hora de Manaus em #FFFFFF (alto contraste sobre a ponta verde)
    texto(W - M - 160, H - 32, orc.numero, { tam: 14, fonte: 'F2', rgb: corBranco });
    texto(W - M - 160, H - 49, orc.data_manaus || dataManaus(orc.criado_em).texto, { tam: 8.5, fonte: 'F1', rgb: corBranco });

    let y = H - 96;
    if (numPag === 1) {
      retangulo(M, y - 48, UW, 54, corZebra);
      retangulo(M, y - 48, 4, 54, corVerde);
      linha(M, y - 48, M + UW, y - 48, [0.82, 0.85, 0.83], 0.8);
      const nomeCli = orc.cliente?.nome || 'Cliente não informado';
      const cnpjTxt = orc.cliente?.cnpj_formatado || (orc.cliente?.cnpj ? formatarCnpj(orc.cliente.cnpj) : 'Não informado');
      texto(M + 12, y - 12, `Cliente: ${nomeCli.slice(0, 62)}`, { tam: 9.5, fonte: 'F2', rgb: corEscuro });
      texto(M + 12, y - 28, `CNPJ: ${cnpjTxt}`, { tam: 9, fonte: 'F1', rgb: corCinza });
      texto(M + 12, y - 42, `Solicitante: ${(orc.solicitante || orc.usuario || '').slice(0, 50)}`, { tam: 9, fonte: 'F1', rgb: corCinza });
      const totalPecas = orc.itens.reduce((acc, it) => acc + it.quantidade, 0);
      texto(M + UW - 150, y - 16, `Itens distintos: ${orc.itens.length}`, { tam: 9, fonte: 'F2', rgb: corVerdeEsc });
      texto(M + UW - 150, y - 32, `Quantidade total: ${totalPecas}`, { tam: 9, fonte: 'F1', rgb: corCinza });
      y -= 66;
    }

    retangulo(M, y - 20, UW, 20, corVerdeEsc);
    texto(M + 6, y - 14, '#', { tam: 8.5, fonte: 'F2', rgb: corBranco });
    texto(M + 30, y - 14, 'CÓDIGO BAP', { tam: 8.5, fonte: 'F2', rgb: corBranco });
    texto(M + 125, y - 14, 'PRODUTO / APLICAÇÃO', { tam: 8.5, fonte: 'F2', rgb: corBranco });
    texto(M + UW - 42, y - 14, 'QTD.', { tam: 8.5, fonte: 'F2', rgb: corBranco });
    return y - 24;
  };

  const comRodape = (conteudo, numPag, totalPags) => {
    cmds = [conteudo];
    retangulo(0, 0, W, 34, corEscuro);
    retangulo(0, 34, W, 2, corVerde);
    texto(M, 13, 'Catálogo BAP AUTOPARTS · Solicitação para cotação com a equipe de vendas.', {
      tam: 8, fonte: 'F1', rgb: corRodapeTxt,
    });
    const txtPag = `Página ${numPag} de ${totalPags}`;
    texto(W - M - Math.max(54, txtPag.length * 4.4), 13, txtPag, {
      tam: 8, fonte: 'F1', rgb: corRodapeTxt,
    });
    return cmds.join('\n');
  };

  let numPag = 1;
  let y = iniciarPagina(numPag);
  const MIN_Y = 74;

  orc.itens.forEach((it, idx) => {
    const descLinhas = quebrarLinhas(it.descricao, 62).slice(0, 2);
    const aplLinha = it.aplicacao ? quebrarLinhas(it.aplicacao, 68)[0] : '';
    const altLinha = 16 + (descLinhas.length - 1) * 11 + (aplLinha ? 11 : 0);

    if (y - altLinha < MIN_Y) {
      paginas.push(cmds.join('\n'));
      numPag += 1;
      y = iniciarPagina(numPag);
    }
    if (idx % 2 === 1) retangulo(M, y - altLinha + 4, UW, altLinha, corZebra);
    texto(M + 6, y - 10, String(idx + 1), { tam: 8.5, fonte: 'F1', rgb: corCinza });
    texto(M + 30, y - 10, it.codigo.slice(0, 16), { tam: 9, fonte: 'F2' });
    descLinhas.forEach((dl, di) => {
      texto(M + 125, y - 10 - di * 11, dl, { tam: 8.8, fonte: 'F1' });
    });
    if (aplLinha) {
      texto(M + 125, y - 10 - descLinhas.length * 11, aplLinha, { tam: 7.8, fonte: 'F1', rgb: corCinza });
    }
    texto(M + UW - 42, y - 10, String(it.quantidade), { tam: 9.5, fonte: 'F2' });
    linha(M, y - altLinha + 4, M + UW, y - altLinha + 4, [0.9, 0.91, 0.93], 0.4);
    y -= altLinha;
  });

  if (orc.observacao) {
    const obsLinhas = quebrarLinhas(orc.observacao, 92).slice(0, 6);
    const altObs = 22 + obsLinhas.length * 11;
    if (y - altObs < MIN_Y) {
      paginas.push(cmds.join('\n'));
      numPag += 1;
      y = iniciarPagina(numPag);
    }
    y -= 10;
    retangulo(M, y - altObs, UW, altObs, corZebra);
    texto(M + 8, y - 13, 'Observação:', { tam: 8.5, fonte: 'F2' });
    obsLinhas.forEach((ol, oi) => {
      texto(M + 8, y - 25 - oi * 11, ol, { tam: 8.5, fonte: 'F1', rgb: corCinza });
    });
  }

  const rascunhos = [...paginas, cmds.join('\n')];
  const streamsFinais = rascunhos.map((conteudo, i) => comRodape(conteudo, i + 1, rascunhos.length));

  const objetos = [];
  const addObj = (corpo) => {
    objetos.push(Buffer.isBuffer(corpo) ? corpo : Buffer.from(corpo, 'latin1'));
    return objetos.length;
  };
  const addStreamObj = (dic, streamBuf) => addObj(Buffer.concat([
    Buffer.from(`${dic}\nstream\n`, 'latin1'),
    streamBuf,
    Buffer.from('\nendstream', 'latin1'),
  ]));

  const idCatalog = addObj('');
  const idPages = addObj('');
  const idF1 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const idF2 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const idLogoMask = logo.alphaDeflate
    ? addStreamObj(
      `<< /Type /XObject /Subtype /Image /Width ${logo.largura} /Height ${logo.altura} ` +
      `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${logo.alphaDeflate.length} >>`,
      logo.alphaDeflate,
    )
    : null;
  const idLogoImg = addStreamObj(
    `<< /Type /XObject /Subtype /Image /Width ${logo.largura} /Height ${logo.altura} ` +
    `/ColorSpace /DeviceRGB /BitsPerComponent 8${idLogoMask ? ` /SMask ${idLogoMask} 0 R` : ''} ` +
    `/Filter /FlateDecode /Length ${logo.rgbDeflate.length} >>`,
    logo.rgbDeflate,
  );

  const pageIds = [];
  for (const st of streamsFinais) {
    const buf = Buffer.from(st, 'latin1');
    const idStream = addStreamObj(`<< /Length ${buf.length} >>`, buf);
    const idPage = addObj(
      `<< /Type /Page /Parent ${idPages} 0 R /MediaBox [0 0 ${W} ${H}] ` +
      `/Resources << /Font << /F1 ${idF1} 0 R /F2 ${idF2} 0 R >> /XObject << /ImLogo ${idLogoImg} 0 R >> >> /Contents ${idStream} 0 R >>`,
    );
    pageIds.push(idPage);
  }
  objetos[idPages - 1] = Buffer.from(
    `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
    'latin1',
  );
  objetos[idCatalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${idPages} 0 R >>`, 'latin1');

  const partes = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let offset = partes[0].length;
  const offsets = [0];
  for (let i = 0; i < objetos.length; i++) {
    offsets.push(offset);
    const cab = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const fim = Buffer.from('\nendobj\n', 'latin1');
    partes.push(cab, objetos[i], fim);
    offset += cab.length + objetos[i].length + fim.length;
  }
  const xrefPos = offset;
  let xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objetos.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objetos.length + 1} /Root ${idCatalog} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  partes.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(partes);
}
