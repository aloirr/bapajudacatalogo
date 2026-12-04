/* Histórico por CNPJ e Orçamento em PDF/WhatsApp/e-mail (CAT-SIM aprovado, 03/12/2026).
   Regras fixas:
   - 100% SEM preço e SEM estoque em tela, texto, WhatsApp, e-mail e payload enviado ao servidor.
   - Isolamento CAT2 A: cliente comum consulta só o próprio CNPJ vinculado; vendedor/admin (podeBuscarQualquerCnpj)
     pode buscar qualquer CNPJ na faixa superior.
   - Botões sempre embaixo e juntos (ação principal à esquerda, destrutivo à direita). */
(function () {
  "use strict";
  const { esc, api } = window.BAP;
  const CHAVE_ORC = "bap-orcamento-v1";
  const CHAVE_CNPJ = "bap-cnpj-ativo";

  const normCod = (s) => String(s || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const soDigitos = (s) => String(s || "").replace(/\D/g, "");
  const normCnpj = (s) => { const d = soDigitos(s); return d.length === 14 ? d : ""; };
  const formatarCnpj = (s) => {
    const d = soDigitos(s).slice(0, 14);
    if (d.length <= 2) return d;
    if (d.length <= 5) return d.slice(0, 2) + "." + d.slice(2);
    if (d.length <= 8) return d.slice(0, 2) + "." + d.slice(2, 5) + "." + d.slice(5);
    if (d.length <= 12) return d.slice(0, 2) + "." + d.slice(2, 5) + "." + d.slice(5, 8) + "/" + d.slice(8);
    return d.slice(0, 2) + "." + d.slice(2, 5) + "." + d.slice(5, 8) + "/" + d.slice(8, 12) + "-" + d.slice(12);
  };
  const fmtDataCurta = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    return m ? `${m[3]}/${m[2]}` : "";
  };
  const fmtQtd = (q) => {
    const n = Number(q);
    if (!Number.isFinite(n)) return "";
    return Number.isInteger(n) ? String(n) : String(n).replace(".", ",");
  };
  const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  // ---------- estado ----------
  let EU = null;
  let HISTORICO = null; // { cnpj, cnpj_formatado, nome, encontrado, referencia, atualizado_em, itens, mapa: Map }
  let CARREGANDO_CNPJ = false;
  let ERRO_CNPJ = "";
  let AO_MUDAR_HIST = null; // callback da tela de busca para re-renderizar filtros e selos
  let BUSCAR_PROD = null;   // callback registrado pelo app.js para resolver produto por código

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
  function textoUltimaCompra(reg) {
    if (!reg) return "";
    const d = fmtDataCurta(reg.ultima_compra);
    const q = fmtQtd(reg.qtd_total);
    if (d && q) return `${d} (${q})`;
    if (d) return d;
    return q ? `${q} un.` : "";
  }
  function seloHistoricoHtml(cod) {
    const reg = jaComprou(cod);
    if (!reg) return "";
    const txt = textoUltimaCompra(reg);
    return `<span class="selo-compra">Últ. compra: ${esc(txt)}</span>`;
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
      const p = prodOpcional || (BUSCAR_PROD && BUSCAR_PROD(cod));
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
  }
  function removerItem(cod) {
    const i = idxItem(cod);
    if (i < 0) return;
    ORC.itens.splice(i, 1);
    salvarOrc();
    sincronizarControles(cod);
    atualizarBarraFixa();
  }
  function limparOrc() {
    const cods = ORC.itens.map((x) => x.codigo);
    ORC.itens = [];
    ORC.observacao = "";
    salvarOrc();
    cods.forEach(sincronizarControles);
    atualizarBarraFixa();
  }

  function sincronizarControles(cod) {
    const k = normCod(cod);
    document.querySelectorAll("[data-orc-slot]").forEach((slot) => {
      if (normCod(slot.dataset.orcSlot) !== k) return;
      slot.innerHTML = controleCartaoHtml(slot.dataset.orcSlot, slot.dataset.orcModal === "1");
    });
  }

  // ---------- histórico por CNPJ ----------
  async function consultarCnpj(cnpjRaw, silencioso) {
    const cnpj = normCnpj(cnpjRaw);
    if (cnpjRaw && !cnpj) {
      ERRO_CNPJ = "Digite um CNPJ válido com 14 números.";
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
      const mapa = new Map();
      for (const it of (r.dados.itens || [])) {
        if (it && it.codigo) mapa.set(normCod(it.codigo), it);
      }
      HISTORICO = Object.assign({}, r.dados, { mapa });
      if (EU && EU.podeBuscarQualquerCnpj && cnpj) {
        try { sessionStorage.setItem(CHAVE_CNPJ, cnpj); } catch (e) { /* noop */ }
      }
      if (!r.dados.encontrado && !silencioso) {
        ERRO_CNPJ = "Sem histórico de compras registrado para este CNPJ.";
      }
    } else if (r.status !== 404 && !silencioso) {
      ERRO_CNPJ = (r.dados && r.dados.erro) || "Não foi possível consultar o histórico agora.";
    }
    redesenharFaixa();
    if (AO_MUDAR_HIST) AO_MUDAR_HIST();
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
    if (!podeQualquer && !EU.cnpj) { FAIXA_EL.innerHTML = ""; FAIXA_EL.hidden = true; return; }
    FAIXA_EL.hidden = false;
    const cnpjAtual = (HISTORICO && HISTORICO.cnpj_formatado) || (EU.cnpj ? formatarCnpj(EU.cnpj) : "");
    const nomeCliente = (HISTORICO && HISTORICO.nome) || (!podeQualquer ? EU.empresa : "");
    const qtdHist = HISTORICO && HISTORICO.mapa ? HISTORICO.mapa.size : 0;
    const resumo = HISTORICO && HISTORICO.encontrado
      ? `<div class="cnpj-resumo"><b>${esc(nomeCliente || cnpjAtual)}</b><span>${pl(qtdHist, "item no histórico", "itens no histórico")}${HISTORICO.referencia ? " · Ref. " + esc(HISTORICO.referencia) : ""}</span></div>`
      : (!podeQualquer && cnpjAtual
        ? `<div class="cnpj-resumo"><b>${esc(nomeCliente)}</b><span>CNPJ ${esc(cnpjAtual)}${ERRO_CNPJ ? " · " + esc(ERRO_CNPJ) : ""}</span></div>`
        : (ERRO_CNPJ ? `<p class="cnpj-erro" role="status">${esc(ERRO_CNPJ)}</p>` : `<span class="cnpj-dica">Informe o CNPJ do cliente para destacar itens já comprados.</span>`));

    if (!podeQualquer) {
      FAIXA_EL.innerHTML = `<div class="faixa-cnpj faixa-cnpj-fixa" role="region" aria-label="Cliente identificado">${resumo}</div>`;
      return;
    }
    FAIXA_EL.innerHTML = `<form class="faixa-cnpj" id="form-cnpj" autocomplete="off" aria-label="Histórico por CNPJ">
      <div class="cnpj-controles">
        <label class="vh" for="campo-cnpj">CNPJ do cliente</label>
        <input id="campo-cnpj" type="text" inputmode="numeric" maxlength="18" placeholder="00.000.000/0000-00" value="${esc(cnpjAtual)}">
        <button type="submit" class="bt bt-claro bt-cnpj" ${CARREGANDO_CNPJ ? "disabled" : ""}>${CARREGANDO_CNPJ ? "Buscando…" : "Buscar CNPJ"}</button>
        ${HISTORICO ? '<button type="button" class="bt-texto bt-cnpj-limpar">Limpar</button>' : ""}
      </div>
      ${resumo}
    </form>`;
    const inp = FAIXA_EL.querySelector("#campo-cnpj");
    inp.addEventListener("input", () => { inp.value = formatarCnpj(inp.value); });
    FAIXA_EL.querySelector("#form-cnpj").addEventListener("submit", (ev) => {
      ev.preventDefault();
      consultarCnpj(inp.value, false);
    });
    const btLimpar = FAIXA_EL.querySelector(".bt-cnpj-limpar");
    if (btLimpar) btLimpar.addEventListener("click", limparCnpj);
  }

  function montarFaixaCnpj(el, aoMudar) {
    FAIXA_EL = el;
    AO_MUDAR_HIST = aoMudar || null;
    redesenharFaixa();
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
      // fecha menus Ações abertos fora do clique
      if (!ev.target.closest(".orc-menu-wrap")) {
        DLG.querySelectorAll(".orc-menu[open], .orc-menu:not([hidden])").forEach((m) => { m.hidden = true; });
        DLG.querySelectorAll(".orc-acoes-bt[aria-expanded='true']").forEach((b) => b.setAttribute("aria-expanded", "false"));
      }
    });
    document.body.appendChild(DLG);
    return DLG;
  }

  function dadosClienteAtual() {
    const cnpj = (HISTORICO && HISTORICO.cnpj) || (EU && EU.cnpj) || "";
    const nome = (HISTORICO && HISTORICO.nome) || (EU && !EU.podeBuscarQualquerCnpj ? EU.empresa : "") || "";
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
      return r.dados;
    }
    if (statusEl) {
      statusEl.className = "orc-status erro";
      statusEl.textContent = (r.dados && r.dados.erro) || "Não foi possível salvar o orçamento agora.";
    }
    return null;
  }

  function textoMensagemOrcamento(numero) {
    const cli = dadosClienteAtual();
    const linhas = [
      numero ? `Orçamento BAP AUTOPARTS — ${numero}` : "Orçamento BAP AUTOPARTS",
    ];
    if (cli.nome) linhas.push(`Cliente: ${cli.nome}`);
    if (cli.cnpj_formatado) linhas.push(`CNPJ: ${cli.cnpj_formatado}`);
    if (EU && EU.nome) linhas.push(`Solicitante: ${EU.nome}`);
    linhas.push("", "Itens solicitados (sem preço/estoque):");
    for (const it of ORC.itens) {
      linhas.push(`• ${it.codigo} — ${it.descricao} (Qtd: ${it.quantidade})`);
    }
    const t = totais();
    linhas.push("", `Total: ${pl(t.itens, "item", "itens")} · ${pl(t.unidades, "unidade", "unidades")}`);
    if (ORC.observacao.trim()) linhas.push("", `Observação: ${ORC.observacao.trim()}`);
    return linhas.join("\n");
  }

  function desenharModal() {
    const d = garantirModal();
    const cli = dadosClienteAtual();
    const linhasTabela = ORC.itens.map((it) => {
      const reg = jaComprou(it.codigo);
      const ult = reg ? textoUltimaCompra(reg) : "—";
      const c = esc(it.codigo);
      return `<tr data-orc-row="${c}">
        <td class="orc-td-cod"><b>${c}</b></td>
        <td class="orc-td-prod">${esc(it.descricao)}${ult !== "—" ? `<span class="orc-ult-cel"> · Últ. compra: ${esc(ult)}</span>` : ""}</td>
        <td class="orc-td-ult">${esc(ult)}</td>
        <td class="orc-td-qtd">
          <div class="orc-step" role="group" aria-label="Quantidade de ${c}">
            <button type="button" class="orc-step-bt" data-m-menos="${c}" aria-label="Diminuir ${c}">−</button>
            <span class="orc-step-qtd">${it.quantidade}</span>
            <button type="button" class="orc-step-bt" data-m-mais="${c}" aria-label="Aumentar ${c}">+</button>
          </div>
        </td>
        <td class="orc-td-acoes">
          <div class="orc-menu-wrap">
            <button type="button" class="bt bt-claro orc-acoes-bt" aria-expanded="false" aria-haspopup="menu">Ações ▾</button>
            <div class="orc-menu" role="menu" hidden>
              <button type="button" role="menuitem" class="orc-menu-perigo" data-m-rem="${c}">Remover item</button>
            </div>
          </div>
        </td>
      </tr>`;
    }).join("");

    const quadroCliente = (cli.nome || cli.cnpj_formatado || (EU && EU.nome)) ? `<dl class="orc-resumo-cli">
      <div><dt>Cliente</dt><dd>${esc(cli.nome || "Não informado")}</dd></div>
      <div><dt>CNPJ</dt><dd>${esc(cli.cnpj_formatado || "—")}</dd></div>
      <div><dt>Solicitante</dt><dd>${esc((EU && EU.nome) || "—")}</dd></div>
      <div><dt>Totais</dt><dd>${pl(totais().itens, "item", "itens")} · ${pl(totais().unidades, "un.", "un.")}</dd></div>
    </dl>` : "";

    d.innerHTML = `<div class="janela-barra">
        <h2 id="orc-dlg-tit">Orçamento</h2>
        <button type="button" class="janela-x" id="orc-fechar" aria-label="Fechar orçamento">✕</button>
      </div>
      <div class="janela-corpo orc-corpo">
        ${quadroCliente}
        ${ORC.itens.length ? `<table class="orc-tab">
          <thead><tr><th>Código BAP</th><th>Produto</th><th>Última compra</th><th>Quantidade</th><th>Ações</th></tr></thead>
          <tbody>${linhasTabela}</tbody>
        </table>
        <div class="campo orc-obs-campo">
          <label for="orc-obs">Observação para o vendedor</label>
          <textarea id="orc-obs" rows="2" maxlength="500" placeholder="Ex.: prazo, endereço de entrega ou observação do pedido (sem preço).">${esc(ORC.observacao)}</textarea>
        </div>` : `<div class="vazio"><b>Nenhum item no orçamento.</b>Adicione peças no catálogo pelo botão “+ Orçamento”.</div>`}
        <p id="orc-status" class="orc-status" role="status" aria-live="polite"></p>
      </div>
      <div class="prod-barra orc-barra-acoes" role="group" aria-label="Ações do orçamento">
        <div class="orc-acoes-esq">
          <button type="button" class="bt" id="orc-pdf" ${ORC.itens.length ? "" : "disabled"}>Salvar PDF</button>
          <button type="button" class="bt bt-claro" id="orc-whats" ${ORC.itens.length ? "" : "disabled"}>Enviar no WhatsApp</button>
          <button type="button" class="bt bt-claro" id="orc-email" ${ORC.itens.length ? "" : "disabled"}>Enviar por e-mail</button>
        </div>
        <button type="button" class="bt bt-perigo-claro" id="orc-limpar" ${ORC.itens.length ? "" : "disabled"}>Limpar</button>
      </div>`;

    const status = d.querySelector("#orc-status");
    d.querySelector("#orc-fechar").addEventListener("click", () => d.close());
    const obs = d.querySelector("#orc-obs");
    if (obs) {
      obs.addEventListener("input", () => {
        ORC.observacao = obs.value.slice(0, 500);
        salvarOrc();
      });
    }
    d.querySelectorAll("[data-m-menos]").forEach((b) => b.addEventListener("click", () => { alterarQtd(b.dataset.mMenos, -1); desenharModal(); }));
    d.querySelectorAll("[data-m-mais]").forEach((b) => b.addEventListener("click", () => { alterarQtd(b.dataset.mMais, +1); desenharModal(); }));
    d.querySelectorAll("[data-m-rem]").forEach((b) => b.addEventListener("click", () => { removerItem(b.dataset.mRem); desenharModal(); }));
    d.querySelectorAll(".orc-acoes-bt").forEach((b) => b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const menu = b.nextElementSibling;
      const abrir = menu.hidden;
      d.querySelectorAll(".orc-menu").forEach((m) => { m.hidden = true; });
      d.querySelectorAll(".orc-acoes-bt").forEach((x) => x.setAttribute("aria-expanded", "false"));
      menu.hidden = !abrir;
      b.setAttribute("aria-expanded", String(abrir));
    }));

    d.querySelector("#orc-limpar").addEventListener("click", () => {
      limparOrc();
      d.close();
      if (window.BAPConta && window.BAPConta.toast) window.BAPConta.toast("Orçamento limpo.");
    });

    d.querySelector("#orc-pdf").addEventListener("click", async (ev) => {
      const bt = ev.currentTarget;
      bt.disabled = true;
      status.className = "orc-status";
      status.textContent = "Gerando PDF do orçamento…";
      const reg = await registrarNoServidor(status);
      bt.disabled = false;
      if (!reg) return;
      const url = `/api/orcamentos/${encodeURIComponent(reg.numero)}/pdf`;
      const a = Object.assign(document.createElement("a"), { href: url, download: `${reg.numero}.pdf`, target: "_blank", rel: "noopener" });
      document.body.appendChild(a);
      a.click();
      a.remove();
      status.className = "orc-status ok";
      status.textContent = `Orçamento ${reg.numero} gerado em PDF (sem preço e sem estoque).`;
    });

    d.querySelector("#orc-whats").addEventListener("click", async (ev) => {
      const bt = ev.currentTarget;
      bt.disabled = true;
      const reg = EU ? await registrarNoServidor(status) : null;
      bt.disabled = false;
      const txt = textoMensagemOrcamento(reg && reg.numero);
      window.open("https://wa.me/?text=" + encodeURIComponent(txt), "_blank", "noopener");
      if (reg) {
        status.className = "orc-status ok";
        status.textContent = `Orçamento ${reg.numero} pronto para envio no WhatsApp.`;
      }
    });

    d.querySelector("#orc-email").addEventListener("click", async (ev) => {
      const bt = ev.currentTarget;
      bt.disabled = true;
      const reg = EU ? await registrarNoServidor(status) : null;
      bt.disabled = false;
      const assunto = reg ? `Orçamento BAP AUTOPARTS — ${reg.numero}` : "Orçamento BAP AUTOPARTS";
      const corpo = textoMensagemOrcamento(reg && reg.numero);
      location.href = `mailto:?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`;
      if (reg) {
        status.className = "orc-status ok";
        status.textContent = `Orçamento ${reg.numero} pronto para envio por e-mail.`;
      }
    });
  }

  function abrirModalOrcamento() {
    desenharModal();
    if (!DLG.open) DLG.showModal();
    const f = DLG.querySelector("#orc-pdf:not([disabled])") || DLG.querySelector("#orc-fechar");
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
    window.BAPConta.eu.then((eu) => {
      EU = eu;
      redesenharFaixa();
      if (!eu) return;
      if (!eu.podeBuscarQualquerCnpj && eu.cnpj) {
        consultarCnpj(eu.cnpj, true);
      } else if (eu.podeBuscarQualquerCnpj) {
        try {
          const salvo = normCnpj(sessionStorage.getItem(CHAVE_CNPJ) || "");
          if (salvo) consultarCnpj(salvo, true);
        } catch (e) { /* noop */ }
      }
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
    atualizarBarraFixa,
    formatarCnpj,
    normCnpj,
  };
})();
