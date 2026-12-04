// Histórico de compras por CNPJ (CAT-SIM, 03/12/2026). Node 20+, sem dependências.
// Recebe o resumo enviado pela BAP Central (POST /interno/historico-clientes) com lista branca estrita:
// ZERO preço, ZERO valor, ZERO desconto, ZERO estoque e ZERO dado pessoal (CPF/telefone/e-mail).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const HISTORICO_MAX_BYTES = 15 * 1024 * 1024;
const CLIENTES_MAX = 50000;
const ITENS_POR_CLIENTE_MAX = 5000;

const CAMPOS_PROIBIDOS = new Set([
  'preco', 'preço', 'valor', 'valor_total', 'valor_tabela', 'tabela', 'desconto',
  'perc_desconto', 'custo', 'custo_total', 'markup', 'estoque', 'saldo', 'margem',
  'telefone', 'email', 'e-mail', 'cpf', 'endereco', 'endereço',
]);

export function normCnpj(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  const d = String(v).replace(/\D/g, '');
  return d.length === 14 ? d : '';
}

export function formatarCnpj(cnpj14) {
  const d = normCnpj(cnpj14);
  if (!d) return '';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function temCampoProibido(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) return obj.some(temCampoProibido);
  for (const k of Object.keys(obj)) {
    if (CAMPOS_PROIBIDOS.has(k.toLowerCase())) return true;
    if (temCampoProibido(obj[k])) return true;
  }
  return false;
}

function textoCurto(v, max) {
  if (typeof v !== 'string') return '';
  const t = v.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  return t.length > max ? t.slice(0, max) : t;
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
    const nome = textoCurto(c.nome, 140);
    const itensBrutos = Array.isArray(c.itens) ? c.itens : [];
    if (itensBrutos.length > ITENS_POR_CLIENTE_MAX) {
      return { ok: false, erro: 'Quantidade de itens por cliente acima do limite.' };
    }
    const itens = [];
    for (const it of itensBrutos) {
      if (!it || typeof it !== 'object') continue;
      const codigo = textoCurto(it.codigo, 40).toUpperCase();
      const qtd = Number(it.qtd_total);
      if (!codigo || !Number.isFinite(qtd) || qtd <= 0) continue;
      const ultima = typeof it.ultima_compra === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.ultima_compra)
        ? it.ultima_compra
        : null;
      const compras = Number.isInteger(it.compras) && it.compras > 0 ? it.compras : 1;
      itens.push({
        codigo,
        ultima_compra: ultima,
        qtd_total: Math.round(qtd * 1000) / 1000,
        compras,
      });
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
      referencia: typeof bruto.referencia === 'string' ? textoCurto(bruto.referencia, 32) : null,
      gerado_em: typeof bruto.gerado_em === 'string' ? textoCurto(bruto.gerado_em, 40) : null,
      atualizado_em: new Date().toISOString(),
      porCnpj,
    },
    resumo: { clientes: Object.keys(porCnpj).length, itens: totalItens },
  };
}

async function gravarAtomico(arq, texto) {
  const tmp = `${arq}.${process.pid}.${Date.now()}.tmp`;
  const h = await fsp.open(tmp, 'w', 0o600);
  try { await h.writeFile(texto, 'utf8'); await h.sync(); } finally { await h.close(); }
  await fsp.rename(tmp, arq);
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

  function consultar(cnpj14) {
    const cnpj = normCnpj(cnpj14);
    if (!cnpj) return null;
    const reg = Object.prototype.hasOwnProperty.call(estado.porCnpj, cnpj) ? estado.porCnpj[cnpj] : null;
    return {
      cnpj,
      cnpj_formatado: formatarCnpj(cnpj),
      nome: reg ? reg.nome : '',
      encontrado: Boolean(reg),
      referencia: estado.referencia,
      atualizado_em: estado.atualizado_em,
      itens: reg ? reg.itens : [],
    };
  }

  return { abrir, substituir, consultar, tamanho: () => Object.keys(estado.porCnpj).length };
}
