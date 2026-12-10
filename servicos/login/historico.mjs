// Histórico de compras por CNPJ (CAT-SIM, 03/12/2026). Node 20+, sem dependências.
// Recebe o resumo enviado pela BAP Central (POST /interno/historico-clientes) com lista branca estrita:
// ZERO preço, ZERO valor, ZERO desconto, ZERO estoque e ZERO dado pessoal (CPF/telefone/e-mail).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const HISTORICO_MAX_BYTES = 15 * 1024 * 1024;
const CLIENTES_MAX = 50000;
const ITENS_POR_CLIENTE_MAX = 5000;

// Trava dura compartilhada (histórico + orçamentos): bloqueia qualquer chave com radical proibido.
const RE_CAMPO_PROIBIDO = /(?:pre[cç]o|valor|subtotal|desconto|tabela|custo|markup|faturamento|receita|lucro|comiss[aã]o|estoque|saldo|margem|dispon[ií]vel|telefone|e-?mail|\bcpf\b|endere[cç]o)/i;

export function normCnpj(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  const d = String(v).replace(/\D/g, '');
  return d.length === 14 ? d : '';
}

export function cnpjValido(v) {
  const d = normCnpj(v);
  if (!d || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (pesos) => {
    let soma = 0;
    for (let i = 0; i < pesos.length; i++) soma += Number(d[i]) * pesos[i];
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const dv1 = calc([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const dv2 = calc([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return dv1 === Number(d[12]) && dv2 === Number(d[13]);
}

export function formatarCnpj(cnpj14) {
  const d = normCnpj(cnpj14);
  if (!d) return '';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export function temCampoProibido(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) return obj.some(temCampoProibido);
  for (const k of Object.keys(obj)) {
    if (RE_CAMPO_PROIBIDO.test(k)) return true;
    if (temCampoProibido(obj[k])) return true;
  }
  return false;
}

export function limparTexto(v, max) {
  if (typeof v !== 'string') return '';
  const t = v.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) : t;
}

export async function gravarAtomico(arq, texto) {
  const tmp = `${arq}.${process.pid}.${Date.now()}.tmp`;
  const h = await fsp.open(tmp, 'w', 0o600);
  try {
    await h.writeFile(texto, 'utf8');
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

export function validarPayloadHistorico(bruto) {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) {
    return { ok: false, erro: 'Formato inválido.' };
  }
  if (temCampoProibido(bruto)) {
    return { ok: false, erro: 'Payload contém campo interno proibido (preço, estoque ou dado pessoal).' };
  }
  if (!Array.isArray(bruto.clientes) || bruto.clientes.length > CLIENTES_MAX) {
    return { ok: false, erro: 'Lista de clientes inválida.' };
  }
  const porCnpj = {};
  let totalItens = 0;
  for (const c of bruto.clientes) {
    if (!c || typeof c !== 'object') continue;
    const cnpj = normCnpj(c.cnpj);
    if (!cnpj) continue;
    const nome = limparTexto(c.nome, 140);
    const itensBrutos = Array.isArray(c.itens) ? c.itens : [];
    if (itensBrutos.length > ITENS_POR_CLIENTE_MAX) {
      return { ok: false, erro: 'Quantidade de itens por cliente acima do limite.' };
    }
    const itens = [];
    for (const it of itensBrutos) {
      if (!it || typeof it !== 'object') continue;
      const codigo = limparTexto(it.codigo ?? it.codigo_bap, 40).toUpperCase();
      const qtd = Number(it.qtd_total);
      if (!codigo || !Number.isFinite(qtd) || qtd <= 0) continue;
      const descricao = limparTexto(it.descricao || '', 160);
      const ultima = typeof it.ultima_compra === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.ultima_compra)
        ? it.ultima_compra
        : null;
      const comprasBruto = it.compras ?? it.qtd_compras;
      const compras = Number.isInteger(comprasBruto) && comprasBruto > 0 ? comprasBruto : 1;
      const itemLimpo = {
        codigo,
        ultima_compra: ultima,
        qtd_total: Math.round(qtd * 1000) / 1000,
        compras,
      };
      if (descricao) itemLimpo.descricao = descricao;
      itens.push(itemLimpo);
    }
    if (itens.length > 0) {
      porCnpj[cnpj] = { cnpj, nome, itens };
      totalItens += itens.length;
    }
  }
  return {
    ok: true,
    dados: {
      versao: 1,
      referencia: typeof bruto.referencia === 'string' ? limparTexto(bruto.referencia, 32) : null,
      gerado_em: typeof bruto.gerado_em === 'string' ? limparTexto(bruto.gerado_em, 40) : null,
      atualizado_em: new Date().toISOString(),
      porCnpj,
    },
    resumo: { clientes: Object.keys(porCnpj).length, itens: totalItens },
  };
}

function ordenarItensHistorico(a, b) {
  const da = a.ultima_compra || '';
  const db = b.ultima_compra || '';
  if (da !== db) return db.localeCompare(da);
  if (b.qtd_total !== a.qtd_total) return b.qtd_total - a.qtd_total;
  return a.codigo.localeCompare(b.codigo);
}

export function criarLojaHistorico(pasta) {
  const arq = path.join(pasta, 'historico-clientes.json');
  let estado = { versao: 1, referencia: null, gerado_em: null, atualizado_em: null, porCnpj: {} };
  let fila = Promise.resolve();

  function abrir() {
    if (!fs.existsSync(arq)) return;
    const j = JSON.parse(fs.readFileSync(arq, 'utf8'));
    if (j && j.versao === 1 && j.porCnpj && typeof j.porCnpj === 'object') {
      estado = j;
    }
  }

  function substituir(dados) {
    const p = fila.then(async () => {
      await fsp.mkdir(pasta, { recursive: true, mode: 0o700 });
      await gravarAtomico(arq, JSON.stringify(dados));
      estado = dados;
      return { clientes: Object.keys(dados.porCnpj).length, atualizado_em: dados.atualizado_em };
    });
    fila = p.catch(() => {});
    return p;
  }

  function metadados() {
    const cnpjs = Object.keys(estado.porCnpj);
    let totalItens = 0;
    for (const k of cnpjs) totalItens += Array.isArray(estado.porCnpj[k]?.itens) ? estado.porCnpj[k].itens.length : 0;
    return {
      referencia: estado.referencia,
      atualizado_em: estado.atualizado_em,
      total_clientes: cnpjs.length,
      total_itens: totalItens,
    };
  }

  function resumoCnpj(cnpj14) {
    const cnpj = normCnpj(cnpj14);
    if (!cnpj) return { temHistorico: false, totalItens: 0 };
    const reg = Object.prototype.hasOwnProperty.call(estado.porCnpj, cnpj) ? estado.porCnpj[cnpj] : null;
    const totalItens = reg && Array.isArray(reg.itens) ? reg.itens.length : 0;
    return { temHistorico: totalItens > 0, totalItens };
  }

  function consultar(cnpj14, { descricoes } = {}) {
    const cnpj = normCnpj(cnpj14);
    if (!cnpj) return null;
    const reg = Object.prototype.hasOwnProperty.call(estado.porCnpj, cnpj) ? estado.porCnpj[cnpj] : null;
    const brutos = reg && Array.isArray(reg.itens) ? [...reg.itens].sort(ordenarItensHistorico) : [];
    const itens = [];
    const porCodigo = Object.create(null);
    let totalUnidades = 0;

    for (const it of brutos) {
      const cod = String(it.codigo || '').toUpperCase();
      if (!cod) continue;
      const desc = it.descricao || (descricoes && descricoes.get(cod)) || '';
      const qtdCompras = Number.isInteger(it.compras) && it.compras > 0 ? it.compras : 1;
      const qtdTotal = Number(it.qtd_total) || 0;
      totalUnidades += qtdTotal;
      itens.push({
        codigo: cod,
        codigo_bap: cod,
        descricao: desc,
        qtd_total: qtdTotal,
        ultima_compra: it.ultima_compra || null,
        compras: qtdCompras,
        qtd_compras: qtdCompras,
      });
      porCodigo[cod] = {
        qtd_total: qtdTotal,
        ultima_compra: it.ultima_compra || null,
        qtd_compras: qtdCompras,
      };
    }

    return {
      cnpj,
      cnpj_formatado: formatarCnpj(cnpj),
      nome: reg ? reg.nome : '',
      encontrado: itens.length > 0,
      referencia: estado.referencia,
      atualizado_em: estado.atualizado_em,
      total_itens: itens.length,
      total_unidades: Math.round(totalUnidades * 1000) / 1000,
      itens,
      por_codigo: { ...porCodigo },
    };
  }

  return { abrir, substituir, consultar, resumoCnpj, metadados };
}
