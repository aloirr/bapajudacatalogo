/* T-0057 · Aba Upload de dados (/admin/dados). Só o admin acessa (servidor retorna 404 para demais perfis). */
(function () {
  "use strict";
  const { esc, api } = window.BAP;
  const BASES = ["estoque", "historico", "produtos"];
  const NOMES = {
    estoque: "Estoque e Preços",
    historico: "Histórico de clientes",
    produtos: "Base de Produtos",
  };
  const PADROES = {
    estoque: "ESTOQUE_BAP.xlsx",
    historico: "BASE_CLIENTE.xlsx",
    produtos: "BASE_BAP_UNIFICADA_PRODUTOS_BAP.xlsx",
  };
  const LIMITE_BYTES = 50 * 1024 * 1024;

  const alerta = document.getElementById("dados-alerta");
  const grade = document.querySelector(".dados-grade");
  const blocoHist = document.getElementById("dados-bloco-hist");
  const barraRodape = document.getElementById("dados-barra-rodape");
  const btAplicar = document.getElementById("bt-aplicar");
  const btLimpar = document.getElementById("bt-limpar");
  const tbody = document.getElementById("dados-hist-tbody");
  const dlg = document.getElementById("dlg-restaurar");
  const dlgTxt = document.getElementById("dlg-restaurar-txt");
  const btConfRestaurar = document.getElementById("bt-confirmar-restaurar");
  const btCancRestaurar = document.getElementById("bt-cancelar-restaurar");
  const btFecharRestaurar = document.getElementById("bt-fechar-restaurar");

  const selecionados = { estoque: null, historico: null, produtos: null };
  const errosMsg = { estoque: "", historico: "", produtos: "" };
  let enviando = false;
  let restaurando = false;
  let bloqueadoAcesso = false;
  let alvoRestaurar = null;
  let gatilhoRestaurar = null;

  function fmtNum(n) {
    return Number.isFinite(n) ? Number(n).toLocaleString("pt-BR") : "—";
  }

  function fmtTam(bytes) {
    if (bytes < 1048576) return Math.max(1, Math.round(bytes / 1024)) + " KB";
    return (bytes / 1048576).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " MB";
  }

  function fmtManaus(valor) {
    if (!valor) return "—";
    if (/^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}$/.test(valor)) return valor;
    const d = new Date(valor);
    if (Number.isNaN(d.getTime())) return String(valor);
    const partes = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Manaus",
      day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(d);
    const get = (t) => (partes.find((p) => p.type === t) || {}).value || "";
    return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
  }

  function mostrarAlerta(tipo, msg) {
    if (!msg) {
      alerta.hidden = true;
      alerta.textContent = "";
      alerta.className = "dados-alerta";
      alerta.setAttribute("role", "status");
      alerta.setAttribute("aria-live", "polite");
      return;
    }
    alerta.className = `dados-alerta ${tipo}`;
    alerta.setAttribute("role", tipo === "erro" ? "alert" : "status");
    alerta.setAttribute("aria-live", tipo === "erro" ? "assertive" : "polite");
    alerta.textContent = msg;
    alerta.hidden = false;
  }

  function atualizarAlertaDeErrosLocais() {
    const pendentes = BASES.map((b) => errosMsg[b]).filter(Boolean);
    if (pendentes.length) mostrarAlerta("erro", pendentes.join(" "));
    else mostrarAlerta("", "");
  }

  function bloquearSemPermissao(msg) {
    bloqueadoAcesso = true;
    if (grade) grade.hidden = true;
    if (blocoHist) blocoHist.hidden = true;
    if (barraRodape) barraRodape.hidden = true;
    for (const b of BASES) {
      const inp = document.getElementById("in-" + b);
      if (inp) inp.disabled = true;
    }
    mostrarAlerta("erro", msg || "Acesso restrito a administradores.");
  }

  function estoqueDesatualizado(pos) {
    if (!pos || !pos.data) return true;
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(pos.data);
    if (!m) return false;
    const dt = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 16, 0, 0));
    return (Date.now() - dt.getTime()) > 2 * 24 * 3600 * 1000;
  }

  function renderStatus(st) {
    if (!st) return;
    // Estoque e Preços
    const seloEst = document.getElementById("selo-estoque");
    const posEst = document.getElementById("pos-estoque");
    const qtdEst = document.getElementById("qtd-estoque");
    if (st.estoque && st.estoque.disponivel) {
      const p = st.estoque.posicao;
      posEst.textContent = p && p.data ? `${p.data}${p.hora ? " " + p.hora : ""}` : fmtManaus(st.estoque.atualizado_em);
      qtdEst.textContent = fmtNum(st.estoque.linhas);
      const venc = estoqueDesatualizado(p);
      seloEst.className = `dados-selo ${venc ? "dados-selo-alerta" : "dados-selo-ok"}`;
      seloEst.textContent = venc ? "Desatualizado" : "Atualizado";
    } else {
      posEst.textContent = "—";
      qtdEst.textContent = "0";
      seloEst.className = "dados-selo dados-selo-neutro";
      seloEst.textContent = "Sem carga";
    }

    // Histórico de clientes
    const seloHist = document.getElementById("selo-historico");
    document.getElementById("pos-historico").textContent = fmtManaus(st.historico && st.historico.atualizado_em);
    document.getElementById("qtd-historico").textContent = fmtNum(st.historico ? st.historico.clientes : 0);
    seloHist.className = `dados-selo ${st.historico && st.historico.disponivel ? "dados-selo-ok" : "dados-selo-neutro"}`;
    seloHist.textContent = st.historico && st.historico.disponivel ? "Ativo" : "Sem carga";

    // Base de Produtos
    const seloProd = document.getElementById("selo-produtos");
    document.getElementById("pos-produtos").textContent = fmtManaus(st.produtos && st.produtos.atualizado_em);
    document.getElementById("qtd-produtos").textContent = fmtNum(st.produtos ? st.produtos.total : 0);
    seloProd.className = `dados-selo ${st.produtos && st.produtos.disponivel ? "dados-selo-ok" : "dados-selo-neutro"}`;
    seloProd.textContent = st.produtos && st.produtos.disponivel ? "Ativo" : "Sem carga";

    // Tabela Versões anteriores (mesma ordem dos cartões)
    tbody.innerHTML = BASES.map((b) => {
      const ant = st[b] && st[b].anterior;
      const salva = ant ? fmtManaus(ant.salva_em) : "—";
      const resp = ant && ant.responsavel ? ant.responsavel : "—";
      const acao = ant
        ? `<button type="button" class="dados-link" data-restaurar="${b}" data-quando="${esc(salva)}">Restaurar</button>`
        : `<span class="dados-sem-acao">—</span>`;
      return `<tr>
        <td data-rot="Base"><b>${esc(NOMES[b])}</b></td>
        <td data-rot="Salva em" class="dados-num">${esc(salva)}</td>
        <td data-rot="Responsável">${esc(resp)}</td>
        <td data-rot="Ação">${acao}</td>
      </tr>`;
    }).join("");
  }

  function renderSelecao() {
    let validos = 0;
    let algum = false;
    for (const b of BASES) {
      const dz = document.getElementById("dz-" + b);
      const tit = document.querySelector("#tit-" + b + " span");
      const sub = document.getElementById("sub-" + b);
      const rod = document.getElementById("rod-" + b);
      const arq = selecionados[b];
      dz.classList.remove("pronto", "invalido");
      if (!arq) {
        tit.textContent = PADROES[b];
        sub.className = "dados-sub";
        sub.textContent = "Arraste ou clique para selecionar";
        rod.hidden = true;
      } else {
        algum = true;
        tit.textContent = arq.name;
        rod.hidden = false;
        if (errosMsg[b]) {
          dz.classList.add("invalido");
          sub.className = "dados-sub erro-txt";
          sub.textContent = fmtTam(arq.size);
        } else {
          validos++;
          dz.classList.add("pronto");
          sub.className = "dados-sub pronto-txt";
          sub.textContent = `${fmtTam(arq.size)} · Pronto`;
        }
      }
    }
    btAplicar.disabled = enviando || bloqueadoAcesso || validos === 0;
    btAplicar.textContent = enviando
      ? "Aplicando…"
      : validos > 0 ? `Validar e aplicar (${validos})` : "Validar e aplicar";
    btLimpar.disabled = enviando || bloqueadoAcesso || !algum;
  }

  function escolherArquivo(base, file) {
    if (!file || bloqueadoAcesso) return;
    errosMsg[base] = "";
    selecionados[base] = file;
    if (!/\.xlsx$/i.test(file.name)) {
      errosMsg[base] = `${NOMES[base]} bloqueado: selecione uma planilha .xlsx válida.`;
    } else if (file.size > LIMITE_BYTES) {
      errosMsg[base] = `${NOMES[base]} bloqueado: arquivo acima do limite de 50 MB.`;
    }
    atualizarAlertaDeErrosLocais();
    renderSelecao();
  }

  async function carregar() {
    const r = await api("GET", "/api/admin/dados");
    if (r.status === 200 && r.dados) {
      renderStatus(r.dados);
    } else if (r.status === 403 || r.status === 404) {
      bloquearSemPermissao("Acesso restrito a administradores.");
    } else if (r.status !== 401) {
      mostrarAlerta("erro", (r.dados && r.dados.erro) || "Não foi possível carregar o status das bases.");
    }
  }

  function juntarNomes(lista) {
    return lista.length > 1 ? `${lista.slice(0, -1).join(", ")} e ${lista.at(-1)}` : lista[0];
  }

  async function aplicarSelecionados() {
    const fila = BASES.filter((b) => selecionados[b] && !errosMsg[b]);
    if (!fila.length || enviando || bloqueadoAcesso) return;
    enviando = true;
    mostrarAlerta("", "");
    renderSelecao();

    const atualizados = [];
    const falhas = [];

    for (const b of fila) {
      try {
        const resp = await fetch(`/api/admin/dados/${b}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/octet-stream" },
          body: selecionados[b],
        });
        if (resp.status === 401) {
          location.replace(`/entrar?expirou=1&volta=${encodeURIComponent(location.pathname)}`);
          return;
        }
        let dados = null;
        try { dados = await resp.json(); } catch { /* ignore */ }
        if (resp.ok) {
          atualizados.push(NOMES[b]);
          selecionados[b] = null;
          errosMsg[b] = "";
          document.getElementById("in-" + b).value = "";
        } else {
          const msg = (dados && dados.erro) || `Não foi possível atualizar ${NOMES[b]}.`;
          errosMsg[b] = msg;
          falhas.push(`${NOMES[b]}: ${msg}`);
        }
      } catch {
        const msg = `Falha de conexão ao enviar ${NOMES[b]}. Tente novamente.`;
        errosMsg[b] = msg;
        falhas.push(msg);
      }
    }

    enviando = false;
    await carregar();
    renderSelecao();

    if (falhas.length && atualizados.length) {
      mostrarAlerta("erro", `Atualizado: ${juntarNomes(atualizados)}. Falha em ${falhas.join(" | ")}`);
    } else if (falhas.length) {
      mostrarAlerta("erro", falhas.join(" | "));
    } else if (atualizados.length) {
      const lista = juntarNomes(atualizados);
      mostrarAlerta("ok", `${lista} ${atualizados.length > 1 ? "atualizados" : "atualizado"}.`);
    }
  }

  function limparSelecao() {
    for (const b of BASES) {
      selecionados[b] = null;
      errosMsg[b] = "";
      document.getElementById("in-" + b).value = "";
    }
    mostrarAlerta("", "");
    renderSelecao();
  }

  // Eventos dos inputs e drag-and-drop
  for (const b of BASES) {
    const inp = document.getElementById("in-" + b);
    const dz = document.getElementById("dz-" + b);
    inp.addEventListener("change", () => {
      if (inp.files && inp.files[0]) escolherArquivo(b, inp.files[0]);
    });
    dz.addEventListener("dragover", (e) => { e.preventDefault(); if (!bloqueadoAcesso) dz.classList.add("arrastando"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("arrastando"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("arrastando");
      if (bloqueadoAcesso) return;
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) escolherArquivo(b, f);
    });
  }

  document.addEventListener("click", (e) => {
    const rem = e.target.closest("[data-remover]");
    if (rem) {
      const b = rem.getAttribute("data-remover");
      selecionados[b] = null;
      errosMsg[b] = "";
      document.getElementById("in-" + b).value = "";
      atualizarAlertaDeErrosLocais();
      renderSelecao();
      return;
    }
    const rest = e.target.closest("[data-restaurar]");
    if (rest && !bloqueadoAcesso) {
      alvoRestaurar = rest.getAttribute("data-restaurar");
      gatilhoRestaurar = rest;
      const quando = rest.getAttribute("data-quando") || "";
      dlgTxt.textContent = `Restaurar "${NOMES[alvoRestaurar]}" para a versão de ${quando}?`;
      dlg.showModal();
    }
  });

  btAplicar.addEventListener("click", aplicarSelecionados);
  btLimpar.addEventListener("click", limparSelecao);

  const fecharDialogo = () => { if (!restaurando) dlg.close(); };
  btCancRestaurar.addEventListener("click", fecharDialogo);
  if (btFecharRestaurar) btFecharRestaurar.addEventListener("click", fecharDialogo);
  dlg.addEventListener("cancel", (e) => { if (restaurando) e.preventDefault(); });
  dlg.addEventListener("close", () => {
    if (gatilhoRestaurar && typeof gatilhoRestaurar.focus === "function") gatilhoRestaurar.focus();
  });
  btConfRestaurar.addEventListener("click", async () => {
    if (!alvoRestaurar || restaurando) return;
    restaurando = true;
    btConfRestaurar.disabled = true;
    btCancRestaurar.disabled = true;
    if (btFecharRestaurar) btFecharRestaurar.disabled = true;
    btConfRestaurar.textContent = "Restaurando…";
    const base = alvoRestaurar;
    const r = await api("POST", `/api/admin/dados/${base}/restaurar`);
    restaurando = false;
    btConfRestaurar.disabled = false;
    btCancRestaurar.disabled = false;
    if (btFecharRestaurar) btFecharRestaurar.disabled = false;
    btConfRestaurar.textContent = "Restaurar agora";
    dlg.close();
    if (r.status === 200) {
      await carregar();
      mostrarAlerta("ok", `Versão anterior de ${NOMES[base]} restaurada.`);
    } else if (r.status !== 401) {
      mostrarAlerta("erro", (r.dados && r.dados.erro) || `Não foi possível restaurar ${NOMES[base]}.`);
    }
  });

  renderSelecao();
  carregar();
})();
