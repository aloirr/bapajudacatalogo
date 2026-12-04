/* Histórico do cliente, tag "Você comprou!" e Orçamento em PDF/WhatsApp/e-mail (CAT-COMPROU, 04/12/2026).
   Regras fixas:
   - 100% SEM preço e SEM estoque em tela, texto, WhatsApp, e-mail, PDF e payload enviado ao servidor.
   - Isolamento CAT2 A: cliente comum consulta só o próprio CNPJ vinculado (/api/meu-historico); vendedor/admin
     (podeBuscarQualquerCnpj) pode buscar qualquer CNPJ na faixa superior (/api/cliente/historico?cnpj=...).
   - Botões sempre embaixo e juntos (ação principal à esquerda, destrutivo à direita). */
(function () {
  "use strict";
  const { esc, api, LOGO_BAP, normCnpj, cnpjValido, formatarCnpj } = window.BAP;
  const CHAVE_ORC = "bap-orcamento-v1";
  const CHAVE_CNPJ = "bap-cnpj-ativo";

  const IC_CHECK = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 6.4 4.8 9 9.8 3.2"/></svg>';
  const IC_HIST = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const IC_DOC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>';
  const IC_ENVIO = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M12 18v-6M9 15l3-3 3 3"/></svg>';

  const normCod = (s) => String(s || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const normTxt = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const fmtDataCurta = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${m[3]}/${m[2]}` : "";
  };
  const fmtDataCompleta = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
  };
  const fmtQtd = (q) => {
    const n = Number(q);
    if (!Number.isFinite(n)) return "";
    return Number.isInteger(n) ? n.toLocaleString("pt-BR") : String(n).replace(".", ",");
  };
  const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const cnpjProprioDe = (eu) => normCnpj((eu && (eu.cnpj_cliente || eu.cnpj)) || "");

  // ---------- estado ----------
  let EU = null;
  let HISTORICO = null; // { proprio, vinculado, cnpj, cnpj_formatado, nome, encontrado, referencia, atualizado_em, total_itens, total_unidades, itens, mapa: Map }
  let CARREGANDO_CNPJ = false;
  let ERRO_CNPJ = "";
  let AO_MUDAR_HIST = null; // callback da tela de busca para re-renderizar filtros e selos
  let BUSCAR_PROD = null;   // callback registrado pelo app.js para resolver produto por código
  let PROMESSA_EU_HIST = null;

  function carregarOrc() {
    try {
      const bruto = JSON.parse(sessionStorage.getItem(CHAVE_ORC) || "null");
      if (bruto && Array.isArray(bruto.itens)) {
        return {
          itens: bruto.itens.filter((x) => x && x.codigo && x.descricao && Number.isInteger(x.quantidade) && x.quantidade > 0),
          observacao: typeof bruto.observacao === "string" ? bruto.observacao.slice(0, 500) : "",
          salvo: null,
        };
      }
    } catch (e) { /* sem sessionStorage */ }
    return { itens: [], observacao: "", salvo: null };
  }
  const ORC = carregarOrc();
  function salvarOrc() {
    ORC.salvo = null;
    try { sessionStorage.setItem(CHAVE_ORC, JSON.stringify({ itens: ORC.itens, observacao: ORC.observacao })); } catch (e) { /* noop */ }
  }

  function idxItem(cod) {
    const k = normCod(cod);
    return ORC.itens.findIndex((x) => normCod(x.codigo) === k);
  }
  function qtdDe(cod) {
    const i = idxItem(cod);
    return i >= 0 ? ORC.itens[i].quantidade : 0;
  }
  function totais() {
    return {
      itens: ORC.itens.length,
      unidades: ORC.itens.reduce((t, x) => t + x.quantidade, 0),
    };
  }
  function jaComprou(cod) {
    if (!HISTORICO || !HISTORICO.mapa) return null;
    return HISTORICO.mapa.get(normCod(cod)) || null;
  }
  function temHistorico() {
    return !!(HISTORICO && HISTORICO.mapa && HISTORICO.mapa.size > 0);
  }
  function textoUltimaCompra(reg, completa) {
    if (!reg) return "";
    const d = completa ? fmtDataCompleta(reg.ultima_compra) : fmtDataCurta(reg.ultima_compra);
    const q = fmtQtd(reg.qtd_total);
    if (q && d) return `${q} un. · Últ. ${d}`;
    if (q) return `${q} un.`;
    return d ? `Últ. ${d}` : "";
  }

  // Tag verde "Você comprou!" + quantidade comprada (0% preço e 0% estoque)
  function seloHistoricoHtml(cod, opcoes) {
    const reg = jaComprou(cod);
    if (!reg) return "";
    const detalhe = !!(opcoes && opcoes.detalhe);
    const q = fmtQtd(reg.qtd_total);
    const compras = Number(reg.qtd_compras || reg.compras || 0);
    const dataTxt = detalhe ? fmtDataCompleta(reg.ultima_compra) : fmtDataCurta(reg.ultima_compra);
    const partes = [];
    if (q) partes.push(`<b>${esc(q)} un.</b>`);
    if (detalhe && compras > 1) partes.push(esc(pl(compras, "compra", "compras")));
    if (dataTxt) partes.push(detalhe ? `Última: ${esc(dataTxt)}` : `Últ. ${esc(dataTxt)}`);
    return `<div class="vc-comprou${detalhe ? " vc-comprou-prod" : ""}">
      <span class="vc-tag">${IC_CHECK} Você comprou!</span>
      ${partes.length ? `<span class="vc-qtd">${partes.join(" · ")}</span>` : ""}
    </div>`;
  }

  function controleCartaoHtml(cod, noModalProduto) {
    const q = qtdDe(cod);
    const c = esc(cod);
    if (q <= 0) {
      return `<button type="button" class="bt bt-orc-add${noModalProduto ? " bt-orc-prod" : ""}" data-orc-add="${c}">+ Orçamento</button>`;
    }
    return `<div class="orc-step${noModalProduto ? " orc-step-prod" : ""}" data-orc-step="${c}" role="group" aria-label="Quantidade de ${c} no orçamento">
      <button type="button" class="orc-step-bt" data-orc-menos="${c}" aria-label="Diminuir quantidade de ${c}">−</button>
      <span class="orc-step-qtd" aria-live="polite">${q}</span>
      <button type="button" class="orc-step-bt" data-orc-mais="${c}" aria-label="Aumentar quantidade de ${c}">+</button>
    </div>`;
  }

  function alterarQtd(cod, delta, prodOpcional) {
    const i = idxItem(cod);
    if (i >= 0) {
      const nova = ORC.itens[i].quantidade + delta;
      if (nova <= 0) ORC.itens.splice(i, 1);
      else ORC.itens[i].quantidade = Math.min(99999, nova);
    } else if (delta > 0) {
      const regHist = jaComprou(cod);
      const p = prodOpcional || (BUSCAR_PROD && BUSCAR_PROD(cod))
        || (regHist ? { c: regHist.codigo, d: regHist.descricao || regHist.codigo, a: "" } : null);
      if (!p) return;
      ORC.itens.push({
        codigo: String(p.c || cod).trim().toUpperCase(),
        descricao: String(p.d || "").trim().slice(0, 160),
        aplicacao: String(p.a || "").trim().slice(0, 160),
        quantidade: Math.min(99999, delta),
      });
    }
    salvarOrc();
    sincronizarControles(cod);
    atualizarBarraFixa();
    atualizarRodapeHistorico();
  }
  function removerItem(cod) {
    const i = idxItem(cod);
    if (i < 0) return;
    ORC.itens.splice(i, 1);
    salvarOrc();
    sincronizarControles(cod);
    atualizarBarraFixa();
    atualizarRodapeHistorico();
  }
  function limparOrc() {
    const cods = ORC.itens.map((x) => x.codigo);
    ORC.itens = [];
    ORC.observacao = "";
    salvarOrc();
    cods.forEach(sincronizarControles);
    atualizarBarraFixa();
    atualizarRodapeHistorico();
  }

  function sincronizarControles(cod) {
    const k = normCod(cod);
    document.querySelectorAll("[data-orc-slot]").forEach((slot) => {
      if (normCod(slot.dataset.orcSlot) !== k) return;
      slot.innerHTML = controleCartaoHtml(slot.dataset.orcSlot, slot.dataset.orcModal === "1");
    });
  }

  // ---------- histórico (cliente logado /api/meu-historico e consulta por CNPJ para equipe interna) ----------
  function aplicarHistorico(dados, proprio) {
    const mapa = new Map();
    const itens = [];
    const inserir = (codBruto, orig) => {
      const codigo = String(codBruto || "").trim().toUpperCase();
      const k = normCod(codigo);
      if (!k || mapa.has(k)) return;
      const qtd = Number(orig && orig.qtd_total);
      if (!Number.isFinite(qtd) || qtd <= 0) return;
      const compras = Number.isInteger(orig && (orig.qtd_compras ?? orig.compras)) && (orig.qtd_compras ?? orig.compras) > 0
        ? (orig.qtd_compras ?? orig.compras)
        : 1;
      const reg = {
        codigo,
        codigo_bap: codigo,
        descricao: String((orig && orig.descricao) || "").trim(),
        qtd_total: qtd,
        ultima_compra: (orig && orig.ultima_compra) || null,
        compras,
        qtd_compras: compras,
      };
      mapa.set(k, reg);
      itens.push(reg);
    };
    if (Array.isArray(dados.itens)) {
      for (const it of dados.itens) inserir(it && (it.codigo_bap || it.codigo), it);
    }
    if (dados.por_codigo && typeof dados.por_codigo === "object") {
      for (const [cod, info] of Object.entries(dados.por_codigo)) inserir(cod, info);
    }
    const totalItens = Number.isFinite(Number(dados.total_itens)) ? Number(dados.total_itens) : itens.length;
    const totalUnidades = Number.isFinite(Number(dados.total_unidades))
      ? Number(dados.total_unidades)
      : Math.round(itens.reduce((s, it) => s + it.qtd_total, 0) * 1000) / 1000;
    const cnpjLimpo = normCnpj(dados.cnpj || (proprio ? cnpjProprioDe(EU) : ""));
    HISTORICO = {
      proprio: !!proprio,
      vinculado: dados.vinculado !== undefined ? !!dados.vinculado : !!cnpjLimpo,
      cnpj: cnpjLimpo,
      cnpj_formatado: dados.cnpj_formatado || formatarCnpj(cnpjLimpo),
      nome: dados.nome || (proprio && EU ? (EU.empresa || EU.nome || "") : ""),
      encontrado: Boolean(dados.encontrado || itens.length > 0),
      referencia: dados.referencia || null,
      atualizado_em: dados.atualizado_em || null,
      total_itens: totalItens,
      total_unidades: totalUnidades,
      itens,
      mapa,
    };
  }

  async function carregarMeuHistorico(silencioso) {
    if (!EU || !cnpjProprioDe(EU)) return null;
    CARREGANDO_CNPJ = true;
    ERRO_CNPJ = "";
    redesenharFaixa();
    let r = await api("GET", "/api/meu-historico");
    if (r.status === 404 && !EU.podeBuscarQualquerCnpj) {
      // Compatibilidade caso o servidor ainda exponha apenas a rota anterior
      r = await api("GET", "/api/cliente/historico");
    }
    CARREGANDO_CNPJ = false;
    if (r.status === 200 && r.dados && typeof r.dados === "object") {
      aplicarHistorico(r.dados, true);
    } else if (r.status !== 404 && r.status !== 0 && !silencioso) {
      ERRO_CNPJ = (r.dados && r.dados.erro) || "Não foi possível carregar seu histórico agora.";
    }
    redesenharFaixa();
    if (AO_MUDAR_HIST) AO_MUDAR_HIST();
    if (HIST_DLG && HIST_DLG.open) desenharModalHistorico();
    return HISTORICO;
  }

  async function consultarCnpj(cnpjRaw, silencioso) {
    const cnpj = normCnpj(cnpjRaw);
    if ((cnpjRaw || (!silencioso && EU && EU.podeBuscarQualquerCnpj)) && !cnpj) {
      ERRO_CNPJ = "Digite um CNPJ válido com 14 números.";
      redesenharFaixa();
      return;
    }
    if (cnpj && !silencioso && typeof cnpjValido === "function" && !cnpjValido(cnpj)) {
      ERRO_CNPJ = "CNPJ inválido: confira os 14 dígitos informados.";
      redesenharFaixa();
      return;
    }
    CARREGANDO_CNPJ = true;
    ERRO_CNPJ = "";
    redesenharFaixa();
    const qs = cnpj && EU && EU.podeBuscarQualquerCnpj ? "?cnpj=" + encodeURIComponent(cnpj) : "";
    const r = await api("GET", "/api/cliente/historico" + qs);
    CARREGANDO_CNPJ = false;
    if (r.status === 200 && r.dados && typeof r.dados === "object") {
      const ehProprio = !!(EU && cnpjProprioDe(EU) && cnpj === cnpjProprioDe(EU));
      aplicarHistorico(r.dados, ehProprio);
      if (EU && EU.podeBuscarQualquerCnpj && cnpj) {
        try { sessionStorage.setItem(CHAVE_CNPJ, cnpj); } catch (e) { /* noop */ }
      }
      if (!HISTORICO.encontrado && !silencioso) {
        ERRO_CNPJ = "Sem histórico de compras registrado para este CNPJ.";
      }
    } else if (r.status !== 404 && !silencioso) {
      ERRO_CNPJ = (r.dados && r.dados.erro) || "Não foi possível consultar o histórico agora.";
    }
    redesenharFaixa();
    if (AO_MUDAR_HIST) AO_MUDAR_HIST();
    if (HIST_DLG && HIST_DLG.open) desenharModalHistorico();
  }

  function limparCnpj() {
    HISTORICO = null;
    ERRO_CNPJ = "";
    try { sessionStorage.removeItem(CHAVE_CNPJ); } catch (e) { /* noop */ }
    redesenharFaixa();
    if (AO_MUDAR_HIST) AO_MUDAR_HIST();
  }

  let FAIXA_EL = null;
  function redesenharFaixa() {
    if (!FAIXA_EL || !FAIXA_EL.isConnected) return;
    if (!EU) { FAIXA_EL.innerHTML = ""; FAIXA_EL.hidden = true; return; }
    const podeQualquer = EU.podeBuscarQualquerCnpj === true;
    const cnpjProprio = cnpjProprioDe(EU);
    if (!podeQualquer && !cnpjProprio) { FAIXA_EL.innerHTML = ""; FAIXA_EL.hidden = true; return; }
    FAIXA_EL.hidden = false;

    const cnpjAtual = (HISTORICO && HISTORICO.cnpj_formatado) || (EU.cnpj_formatado) || (cnpjProprio ? formatarCnpj(cnpjProprio) : "");
    const nomeCliente = (HISTORICO && HISTORICO.nome) || (!podeQualquer ? (EU.empresa || EU.nome) : "");
    const qtdHist = HISTORICO ? HISTORICO.total_itens : (Number(EU.historico_itens) || 0);
    const totalUn = HISTORICO ? HISTORICO.total_unidades : 0;

    if (!podeQualquer) {
      const subTxt = CARREGANDO_CNPJ
        ? "Carregando seu histórico de compras…"
        : (HISTORICO && HISTORICO.encontrado)
          ? `<b>${esc(pl(qtdHist, "produto já comprado", "produtos já comprados"))}</b>${totalUn > 0 ? ` (${esc(pl(fmtQtd(totalUn), "unidade", "unidades"))})` : ""}${HISTORICO.referencia ? " · Ref. " + esc(HISTORICO.referencia) : ""}`
          : (ERRO_CNPJ
            ? esc(ERRO_CNPJ)
            : `Nenhuma compra registrada para este CNPJ ainda.${HISTORICO && HISTORICO.referencia ? " · Ref. " + esc(HISTORICO.referencia) : ""}`);
      const rotBotao = qtdHist > 0 ? `Meu histórico de compras (${qtdHist})` : "Meu histórico de compras";
      FAIXA_EL.innerHTML = `<div class="faixa-cliente" role="region" aria-label="Cliente identificado">
        <div class="cli-info">
          <div class="cli-linha1">
            <span class="cli-badge">Cliente identificado</span>
            <span class="cli-nome">${esc(nomeCliente || "Cliente")}</span>
            ${cnpjAtual ? `<span class="cli-cnpj">CNPJ ${esc(cnpjAtual)}</span>` : ""}
          </div>
          <div class="cli-sub">${subTxt}</div>
        </div>
        <div class="cli-acoes">
          <button type="button" class="bt bt-hist" id="btn-abrir-hist">${IC_HIST}${esc(rotBotao)}</button>
        </div>
      </div>`;
      FAIXA_EL.querySelector("#btn-abrir-hist").addEventListener("click", abrirModalHistorico);
      return;
    }

    // Modo vendedor / admin (podeBuscarQualquerCnpj) — preserva consulta por qualquer CNPJ sem regressão
    const resumo = HISTORICO && HISTORICO.encontrado
      ? `<div class="cnpj-resumo"><b>${esc(nomeCliente || cnpjAtual)}</b><span>${esc(pl(qtdHist, "item no histórico", "itens no histórico"))}${totalUn > 0 ? ` · ${esc(pl(fmtQtd(totalUn), "un.", "un."))}` : ""}${HISTORICO.referencia ? " · Ref. " + esc(HISTORICO.referencia) : ""}</span></div>`
      : (ERRO_CNPJ
        ? `<p class="cnpj-erro" role="status">${esc(ERRO_CNPJ)}</p>`
        : `<span class="cnpj-dica">Informe o CNPJ do cliente para destacar itens já comprados.</span>`);
    const btHistInterno = HISTORICO && HISTORICO.encontrado
      ? `<button type="button" class="bt bt-claro bt-hist" id="btn-abrir-hist">${IC_HIST}${esc(HISTORICO.proprio ? `Meu histórico (${qtdHist})` : `Ver histórico (${qtdHist})`)}</button>`
      : "";
    FAIXA_EL.innerHTML = `<form class="faixa-cnpj" id="form-cnpj" autocomplete="off" aria-label="Histórico por CNPJ">
      <div class="cnpj-controles">
        <label class="vh" for="campo-cnpj">CNPJ do cliente</label>
        <input id="campo-cnpj" type="text" inputmode="numeric" maxlength="18" placeholder="00.000.000/0000-00" value="${esc(cnpjAtual)}">
        <button type="submit" class="bt bt-claro bt-cnpj" ${CARREGANDO_CNPJ ? "disabled" : ""}>${CARREGANDO_CNPJ ? "Buscando…" : "Buscar CNPJ"}</button>
        ${HISTORICO ? '<button type="button" class="bt-cnpj-limpar">Limpar</button>' : ""}
      </div>
      <div class="cnpj-dir">
        ${resumo}
        ${btHistInterno}
      </div>
    </form>`;
    const inp = FAIXA_EL.querySelector("#campo-cnpj");
    inp.addEventListener("input", () => { inp.value = formatarCnpj(inp.value); });
    FAIXA_EL.querySelector("#form-cnpj").addEventListener("submit", (ev) => {
      ev.preventDefault();
      consultarCnpj(inp.value, false);
    });
    const btLimpar = FAIXA_EL.querySelector(".bt-cnpj-limpar");
    if (btLimpar) btLimpar.addEventListener("click", limparCnpj);
    const btHist = FAIXA_EL.querySelector("#btn-abrir-hist");
    if (btHist) btHist.addEventListener("click", abrirModalHistorico);
  }

  function montarFaixaCnpj(el, aoMudar) {
    FAIXA_EL = el;
    AO_MUDAR_HIST = aoMudar || null;
    redesenharFaixa();
  }

  // ---------- modal "Meu histórico de compras" ----------
  let HIST_DLG = null;
  let HIST_BUSCA = "";
  let HIST_ORDEM = "recente";

  function garantirModalHistorico() {
    if (HIST_DLG && HIST_DLG.isConnected) return HIST_DLG;
    HIST_DLG = document.createElement("dialog");
    HIST_DLG.id = "janela-historico";
    HIST_DLG.className = "janela hist-dlg";
    HIST_DLG.setAttribute("aria-labelledby", "hist-dlg-tit");
    HIST_DLG.addEventListener("click", (ev) => {
      if (ev.target === HIST_DLG) HIST_DLG.close();
    });
    document.body.appendChild(HIST_DLG);
    return HIST_DLG;
  }

  function miniaturaProdutoHtml(cod, desc) {
    const p = BUSCAR_PROD && BUSCAR_PROD(cod);
    if (p && p.i) {
      return `<span class="hist-thumb"><img src="img/${encodeURIComponent(p.i)}" alt="${esc(cod)}" loading="lazy" onerror="this.onerror=null;this.src='${LOGO_BAP}'"></span>`;
    }
    return `<span class="hist-thumb"><img src="${LOGO_BAP}" alt="${esc(desc || cod)}"></span>`;
  }

  function atualizarRodapeHistorico() {
    if (!HIST_DLG || !HIST_DLG.open) return;
    const bt = HIST_DLG.querySelector("#hist-abrir-orc");
    if (!bt) return;
    const t = totais();
    bt.textContent = t.itens > 0
      ? `Abrir orçamento (${pl(t.itens, "item", "itens")} · ${pl(t.unidades, "un.", "un.")})`
      : "Abrir orçamento";
  }

  function listaHistoricoFiltrada() {
    if (!HISTORICO || !Array.isArray(HISTORICO.itens)) return [];
    const q = normTxt(HIST_BUSCA.trim());
    const enriquecidos = HISTORICO.itens.map((it) => {
      const p = BUSCAR_PROD && BUSCAR_PROD(it.codigo);
      return {
        reg: it,
        prod: p || null,
        codigo: it.codigo,
        descricao: (p && p.d) || it.descricao || it.codigo,
        aplicacao: (p && p.a) || "",
      };
    });
    const filtrados = q
      ? enriquecidos.filter((x) => normTxt(`${x.codigo} ${x.descricao} ${x.aplicacao}`).includes(q))
      : enriquecidos;
    const ord = filtrados.slice();
    if (HIST_ORDEM === "qtd") {
      ord.sort((a, b) => (b.reg.qtd_total - a.reg.qtd_total) || a.codigo.localeCompare(b.codigo, "pt-BR"));
    } else if (HIST_ORDEM === "cod") {
      ord.sort((a, b) => a.codigo.localeCompare(b.codigo, "pt-BR"));
    } else {
      ord.sort((a, b) => {
        const da = a.reg.ultima_compra || "";
        const db = b.reg.ultima_compra || "";
        if (da !== db) return db.localeCompare(da);
        return (b.reg.qtd_total - a.reg.qtd_total) || a.codigo.localeCompare(b.codigo, "pt-BR");
      });
    }
    return ord;
  }

  function preencherCorpoListaHistorico() {
    if (!HIST_DLG || !HIST_DLG.isConnected) return;
    const tbody = HIST_DLG.querySelector("#hist-tbody");
    const cards = HIST_DLG.querySelector("#hist-cards-cel");
    const nota = HIST_DLG.querySelector("#hist-barra-nota");
    const vazio = HIST_DLG.querySelector("#hist-vazio");
    const tabWrap = HIST_DLG.querySelector(".hist-tab-wrap");
    if (!tbody || !cards) return;

    const totalBase = HISTORICO ? HISTORICO.itens.length : 0;
    const lista = listaHistoricoFiltrada();

    if (nota) {
      const refTxt = HISTORICO && HISTORICO.referencia ? ` · Ref. ${HISTORICO.referencia}` : "";
      nota.textContent = totalBase > 0
        ? `Mostrando ${lista.length} de ${pl(totalBase, "produto", "produtos")} do histórico${refTxt}`
        : (refTxt ? refTxt.slice(3) : "");
    }

    if (!lista.length) {
      tbody.innerHTML = "";
      cards.innerHTML = "";
      if (tabWrap) tabWrap.hidden = true;
      if (vazio) {
        vazio.hidden = false;
        vazio.innerHTML = totalBase > 0
          ? `<b>Nenhum produto encontrado para “${esc(HIST_BUSCA.trim())}”.</b>Tente outro código BAP, nome da peça ou aplicação.`
          : "<b>Nenhuma compra registrada para este CNPJ ainda.</b>Assim que houver compras vinculadas, os produtos aparecerão aqui.";
      }
      return;
    }

    if (tabWrap) tabWrap.hidden = false;
    if (vazio) vazio.hidden = true;

    tbody.innerHTML = lista.map((x) => {
      const c = esc(x.codigo);
      const qTxt = `${fmtQtd(x.reg.qtd_total)} un.`;
      const compras = Number(x.reg.qtd_compras || x.reg.compras || 1);
      const ultFull = fmtDataCompleta(x.reg.ultima_compra) || "—";
      const verLink = x.prod
        ? `<a href="#/produto/${encodeURIComponent(x.codigo)}" class="hist-ver-link" data-hist-ver="${c}">Ver produto</a>`
        : "";
      return `<tr>
        <td>
          <div class="hist-prod">
            ${miniaturaProdutoHtml(x.codigo, x.descricao)}
            <div class="hist-prod-txt">
              <div class="hist-cod-linha">
                <span class="hist-cod">${c}</span>
                <span class="vc-tag">${IC_CHECK} Você comprou!</span>
              </div>
              <div class="hist-desc" title="${esc(x.descricao)}">${esc(x.descricao)}</div>
              ${x.aplicacao ? `<div class="hist-apl" title="${esc(x.aplicacao)}">${esc(x.aplicacao)}</div>` : ""}
            </div>
          </div>
        </td>
        <td><span class="hist-qtd-pill">${esc(qTxt)}</span></td>
        <td class="hist-num">${esc(pl(compras, "compra", "compras"))}</td>
        <td class="hist-data">${esc(ultFull)}</td>
        <td>
          <div class="hist-acoes-cel">
            <span class="orc-slot" data-orc-slot="${c}">${controleCartaoHtml(x.codigo, false)}</span>
            ${verLink}
          </div>
        </td>
      </tr>`;
    }).join("");

    cards.innerHTML = lista.map((x) => {
      const c = esc(x.codigo);
      const qTxt = `${fmtQtd(x.reg.qtd_total)} un.`;
      const compras = Number(x.reg.qtd_compras || x.reg.compras || 1);
      const ultCurta = fmtDataCurta(x.reg.ultima_compra) || "—";
      const verBt = x.prod
        ? `<a href="#/produto/${encodeURIComponent(x.codigo)}" class="bt bt-claro bt-detalhes" data-hist-ver="${c}">Ver produto</a>`
        : "";
      return `<article class="hist-card">
        <div class="hist-card-top">
          ${miniaturaProdutoHtml(x.codigo, x.descricao)}
          <div class="hist-card-meta">
            <div class="hist-card-linha">
              <span class="hist-cod">${c}</span>
              <span class="vc-tag">${IC_CHECK} Você comprou!</span>
            </div>
            <div class="hist-card-desc">${esc(x.descricao)}</div>
            ${x.aplicacao ? `<div class="hist-card-apl">${esc(x.aplicacao)}</div>` : ""}
          </div>
        </div>
        <div class="hist-card-stats">
          <span>Qtd. comprada: <b>${esc(qTxt)}</b> (${compras}×)</span>
          <span>Últ. ${esc(ultCurta)}</span>
        </div>
        <div class="hist-card-acoes${verBt ? "" : " uma-col"}">
          <span class="orc-slot" data-orc-slot="${c}">${controleCartaoHtml(x.codigo, false)}</span>
          ${verBt}
        </div>
      </article>`;
    }).join("");
  }

  function desenharModalHistorico() {
    const d = garantirModalHistorico();
    const proprio = !HISTORICO || HISTORICO.proprio !== false;
    const tituloModal = proprio ? "Meu histórico de compras" : "Histórico de compras do cliente";
    const cnpjFmt = (HISTORICO && HISTORICO.cnpj_formatado) || (EU && (EU.cnpj_formatado || formatarCnpj(cnpjProprioDe(EU)))) || "—";
    const nomeCli = (HISTORICO && HISTORICO.nome) || (EU && (EU.empresa || EU.nome)) || "Cliente";
    const totalItens = HISTORICO ? HISTORICO.total_itens : 0;
    const totalUn = HISTORICO ? HISTORICO.total_unidades : 0;
    const tOrc = totais();
    const rotAbrirOrc = tOrc.itens > 0
      ? `Abrir orçamento (${pl(tOrc.itens, "item", "itens")} · ${pl(tOrc.unidades, "un.", "un.")})`
      : "Abrir orçamento";

    d.innerHTML = `<div class="janela-barra">
        <h2 id="hist-dlg-tit">${IC_HIST}${esc(tituloModal)}</h2>
        <button type="button" class="janela-x" id="hist-fechar" aria-label="Fechar histórico">✕</button>
      </div>
      <div class="janela-corpo hist-corpo">
        <dl class="orc-resumo-cli">
          <div><dt>Cliente</dt><dd>${esc(nomeCli)}</dd></div>
          <div><dt>CNPJ</dt><dd>${esc(cnpjFmt)}</dd></div>
          <div><dt>Produtos comprados</dt><dd class="dest">${esc(pl(totalItens, "item", "itens"))}</dd></div>
          <div><dt>Total comprado</dt><dd class="dest">${esc(pl(fmtQtd(totalUn || 0), "unidade", "unidades"))}</dd></div>
        </dl>
        ${CARREGANDO_CNPJ
          ? '<div class="carregando">Carregando seu histórico de compras…</div>'
          : `<div class="hist-filtros">
              <div class="campo">
                <label for="hist-busca">Buscar no histórico</label>
                <input id="hist-busca" type="search" placeholder="Código BAP, descrição ou aplicação…" value="${esc(HIST_BUSCA)}" autocomplete="off">
              </div>
              <div class="campo">
                <label for="hist-ordem">Ordenar por</label>
                <select id="hist-ordem">
                  <option value="recente"${HIST_ORDEM === "recente" ? " selected" : ""}>Última compra</option>
                  <option value="qtd"${HIST_ORDEM === "qtd" ? " selected" : ""}>Mais comprados</option>
                  <option value="cod"${HIST_ORDEM === "cod" ? " selected" : ""}>Código BAP</option>
                </select>
              </div>
            </div>
            <div class="hist-tab-wrap">
              <table class="hist-tab">
                <colgroup>
                  <col>
                  <col style="width:128px">
                  <col style="width:110px">
                  <col style="width:120px">
                  <col style="width:224px">
                </colgroup>
                <thead>
                  <tr>
                    <th>Produto e aplicação</th>
                    <th>Qtd. comprada</th>
                    <th>Nº compras</th>
                    <th>Última compra</th>
                    <th style="text-align:right">Ações</th>
                  </tr>
                </thead>
                <tbody id="hist-tbody"></tbody>
              </table>
            </div>
            <div class="hist-cards-cel" id="hist-cards-cel"></div>
            <div class="vazio" id="hist-vazio" hidden></div>`}
      </div>
      <div class="prod-barra hist-barra-acoes" role="group" aria-label="Ações do histórico">
        <div class="barra-esq">
          <button type="button" class="bt" id="hist-abrir-orc">${esc(rotAbrirOrc)}</button>
          <span class="barra-nota" id="hist-barra-nota"></span>
        </div>
        <button type="button" class="bt bt-neutro" id="hist-fechar-pe">Fechar</button>
      </div>`;

    d.querySelector("#hist-fechar").addEventListener("click", () => d.close());
    d.querySelector("#hist-fechar-pe").addEventListener("click", () => d.close());
    d.querySelector("#hist-abrir-orc").addEventListener("click", () => {
      d.close();
      abrirModalOrcamento();
    });
    const inpBusca = d.querySelector("#hist-busca");
    const selOrdem = d.querySelector("#hist-ordem");
    if (inpBusca) {
      inpBusca.addEventListener("input", () => {
        HIST_BUSCA = inpBusca.value;
        preencherCorpoListaHistorico();
      });
    }
    if (selOrdem) {
      selOrdem.addEventListener("change", () => {
        HIST_ORDEM = selOrdem.value;
        preencherCorpoListaHistorico();
      });
    }
    d.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-hist-ver]")) d.close();
    });
    if (!CARREGANDO_CNPJ) preencherCorpoListaHistorico();
  }

  async function abrirModalHistorico() {
    if (PROMESSA_EU_HIST) {
      try { await PROMESSA_EU_HIST; } catch (e) { /* noop */ }
    }
    if (!HISTORICO && EU && cnpjProprioDe(EU) && !CARREGANDO_CNPJ) {
      carregarMeuHistorico(false);
    }
    desenharModalHistorico();
    if (!HIST_DLG.open) HIST_DLG.showModal();
    const f = HIST_DLG.querySelector("#hist-busca") || HIST_DLG.querySelector("#hist-fechar");
    if (f) f.focus();
  }

  // ---------- barra fixa inferior ----------
  let BARRA = null;
  function garantirBarra() {
    if (BARRA && BARRA.isConnected) return BARRA;
    BARRA = document.createElement("div");
    BARRA.id = "orc-barra-fixa";
    BARRA.className = "orc-barra-fixa nao-imprime";
    BARRA.setAttribute("role", "region");
    BARRA.setAttribute("aria-label", "Resumo do orçamento");
    BARRA.hidden = true;
    BARRA.innerHTML = `<div class="orc-barra-in">
      <div class="orc-barra-txt" id="orc-barra-txt" aria-live="polite"></div>
      <button type="button" class="bt" id="orc-abrir-bt">Abrir orçamento</button>
    </div>`;
    document.body.appendChild(BARRA);
    BARRA.querySelector("#orc-abrir-bt").addEventListener("click", abrirModalOrcamento);
    return BARRA;
  }
  function atualizarBarraFixa() {
    const b = garantirBarra();
    const t = totais();
    const visivel = t.itens > 0;
    b.hidden = !visivel;
    document.body.classList.toggle("com-barra-orc", visivel);
    if (visivel) {
      b.querySelector("#orc-barra-txt").innerHTML = `<b>Orçamento:</b> ${pl(t.itens, "item", "itens")} · ${pl(t.unidades, "unidade", "unidades")}`;
    }
  }

  // ---------- modal Orçamento ----------
  let DLG = null;
  function garantirModal() {
    if (DLG && DLG.isConnected) return DLG;
    DLG = document.createElement("dialog");
    DLG.id = "janela-orcamento";
    DLG.className = "janela orc-dlg";
    DLG.setAttribute("aria-labelledby", "orc-dlg-tit");
    DLG.addEventListener("click", (ev) => {
      if (ev.target === DLG) DLG.close();
    });
    document.body.appendChild(DLG);
    return DLG;
  }

  function dadosClienteAtual() {
    const cnpj = (HISTORICO && HISTORICO.cnpj) || cnpjProprioDe(EU) || "";
    const nome = (HISTORICO && HISTORICO.nome) || (EU && !EU.podeBuscarQualquerCnpj ? (EU.empresa || EU.nome) : "") || "";
    return { cnpj, cnpj_formatado: formatarCnpj(cnpj), nome };
  }

  function assinaturaAtual() {
    const cli = dadosClienteAtual();
    return JSON.stringify({ cnpj: cli.cnpj, nome: cli.nome, obs: ORC.observacao, itens: ORC.itens });
  }

  async function registrarNoServidor(statusEl) {
    if (!ORC.itens.length) return null;
    const ass = assinaturaAtual();
    if (ORC.salvo && ORC.salvo.assinatura === ass) return ORC.salvo.registro;
    if (!EU) {
      if (statusEl) { statusEl.className = "orc-status erro"; statusEl.textContent = "Entre no catálogo para gerar o PDF do orçamento."; }
      return null;
    }
    const cli = dadosClienteAtual();
    const corpo = {
      cliente: { cnpj: cli.cnpj, nome: cli.nome },
      observacao: ORC.observacao,
      itens: ORC.itens.map((x) => ({
        codigo: x.codigo,
        descricao: x.descricao,
        aplicacao: x.aplicacao || "",
        quantidade: x.quantidade,
      })),
    };
    const r = await api("POST", "/api/orcamentos", corpo);
    if (r.status === 201 || r.status === 200) {
      ORC.salvo = { assinatura: ass, registro: r.dados };
      const tit = DLG && DLG.querySelector("#orc-dlg-tit");
      if (tit && r.dados && r.dados.numero) tit.innerHTML = `${IC_DOC}Orçamento · ${esc(r.dados.numero)}`;
      return r.dados;
    }
    if (statusEl) {
      statusEl.className = "orc-status erro";
      statusEl.textContent = (r.dados && r.dados.erro) || "Não foi possível salvar o orçamento agora.";
    }
    return null;
  }

  async function garantirLinkPdf(reg) {
    if (!reg || !reg.numero) return "";
    let rel = reg.link_pdf && reg.link_pdf.url_relativa;
    if (!rel) {
      const r = await api("POST", `/api/orcamentos/${encodeURIComponent(reg.numero)}/link-pdf`);
      if (r.status === 200 && r.dados && r.dados.url_relativa) {
        reg.link_pdf = r.dados;
        rel = r.dados.url_relativa;
      }
    }
    if (!rel) return "";
    try { return new URL(rel, location.origin).href; } catch (e) { return rel; }
  }

  async function baixarBlobPdf(reg) {
    const pdfUrl = (reg && reg.pdf_url) || (reg && reg.numero ? `/api/orcamentos/${encodeURIComponent(reg.numero)}/pdf` : "");
    if (!pdfUrl) return null;
    try {
      const resp = await fetch(pdfUrl, { credentials: "same-origin", cache: "no-store" });
      if (resp.status === 401) { window.BAP.expirou(); return null; }
      if (!resp.ok) return null;
      const blob = await resp.blob();
      return blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
    } catch (e) {
      return null;
    }
  }

  function dispararDownloadPdf(nomeArquivo, blob, urlFallback) {
    if (blob) {
      const objUrl = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement("a"), { href: objUrl, download: nomeArquivo });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
      return;
    }
    if (urlFallback) {
      const a = Object.assign(document.createElement("a"), { href: urlFallback, download: nomeArquivo, target: "_blank", rel: "noopener" });
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }

  // Texto 100% SEM PREÇO E SEM ESTOQUE (para e-mail e fallback)
  function textoMensagemOrcamento(numero, urlPublicaPdf) {
    const cli = dadosClienteAtual();
    const linhas = [
      numero ? `Orçamento BAP AUTOPARTS — ${numero}` : "Orçamento BAP AUTOPARTS",
    ];
    if (cli.nome) linhas.push(`Cliente: ${cli.nome}`);
    if (cli.cnpj_formatado) linhas.push(`CNPJ: ${cli.cnpj_formatado}`);
    if (EU && EU.nome) linhas.push(`Solicitante: ${EU.nome}`);
    linhas.push("", "Itens solicitados:");
    for (const it of ORC.itens) {
      linhas.push(`• ${it.codigo} — ${it.descricao} (Qtd: ${it.quantidade})`);
    }
    const t = totais();
    linhas.push("", `Total: ${pl(t.itens, "item", "itens")} · ${pl(t.unidades, "unidade", "unidades")}`);
    if (ORC.observacao.trim()) linhas.push("", `Observação: ${ORC.observacao.trim()}`);
    if (urlPublicaPdf) linhas.push("", `PDF do orçamento (válido por 7 dias): ${urlPublicaPdf}`);
    return linhas.join("\n");
  }

  // Texto curto para Web Share (com o PDF já anexado) e WhatsApp com link assinado (0% preço e 0% estoque)
  function textoCurtoWhats(numero, urlPublicaPdf) {
    const cli = dadosClienteAtual();
    const t = totais();
    const linhas = [`Orçamento ${numero} — BAP AUTOPARTS`];
    if (cli.nome) linhas.push(`Cliente: ${cli.nome}${cli.cnpj_formatado ? ` (${cli.cnpj_formatado})` : ""}`);
    else if (cli.cnpj_formatado) linhas.push(`CNPJ: ${cli.cnpj_formatado}`);
    linhas.push(`Resumo: ${pl(t.itens, "item", "itens")} · ${pl(t.unidades, "unidade", "unidades")}`);
    if (ORC.observacao.trim()) linhas.push(`Obs.: ${ORC.observacao.trim()}`);
    if (urlPublicaPdf) {
      linhas.push("", `PDF do orçamento (válido por 7 dias):`, urlPublicaPdf);
    } else {
      linhas.push("", "PDF do orçamento em anexo.");
    }
    return linhas.join("\n");
  }

  function desenharModal(focoSeletor) {
    const d = garantirModal();
    const cli = dadosClienteAtual();
    const numSalvo = ORC.salvo && ORC.salvo.registro && ORC.salvo.registro.numero;
    const temHist = temHistorico();

    const linhasTabela = ORC.itens.map((it) => {
      const reg = jaComprou(it.codigo);
      const c = esc(it.codigo);
      const histHtml = reg
        ? seloHistoricoHtml(it.codigo)
        : `<span class="orc-primeira">${temHist ? "Primeira compra" : "—"}</span>`;
      return `<tr data-orc-row="${c}">
        <td>
          <div class="hist-prod">
            ${miniaturaProdutoHtml(it.codigo, it.descricao)}
            <div class="hist-prod-txt">
              <div class="hist-cod-linha"><span class="hist-cod">${c}</span></div>
              <div class="hist-desc" title="${esc(it.descricao)}">${esc(it.descricao)}</div>
            </div>
          </div>
        </td>
        <td class="orc-td-hist">${histHtml}</td>
        <td class="orc-td-qtd">
          <div class="orc-step" role="group" aria-label="Quantidade de ${c}">
            <button type="button" class="orc-step-bt" data-m-menos="${c}" aria-label="Diminuir ${c}">−</button>
            <span class="orc-step-qtd">${it.quantidade}</span>
            <button type="button" class="orc-step-bt" data-m-mais="${c}" aria-label="Aumentar ${c}">+</button>
          </div>
        </td>
        <td class="orc-td-acoes">
          <button type="button" class="bt bt-claro orc-rem-bt" data-m-rem="${c}" aria-label="Remover ${c}">Remover</button>
        </td>
      </tr>`;
    }).join("");

    const cardsMobile = ORC.itens.map((it) => {
      const reg = jaComprou(it.codigo);
      const c = esc(it.codigo);
      const ultCurta = reg ? fmtDataCurta(reg.ultima_compra) : "";
      return `<article class="hist-card" data-orc-card="${c}">
        <div class="hist-card-top">
          ${miniaturaProdutoHtml(it.codigo, it.descricao)}
          <div class="hist-card-meta">
            <div class="hist-card-linha">
              <span class="hist-cod">${c}</span>
              ${reg ? `<span class="vc-tag">${IC_CHECK} Você comprou!</span>` : ""}
            </div>
            <div class="hist-card-desc">${esc(it.descricao)}</div>
          </div>
        </div>
        ${reg ? `<div class="hist-card-stats"><span>Já comprou: <b>${esc(fmtQtd(reg.qtd_total))} un.</b></span>${ultCurta ? `<span>Últ. ${esc(ultCurta)}</span>` : ""}</div>` : ""}
        <div class="hist-card-acoes">
          <div class="orc-step" role="group" aria-label="Quantidade de ${c}">
            <button type="button" class="orc-step-bt" data-m-menos="${c}" aria-label="Diminuir ${c}">−</button>
            <span class="orc-step-qtd">${it.quantidade}</span>
            <button type="button" class="orc-step-bt" data-m-mais="${c}" aria-label="Aumentar ${c}">+</button>
          </div>
          <button type="button" class="bt bt-claro bt-detalhes" data-m-rem="${c}">Remover</button>
        </div>
      </article>`;
    }).join("");

    const quadroCliente = (cli.nome || cli.cnpj_formatado || (EU && EU.nome)) ? `<dl class="orc-resumo-cli">
      <div><dt>Cliente</dt><dd>${esc(cli.nome || "Não informado")}</dd></div>
      <div><dt>CNPJ</dt><dd>${esc(cli.cnpj_formatado || "—")}</dd></div>
      <div><dt>Solicitante</dt><dd>${esc((EU && EU.nome) || "—")}</dd></div>
      <div><dt>Totais</dt><dd class="dest">${pl(totais().itens, "item", "itens")} · ${pl(totais().unidades, "un.", "un.")}</dd></div>
    </dl>` : "";

    d.innerHTML = `<div class="janela-barra">
        <h2 id="orc-dlg-tit">${IC_DOC}${numSalvo ? `Orçamento · ${esc(numSalvo)}` : "Orçamento"}</h2>
        <button type="button" class="janela-x" id="orc-fechar" aria-label="Fechar orçamento">✕</button>
      </div>
      <div class="janela-corpo orc-corpo">
        ${quadroCliente}
        ${ORC.itens.length ? `<div class="hist-tab-wrap orc-tab-wrap">
          <table class="orc-tab">
            <thead><tr><th>Produto</th><th>Histórico do cliente</th><th>Quantidade</th><th style="text-align:right">Ação</th></tr></thead>
            <tbody>${linhasTabela}</tbody>
          </table>
        </div>
        <div class="orc-cards-cel">${cardsMobile}</div>
        <div class="campo orc-obs-campo">
          <label for="orc-obs">Observação para o vendedor</label>
          <textarea id="orc-obs" rows="2" maxlength="500" placeholder="Ex.: prazo, endereço de entrega ou observação do pedido.">${esc(ORC.observacao)}</textarea>
        </div>` : `<div class="vazio"><b>Nenhum item no orçamento.</b>Adicione peças no catálogo pelo botão “+ Orçamento”.</div>`}
        <p id="orc-status" class="orc-status" role="status" aria-live="polite"></p>
      </div>
      <div class="prod-barra orc-barra-acoes" role="group" aria-label="Ações do orçamento">
        <div class="orc-acoes-esq">
          <button type="button" class="bt" id="orc-whats" ${ORC.itens.length ? "" : "disabled"}>${IC_ENVIO}Enviar PDF no WhatsApp</button>
          <button type="button" class="bt bt-claro" id="orc-pdf" ${ORC.itens.length ? "" : "disabled"}>Salvar PDF</button>
          <button type="button" class="bt bt-claro" id="orc-email" ${ORC.itens.length ? "" : "disabled"}>Enviar por e-mail</button>
        </div>
        <button type="button" class="bt bt-perigo-claro" id="orc-limpar" ${ORC.itens.length ? "" : "disabled"}>Limpar</button>
      </div>`;

    const status = d.querySelector("#orc-status");
    const btsAcao = [d.querySelector("#orc-whats"), d.querySelector("#orc-pdf"), d.querySelector("#orc-email")];
    const travarAcoes = (sim) => btsAcao.forEach((b) => { if (b) b.disabled = sim || !ORC.itens.length; });

    d.querySelector("#orc-fechar").addEventListener("click", () => d.close());
    const obs = d.querySelector("#orc-obs");
    if (obs) {
      obs.addEventListener("input", () => {
        ORC.observacao = obs.value.slice(0, 500);
        salvarOrc();
      });
    }
    d.querySelectorAll("[data-m-menos]").forEach((b) => b.addEventListener("click", () => {
      const cod = b.dataset.mMenos;
      alterarQtd(cod, -1);
      desenharModal(`[data-m-menos="${CSS.escape(cod)}"]`);
    }));
    d.querySelectorAll("[data-m-mais]").forEach((b) => b.addEventListener("click", () => {
      const cod = b.dataset.mMais;
      alterarQtd(cod, +1);
      desenharModal(`[data-m-mais="${CSS.escape(cod)}"]`);
    }));
    d.querySelectorAll("[data-m-rem]").forEach((b) => b.addEventListener("click", () => {
      removerItem(b.dataset.mRem);
      desenharModal("#orc-fechar");
    }));

    d.querySelector("#orc-limpar").addEventListener("click", () => {
      limparOrc();
      d.close();
      if (window.BAPConta && window.BAPConta.toast) window.BAPConta.toast("Orçamento limpo.");
    });

    d.querySelector("#orc-pdf").addEventListener("click", async () => {
      travarAcoes(true);
      status.className = "orc-status";
      status.textContent = "Gerando PDF do orçamento…";
      const reg = await registrarNoServidor(status);
      travarAcoes(false);
      if (!reg) return;
      const pdfUrl = reg.pdf_url || `/api/orcamentos/${encodeURIComponent(reg.numero)}/pdf`;
      dispararDownloadPdf(`${reg.numero}.pdf`, null, pdfUrl);
      status.className = "orc-status ok";
      status.textContent = `Orçamento ${reg.numero} gerado em PDF.`;
    });

    d.querySelector("#orc-whats").addEventListener("click", async () => {
      travarAcoes(true);
      status.className = "orc-status";
      status.textContent = "Preparando PDF do orçamento para o WhatsApp…";
      if (!EU) {
        travarAcoes(false);
        const txt = textoMensagemOrcamento(null, "");
        window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank", "noopener");
        status.className = "orc-status ok";
        status.textContent = "Resumo do orçamento aberto no WhatsApp.";
        return;
      }
      const reg = await registrarNoServidor(status);
      if (!reg) { travarAcoes(false); return; }

      const nomeArquivo = `${reg.numero}.pdf`;
      const pdfUrl = reg.pdf_url || `/api/orcamentos/${encodeURIComponent(reg.numero)}/pdf`;
      const [blob, urlPublicaPdf] = await Promise.all([baixarBlobPdf(reg), garantirLinkPdf(reg)]);

      // 1) Celular / navegador com Web Share API de arquivos: envia o .pdf diretamente!
      if (blob && typeof File === "function" && navigator.canShare && navigator.share) {
        try {
          const arquivoPdf = new File([blob], nomeArquivo, { type: "application/pdf" });
          if (navigator.canShare({ files: [arquivoPdf] })) {
            await navigator.share({
              files: [arquivoPdf],
              title: `Orçamento ${reg.numero} — BAP AUTOPARTS`,
              text: textoCurtoWhats(reg.numero, ""),
            });
            travarAcoes(false);
            status.className = "orc-status ok";
            status.textContent = `PDF ${nomeArquivo} pronto e compartilhado no WhatsApp.`;
            return;
          }
        } catch (err) {
          if (err && err.name === "AbortError") {
            travarAcoes(false);
            status.className = "orc-status";
            status.textContent = "Compartilhamento cancelado.";
            return;
          }
          // Outro erro de Web Share: segue para o fallback de download + link assinado no WhatsApp
        }
      }

      // 2) Computador / fallback sem Web Share de arquivos: baixa o PDF e abre WhatsApp com link assinado (7 dias)
      dispararDownloadPdf(nomeArquivo, blob, pdfUrl);
      const txtWhats = urlPublicaPdf
        ? textoCurtoWhats(reg.numero, urlPublicaPdf)
        : textoMensagemOrcamento(reg.numero, "");
      window.open("https://wa.me/?text=" + encodeURIComponent(txtWhats), "_blank", "noopener");
      travarAcoes(false);
      status.className = "orc-status ok";
      status.textContent = urlPublicaPdf
        ? `PDF ${nomeArquivo} baixado e WhatsApp aberto com o link direto (válido por 7 dias, sem login).`
        : `PDF ${nomeArquivo} baixado e WhatsApp aberto para envio.`;
    });

    d.querySelector("#orc-email").addEventListener("click", async () => {
      travarAcoes(true);
      const reg = EU ? await registrarNoServidor(status) : null;
      const urlPublicaPdf = reg ? await garantirLinkPdf(reg) : "";
      travarAcoes(false);
      const assunto = reg ? `Orçamento BAP AUTOPARTS — ${reg.numero}` : "Orçamento BAP AUTOPARTS";
      const corpo = textoMensagemOrcamento(reg && reg.numero, urlPublicaPdf);
      location.href = `mailto:?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`;
      if (reg) {
        status.className = "orc-status ok";
        status.textContent = `Orçamento ${reg.numero} pronto para envio por e-mail.`;
      }
    });

    if (focoSeletor) {
      const alvo = d.querySelector(focoSeletor) || d.querySelector("#orc-fechar");
      if (alvo) alvo.focus();
    }
  }

  function abrirModalOrcamento() {
    desenharModal();
    if (!DLG.open) DLG.showModal();
    const f = DLG.querySelector("#orc-whats:not([disabled])") || DLG.querySelector("#orc-fechar");
    if (f) f.focus();
  }

  // ---------- delegação global de cliques nos botões + Orçamento / − / + ----------
  document.addEventListener("click", (ev) => {
    const bAdd = ev.target.closest("[data-orc-add]");
    if (bAdd) { ev.preventDefault(); alterarQtd(bAdd.dataset.orcAdd, +1); return; }
    const bMais = ev.target.closest("[data-orc-mais]");
    if (bMais) { ev.preventDefault(); alterarQtd(bMais.dataset.orcMais, +1); return; }
    const bMenos = ev.target.closest("[data-orc-menos]");
    if (bMenos) { ev.preventDefault(); alterarQtd(bMenos.dataset.orcMenos, -1); }
  });

  // ---------- inicialização com a conta logada ----------
  if (window.BAPConta && window.BAPConta.eu) {
    PROMESSA_EU_HIST = window.BAPConta.eu.then((eu) => {
      EU = eu;
      redesenharFaixa();
      if (!eu) return null;
      const proprio = cnpjProprioDe(eu);
      if (eu.podeBuscarQualquerCnpj) {
        let salvo = "";
        try { salvo = normCnpj(sessionStorage.getItem(CHAVE_CNPJ) || ""); } catch (e) { /* noop */ }
        if (salvo) return consultarCnpj(salvo, true);
        if (proprio) return carregarMeuHistorico(true);
        return null;
      }
      if (proprio) return carregarMeuHistorico(true);
      return null;
    });
  }
  atualizarBarraFixa();

  window.BAPOrcamento = {
    registrarBuscadorProduto: (fn) => { BUSCAR_PROD = fn; },
    montarFaixaCnpj,
    temHistorico,
    jaComprou,
    seloHistoricoHtml,
    controleCartaoHtml,
    abrirModalOrcamento,
    abrirModalHistorico,
    atualizarBarraFixa,
    formatarCnpj,
    normCnpj,
  };
})();
