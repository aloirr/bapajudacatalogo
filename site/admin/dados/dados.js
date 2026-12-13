/* T-0057 / T-0058 · Aba Upload de dados (/admin/dados). Só o admin acessa (servidor retorna 404 para demais perfis). */
(function () {
  "use strict";
  const { esc, api } = window.BAP;
  const BASES = ["estoque", "historico", "produtos", "fotos"];
  const NOMES = {
    estoque: "Estoque e Preços",
    historico: "Histórico de clientes",
    produtos: "Base de Produtos",
    fotos: "Fotos dos produtos",
  };
  const PADROES = {
    estoque: "ESTOQUE_BAP.xlsx",
    historico: "BASE_CLIENTE.xlsx",
    produtos: "BASE_PRODUTOS.xlsx",
    fotos: "FOTOS_PRODUTOS.zip",
  };
  const SUB_PADRAO = {
    estoque: "Arraste ou clique para selecionar",
    historico: "Arraste ou clique para selecionar",
    produtos: "Arraste ou clique para selecionar",
    fotos: "Arraste ou clique · código BAP",
  };
  const LIMITE_BYTES = 50 * 1024 * 1024;
  const LOTE_MAX_ITENS = 12;
  const LOTE_MAX_BYTES = 2.5 * 1024 * 1024;
  const PARTE_ZIP_BYTES = 4 * 1024 * 1024;
  const FOTO_MAX_DIM = 1200;
  const FOTO_QUALIDADE = 0.84;
  const FOTO_QUALIDADE_WEBP = 0.80;
  const FOTO_QUALIDADE_FALLBACK = 0.72;
  const FOTO_MAX_BYTES = 10 * 1024 * 1024;
  const EXTS_FOTO = new Set([".jpg", ".jpeg", ".png", ".webp"]);
  const META_LIXO = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

  const alerta = document.getElementById("dados-alerta");
  const grade = document.querySelector(".dados-grade");
  const blocoHist = document.getElementById("dados-bloco-hist");
  const barraRodape = document.getElementById("dados-barra-rodape");
  const btAplicar = document.getElementById("bt-aplicar");
  const btLimpar = document.getElementById("bt-limpar");
  const btCsv = document.getElementById("bt-baixar-nao-encontrados");
  const tbody = document.getElementById("dados-hist-tbody");
  const progWrap = document.getElementById("prog-fotos");
  const progTrilha = document.getElementById("prog-trilha");
  const progBarra = document.getElementById("prog-barra");
  const progTxt = document.getElementById("prog-txt");
  const dlg = document.getElementById("dlg-restaurar");
  const dlgTxt = document.getElementById("dlg-restaurar-txt");
  const btConfRestaurar = document.getElementById("bt-confirmar-restaurar");
  const btCancRestaurar = document.getElementById("bt-cancelar-restaurar");
  const btFecharRestaurar = document.getElementById("bt-fechar-restaurar");

  const selecionados = { estoque: null, historico: null, produtos: null, fotos: null };
  const errosMsg = { estoque: "", historico: "", produtos: "", fotos: "" };
  let fotosDir = null;
  let ultimoStatus = null;
  let enviando = false;
  let enviandoFotos = false;
  let restaurando = false;
  let bloqueadoAcesso = false;
  let canceladoPeloUsuario = false;
  let abortAtual = null;
  let sessaoFotosAtiva = null;
  let urlCsvAtual = null;
  let alvoRestaurar = null;
  let gatilhoRestaurar = null;

  function fmtNum(n) {
    return Number.isFinite(n) ? Number(n).toLocaleString("pt-BR") : "—";
  }

  function fmtTam(bytes) {
    if (bytes >= 1073741824) {
      return (bytes / 1073741824).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " GB";
    }
    if (bytes >= 1048576) {
      return (bytes / 1048576).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " MB";
    }
    return Math.max(1, Math.round(bytes / 1024)) + " KB";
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

  function limparCsvNaoEncontrados() {
    if (urlCsvAtual) {
      URL.revokeObjectURL(urlCsvAtual);
      urlCsvAtual = null;
    }
    if (btCsv) {
      btCsv.hidden = true;
      btCsv.setAttribute("href", "#");
    }
  }

  function escaparCelulaCsv(valor) {
    const s = String(valor ?? "");
    const seguro = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${seguro.replace(/"/g, '""')}"`;
  }

  function configurarCsvNaoEncontrados(codigos) {
    limparCsvNaoEncontrados();
    if (!btCsv || !Array.isArray(codigos) || codigos.length === 0) return;
    const linhas = ["codigo_bap", ...codigos.map(escaparCelulaCsv)];
    const blob = new Blob(["\uFEFF" + linhas.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    urlCsvAtual = URL.createObjectURL(blob);
    btCsv.href = urlCsvAtual;
    btCsv.hidden = false;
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

  function atualizarProgressoFotos(pct, texto) {
    if (!progWrap) return;
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    progWrap.hidden = false;
    progTrilha.setAttribute("aria-valuenow", String(p));
    progBarra.style.width = `${p}%`;
    progTxt.textContent = texto;
  }

  function ocultarProgressoFotos() {
    if (!progWrap) return;
    progWrap.hidden = true;
    progTrilha.setAttribute("aria-valuenow", "0");
    progBarra.style.width = "0%";
    progTxt.textContent = "";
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

  function atualizarSeloFotos() {
    const seloFotos = document.getElementById("selo-fotos");
    if (!seloFotos) return;
    if (enviandoFotos) {
      seloFotos.className = "dados-selo dados-selo-neutro";
      seloFotos.textContent = "Enviando";
      return;
    }
    if (selecionados.fotos && !errosMsg.fotos) {
      seloFotos.className = "dados-selo dados-selo-neutro";
      seloFotos.textContent = "Selecionado";
      return;
    }
    const disp = ultimoStatus && ultimoStatus.fotos && ultimoStatus.fotos.disponivel;
    seloFotos.className = `dados-selo ${disp ? "dados-selo-ok" : "dados-selo-neutro"}`;
    seloFotos.textContent = disp ? "Ativo" : "Sem carga";
  }

  function renderStatus(st) {
    if (!st) return;
    ultimoStatus = st;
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

    // Fotos dos produtos
    const f = st.fotos || {};
    document.getElementById("pos-fotos").textContent = fmtManaus(f.atualizado_em);
    const totalProd = Number.isFinite(f.total_produtos) ? f.total_produtos : (st.produtos ? st.produtos.total : 0);
    document.getElementById("qtd-fotos").textContent = `${fmtNum(f.com_foto || 0)} / ${fmtNum(totalProd || 0)}`;
    atualizarSeloFotos();

    // Tabela Versões anteriores (mesma ordem dos 4 cartões)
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
      const inp = document.getElementById("in-" + b);
      const tit = document.querySelector("#tit-" + b + " span");
      const ext = document.getElementById("ext-" + b);
      const sub = document.getElementById("sub-" + b);
      const arq = selecionados[b];
      dz.classList.remove("pronto", "invalido", "bloqueado");
      if (inp) inp.disabled = bloqueadoAcesso || enviando;
      if (enviando) dz.classList.add("bloqueado");
      if (!arq) {
        tit.textContent = PADROES[b];
        if (ext) ext.hidden = false;
        sub.className = "dados-sub";
        sub.textContent = SUB_PADRAO[b];
      } else {
        algum = true;
        tit.textContent = arq.name;
        if (ext) ext.hidden = true;
        if (errosMsg[b]) {
          dz.classList.add("invalido");
          sub.className = "dados-sub erro-txt";
          sub.textContent = fmtTam(arq.size);
        } else {
          validos++;
          dz.classList.add("pronto");
          sub.className = "dados-sub pronto-txt";
          if (b === "fotos") {
            if (enviandoFotos) {
              sub.textContent = fmtTam(arq.size);
            } else if (fotosDir && Number.isFinite(fotosDir.totalImagens)) {
              const rot = fotosDir.totalImagens === 1 ? "imagem" : "imagens";
              sub.textContent = `${fmtTam(arq.size)} · ${fmtNum(fotosDir.totalImagens)} ${rot}`;
            } else {
              sub.textContent = fmtTam(arq.size);
            }
          } else {
            sub.textContent = `${fmtTam(arq.size)} · Pronto`;
          }
        }
      }
    }
    atualizarSeloFotos();

    btAplicar.disabled = enviando || bloqueadoAcesso || validos === 0;
    btAplicar.textContent = enviando
      ? (enviandoFotos ? "Validar e aplicar" : "Aplicando…")
      : validos > 1 ? `Validar e aplicar (${validos})` : "Validar e aplicar";

    if (enviandoFotos) {
      if (btCsv) btCsv.hidden = true;
      btLimpar.hidden = false;
      btLimpar.className = "bt bt-perigo-claro";
      btLimpar.textContent = "Cancelar envio";
      btLimpar.disabled = false;
    } else {
      const temCsv = btCsv && !btCsv.hidden && !algum;
      btLimpar.className = "bt bt-neutro";
      btLimpar.textContent = "Limpar seleção";
      btLimpar.hidden = Boolean(temCsv);
      btLimpar.disabled = enviando || bloqueadoAcesso || !algum;
    }
  }

  // ===== Leitor ZIP nativo via Blob.slice (suporta ZIP padrão e ZIP64 de qualquer tamanho) =====
  function analisarNomeEntradaZip(nome) {
    if (typeof nome !== "string" || !nome || nome.indexOf("\0") >= 0) return "zip_slip";
    if (nome.startsWith("/") || nome.startsWith("\\") || /^[a-zA-Z]:/.test(nome)) return "zip_slip";
    const partes = nome.split(/[\\/]+/);
    if (partes.some((p) => p === "..")) return "zip_slip";
    if (nome.endsWith("/") || nome.endsWith("\\")) return "ignorar";
    if (partes.some((p) => p.toUpperCase() === "__MACOSX")) return "ignorar";
    const base = (partes[partes.length - 1] || "").trim();
    if (!base || base.startsWith("._") || META_LIXO.has(base.toLowerCase())) return "ignorar";
    const dot = base.lastIndexOf(".");
    const ext = dot > 0 ? base.slice(dot).toLowerCase() : "";
    if (!EXTS_FOTO.has(ext)) return "ignorar";
    return "foto";
  }

  function suportaDeflateRaw() {
    if (typeof DecompressionStream !== "function") return false;
    try {
      new DecompressionStream("deflate-raw");
      return true;
    } catch {
      return false;
    }
  }

  function lerUint64LE(dv, off) {
    const lo = dv.getUint32(off, true);
    const hi = dv.getUint32(off + 4, true);
    return hi * 4294967296 + lo;
  }

  async function lerDiretorioZip(file) {
    const tamArq = file.size;
    if (tamArq < 22) return { ok: false, erro: "Arquivo .zip inválido ou corrompido." };
    const tamCauda = Math.min(tamArq, 65557);
    const caudaBuf = await file.slice(tamArq - tamCauda, tamArq).arrayBuffer();
    const cauda = new DataView(caudaBuf);

    let eocdPos = -1;
    for (let i = caudaBuf.byteLength - 22; i >= 0; i--) {
      if (cauda.getUint32(i, true) === 0x06054b50) {
        const tamCom = cauda.getUint16(i + 20, true);
        if (i + 22 + tamCom === caudaBuf.byteLength) { eocdPos = i; break; }
      }
    }
    if (eocdPos < 0) return { ok: false, erro: "Arquivo .zip inválido ou corrompido." };

    let totalEntradas = cauda.getUint16(eocdPos + 10, true);
    let cdTam = cauda.getUint32(eocdPos + 12, true);
    let cdOff = cauda.getUint32(eocdPos + 16, true);

    if (totalEntradas === 0xffff || cdTam === 0xffffffff || cdOff === 0xffffffff) {
      const locRel = eocdPos - 20;
      if (locRel < 0 || cauda.getUint32(locRel, true) !== 0x07064b50) {
        return { ok: false, erro: "Arquivo .zip inválido ou corrompido." };
      }
      const z64Off = lerUint64LE(cauda, locRel + 8);
      if (!Number.isSafeInteger(z64Off) || z64Off < 0 || z64Off + 56 > tamArq) {
        return { ok: false, erro: "Arquivo .zip inválido ou corrompido." };
      }
      const z64Buf = await file.slice(z64Off, z64Off + 56).arrayBuffer();
      const z64 = new DataView(z64Buf);
      if (z64Buf.byteLength < 56 || z64.getUint32(0, true) !== 0x06064b50) {
        return { ok: false, erro: "Arquivo .zip inválido ou corrompido." };
      }
      totalEntradas = lerUint64LE(z64, 32);
      cdTam = lerUint64LE(z64, 40);
      cdOff = lerUint64LE(z64, 48);
    }

    if (!Number.isSafeInteger(cdOff) || !Number.isSafeInteger(cdTam) || cdOff < 0 || cdTam <= 0 || cdOff + cdTam > tamArq) {
      return { ok: false, erro: "Arquivo .zip inválido ou corrompido." };
    }
    if (cdTam > 32 * 1024 * 1024) {
      return { ok: true, entradas: null, totalImagens: null, usarFallbackBruto: true };
    }

    const cdBuf = await file.slice(cdOff, cdOff + cdTam).arrayBuffer();
    const cd = new DataView(cdBuf);
    const cdBytes = new Uint8Array(cdBuf);
    const dec = new TextDecoder("utf-8", { fatal: false });
    const entradas = [];
    let ptr = 0;
    let processadas = 0;
    let suportaBrowser = suportaDeflateRaw();

    while (ptr + 46 <= cdBuf.byteLength && processadas < totalEntradas) {
      if (cd.getUint32(ptr, true) !== 0x02014b50) {
        return { ok: false, erro: "Arquivo .zip inválido ou corrompido." };
      }
      const metodo = cd.getUint16(ptr + 10, true);
      let tamComp = cd.getUint32(ptr + 20, true);
      let tamReal = cd.getUint32(ptr + 24, true);
      const tamNome = cd.getUint16(ptr + 28, true);
      const tamExtra = cd.getUint16(ptr + 30, true);
      const tamCom = cd.getUint16(ptr + 32, true);
      let offLocal = cd.getUint32(ptr + 42, true);

      const fim = ptr + 46 + tamNome + tamExtra + tamCom;
      if (fim > cdBuf.byteLength) return { ok: false, erro: "Arquivo .zip inválido ou corrompido." };

      const nome = dec.decode(cdBytes.subarray(ptr + 46, ptr + 46 + tamNome));

      if (tamReal === 0xffffffff || tamComp === 0xffffffff || offLocal === 0xffffffff) {
        let ep = ptr + 46 + tamNome;
        const epFim = ep + tamExtra;
        while (ep + 4 <= epFim) {
          const hid = cd.getUint16(ep, true);
          const hsz = cd.getUint16(ep + 2, true);
          if (ep + 4 + hsz > epFim) break;
          if (hid === 0x0001) {
            let zp = ep + 4;
            if (tamReal === 0xffffffff && zp + 8 <= ep + 4 + hsz) { tamReal = lerUint64LE(cd, zp); zp += 8; }
            if (tamComp === 0xffffffff && zp + 8 <= ep + 4 + hsz) { tamComp = lerUint64LE(cd, zp); zp += 8; }
            if (offLocal === 0xffffffff && zp + 8 <= ep + 4 + hsz) { offLocal = lerUint64LE(cd, zp); zp += 8; }
            break;
          }
          ep += 4 + hsz;
        }
      }

      ptr = fim;
      processadas++;

      const acao = analisarNomeEntradaZip(nome);
      if (acao === "zip_slip") {
        return { ok: false, erro: "Arquivo .zip bloqueado: caminho inválido." };
      }
      if (acao !== "foto") continue;
      if (metodo !== 0 && metodo !== 8) suportaBrowser = false;
      entradas.push({ nome, metodo, tamComp, tamReal, offLocal });
    }

    if (entradas.length === 0) {
      return { ok: false, erro: "Nenhuma imagem JPG, PNG ou WebP encontrada no arquivo .zip." };
    }
    return { ok: true, entradas, totalImagens: entradas.length, usarFallbackBruto: !suportaBrowser };
  }

  async function descomprimirEntradaZip(file, entrada) {
    const teto = FOTO_MAX_BYTES * 4;
    if (entrada.tamReal > teto || entrada.tamComp > teto) {
      throw new Error("foto_grande");
    }
    const lfhBuf = await file.slice(entrada.offLocal, entrada.offLocal + 30).arrayBuffer();
    if (lfhBuf.byteLength < 30) throw new Error("zip");
    const lfh = new DataView(lfhBuf);
    if (lfh.getUint32(0, true) !== 0x04034b50) throw new Error("zip");
    const lfhNome = lfh.getUint16(26, true);
    const lfhExtra = lfh.getUint16(28, true);
    const offDados = entrada.offLocal + 30 + lfhNome + lfhExtra;
    const fatia = file.slice(offDados, offDados + entrada.tamComp);
    if (entrada.metodo === 0) {
      return new Uint8Array(await fatia.arrayBuffer());
    }
    const ds = new DecompressionStream("deflate-raw");
    const reader = fatia.stream().pipeThrough(ds).getReader();
    const partes = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > teto) {
          await reader.cancel().catch(() => {});
          throw new Error("zip_bomb");
        }
        partes.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const saida = new Uint8Array(totalBytes);
    let pos = 0;
    for (const p of partes) {
      saida.set(p, pos);
      pos += p.byteLength;
    }
    return saida;
  }

  function mimeDeBytes(bytes) {
    if (bytes.length < 12) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
    return null;
  }

  async function exportarCanvas(canvas, mime, qualidade) {
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, qualidade));
      if (!blob) return null;
      const buf = new Uint8Array(await blob.arrayBuffer());
      return mimeDeBytes(buf) ? buf : null;
    } catch {
      return null;
    }
  }

  // Otimiza automaticamente fotos grandes (redimensiona até 1200 px e comprime em JPEG 84%;
  // quando > 1200 px não reduzir em JPEG 84%, tenta WebP 80% e JPEG 72% ficando com o menor válido).
  async function otimizarImagemBytes(bytes, mime) {
    if (typeof createImageBitmap !== "function") return bytes;
    // Fotos já leves (<= 160 KB) seguem intactas sem recompressão desnecessária
    if (bytes.byteLength <= 160 * 1024) return bytes;
    try {
      const blobOrig = new Blob([bytes], { type: mime });
      const bmp = await createImageBitmap(blobOrig);
      try {
        const maior = Math.max(bmp.width, bmp.height);
        const escala = maior > FOTO_MAX_DIM ? FOTO_MAX_DIM / maior : 1;
        const w = Math.max(1, Math.round(bmp.width * escala));
        const h = Math.max(1, Math.round(bmp.height * escala));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return bytes;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(bmp, 0, 0, w, h);
        const otim = await exportarCanvas(canvas, "image/jpeg", FOTO_QUALIDADE);
        if (otim && otim.byteLength < bytes.byteLength) return otim;
        if (maior > FOTO_MAX_DIM) {
          let melhor = null;
          for (const [formato, qual] of [["image/webp", FOTO_QUALIDADE_WEBP], ["image/jpeg", FOTO_QUALIDADE_FALLBACK]]) {
            const cand = await exportarCanvas(canvas, formato, qual);
            if (cand && cand.byteLength < bytes.byteLength && (!melhor || cand.byteLength < melhor.byteLength)) {
              melhor = cand;
            }
          }
          if (melhor) return melhor;
        }
        return bytes;
      } finally {
        if (typeof bmp.close === "function") bmp.close();
      }
    } catch {
      return bytes;
    }
  }

  function bytesParaBase64(bytes) {
    let bin = "";
    const passo = 0x8000;
    for (let i = 0; i < bytes.length; i += passo) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + passo));
    }
    return btoa(bin);
  }

  async function escolherArquivo(base, file) {
    if (!file || bloqueadoAcesso || enviando) return;
    limparCsvNaoEncontrados();
    errosMsg[base] = "";
    selecionados[base] = file;
    if (base === "fotos") {
      fotosDir = null;
      if (!/\.zip$/i.test(file.name)) {
        errosMsg.fotos = "Fotos dos produtos bloqueado: selecione um arquivo .zip válido.";
      } else {
        try {
          const dir = await lerDiretorioZip(file);
          if (selecionados.fotos !== file) return;
          if (!dir.ok) {
            errosMsg.fotos = dir.erro;
          } else {
            fotosDir = dir;
          }
        } catch {
          if (selecionados.fotos !== file) return;
          errosMsg.fotos = "Arquivo .zip inválido ou corrompido.";
        }
      }
    } else {
      if (!/\.xlsx$/i.test(file.name)) {
        errosMsg[base] = `${NOMES[base]} bloqueado: selecione uma planilha .xlsx válida.`;
      } else if (file.size > LIMITE_BYTES) {
        errosMsg[base] = `${NOMES[base]} bloqueado: arquivo acima do limite de 50 MB.`;
      }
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

  function formatarResumoFotos(dados) {
    const partes = [];
    const novas = Number(dados.novas) || 0;
    const subs = Number(dados.substituidas) || 0;
    const naoEnc = Array.isArray(dados.nao_encontrados) ? dados.nao_encontrados.length : 0;
    partes.push(`${fmtNum(novas)} ${novas === 1 ? "nova" : "novas"}`);
    partes.push(`${fmtNum(subs)} ${subs === 1 ? "substituída" : "substituídas"}`);
    if (naoEnc > 0) {
      partes.push(`${fmtNum(naoEnc)} ${naoEnc === 1 ? "código não encontrado" : "códigos não encontrados"}`);
    }
    return `Fotos atualizadas: ${partes.join(" · ")}.`;
  }

  async function postJsonFotos(rota, payload, signal) {
    const resp = await fetch(rota, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
      signal,
    });
    if (resp.status === 401) {
      location.replace(`/entrar?expirou=1&volta=${encodeURIComponent(location.pathname)}`);
      return { expirou: true };
    }
    let dados = null;
    try { dados = await resp.json(); } catch { /* não JSON */ }
    return { ok: resp.ok, status: resp.status, dados };
  }

  async function enviarFotosZip(file, dir) {
    enviandoFotos = true;
    canceladoPeloUsuario = false;
    sessaoFotosAtiva = null;
    let expirouSessao = false;
    abortAtual = new AbortController();
    renderSelecao();

    try {
      const ini = await postJsonFotos("/api/admin/dados/fotos/iniciar", {}, abortAtual.signal);
      if (ini.expirou) { expirouSessao = true; return { expirou: true }; }
      if (!ini.ok || !ini.dados || !ini.dados.sessaoId) {
        return { ok: false, erro: (ini.dados && ini.dados.erro) || "Não foi possível iniciar o envio de fotos." };
      }
      sessaoFotosAtiva = ini.dados.sessaoId;

      if (!dir || dir.usarFallbackBruto || !Array.isArray(dir.entradas)) {
        // Fallback: envio fatiado do .zip bruto sem limite de tamanho
        let enviado = 0;
        while (enviado < file.size) {
          if (canceladoPeloUsuario) throw new DOMException("Cancelado", "AbortError");
          const fim = Math.min(file.size, enviado + PARTE_ZIP_BYTES);
          const fatia = file.slice(enviado, fim);
          const resp = await fetch("/api/admin/dados/fotos/parte", {
            method: "POST",
            credentials: "same-origin",
            headers: {
              "Content-Type": "application/octet-stream",
              "X-Upload-Sessao": sessaoFotosAtiva,
            },
            body: fatia,
            signal: abortAtual.signal,
          });
          if (resp.status === 401) {
            expirouSessao = true;
            location.replace(`/entrar?expirou=1&volta=${encodeURIComponent(location.pathname)}`);
            return { expirou: true };
          }
          if (!resp.ok) {
            let d = null;
            try { d = await resp.json(); } catch { /* ignore */ }
            return { ok: false, erro: (d && d.erro) || "Não foi possível enviar o arquivo .zip." };
          }
          enviado = fim;
          const pct = Math.round((enviado / file.size) * 100);
          atualizarProgressoFotos(pct, `${pct}% · ${fmtTam(enviado)} de ${fmtTam(file.size)}`);
        }
      } else {
        // Caminho principal: extrai, otimiza e envia em lotes pequenos sem carregar o ZIP inteiro na RAM
        const total = dir.entradas.length;
        let processadas = 0;
        let lote = [];
        let bytesLote = 0;

        const despacharLote = async () => {
          if (lote.length === 0) return null;
          const itensEnviar = lote;
          lote = [];
          bytesLote = 0;
          const r = await postJsonFotos("/api/admin/dados/fotos/lote", {
            sessaoId: sessaoFotosAtiva,
            itens: itensEnviar,
          }, abortAtual.signal);
          if (r.expirou) { expirouSessao = true; return { expirou: true }; }
          if (!r.ok) {
            return { ok: false, erro: (r.dados && r.dados.erro) || "Não foi possível enviar o lote de fotos." };
          }
          return null;
        };

        atualizarProgressoFotos(0, `0% · 0 de ${fmtNum(total)} fotos`);

        for (const entrada of dir.entradas) {
          if (canceladoPeloUsuario) throw new DOMException("Cancelado", "AbortError");
          let otim = null;
          try {
            const brutos = await descomprimirEntradaZip(file, entrada);
            const mime = mimeDeBytes(brutos);
            if (mime && brutos.byteLength <= FOTO_MAX_BYTES * 4) {
              const cand = await otimizarImagemBytes(brutos, mime);
              if (cand.byteLength <= FOTO_MAX_BYTES) otim = cand;
            }
          } catch (err) {
            if (err && err.name === "AbortError") throw err;
            // Entrada corrompida individual é ignorada sem travar o lote
          }
          if (otim) {
            if (lote.length > 0 && bytesLote + otim.byteLength > LOTE_MAX_BYTES) {
              const falhaAnt = await despacharLote();
              if (falhaAnt) return falhaAnt;
            }
            lote.push({ nome: entrada.nome, dados_base64: bytesParaBase64(otim) });
            bytesLote += otim.byteLength;
          }
          processadas++;
          if (lote.length >= LOTE_MAX_ITENS || bytesLote >= LOTE_MAX_BYTES) {
            const falha = await despacharLote();
            if (falha) return falha;
          }
          const pct = Math.round((processadas / total) * 100);
          atualizarProgressoFotos(pct, `${pct}% · ${fmtNum(processadas)} de ${fmtNum(total)} fotos`);
        }
        const falhaFinal = await despacharLote();
        if (falhaFinal) return falhaFinal;
      }

      const fin = await postJsonFotos("/api/admin/dados/fotos/finalizar", {
        sessaoId: sessaoFotosAtiva,
      }, abortAtual.signal);
      if (fin.expirou) { expirouSessao = true; return { expirou: true }; }
      if (!fin.ok) {
        return { ok: false, erro: (fin.dados && fin.dados.erro) || "Não foi possível concluir a atualização das fotos." };
      }
      sessaoFotosAtiva = null;
      return { ok: true, dados: fin.dados };
    } catch (err) {
      if (canceladoPeloUsuario || (err && err.name === "AbortError")) {
        return { cancelado: true };
      }
      return { ok: false, erro: "Falha de conexão ao enviar Fotos dos produtos. Tente novamente." };
    } finally {
      if (sessaoFotosAtiva && !expirouSessao) {
        const sid = sessaoFotosAtiva;
        sessaoFotosAtiva = null;
        await postJsonFotos("/api/admin/dados/fotos/cancelar", { sessaoId: sid }).catch(() => {});
      }
      enviandoFotos = false;
      abortAtual = null;
      ocultarProgressoFotos();
    }
  }

  async function cancelarEnvioFotos() {
    if (!enviandoFotos) return;
    canceladoPeloUsuario = true;
    btLimpar.disabled = true;
    if (abortAtual) abortAtual.abort();
  }

  async function aplicarSelecionados() {
    const fila = BASES.filter((b) => selecionados[b] && !errosMsg[b]);
    if (!fila.length || enviando || bloqueadoAcesso) return;
    enviando = true;
    limparCsvNaoEncontrados();
    mostrarAlerta("", "");
    renderSelecao();

    const atualizados = [];
    const falhas = [];
    let resumoFotos = null;
    let fotosCanceladas = false;

    for (const b of fila) {
      if (b === "fotos") {
        const rf = await enviarFotosZip(selecionados.fotos, fotosDir);
        if (rf.expirou) return;
        if (rf.cancelado) {
          fotosCanceladas = true;
          break;
        }
        if (rf.ok) {
          resumoFotos = rf.dados;
          selecionados.fotos = null;
          fotosDir = null;
          errosMsg.fotos = "";
          document.getElementById("in-fotos").value = "";
        } else {
          errosMsg.fotos = rf.erro;
          falhas.push(`${NOMES.fotos}: ${rf.erro}`);
        }
        continue;
      }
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
    if (resumoFotos && Array.isArray(resumoFotos.nao_encontrados) && resumoFotos.nao_encontrados.length > 0) {
      configurarCsvNaoEncontrados(resumoFotos.nao_encontrados);
    }
    renderSelecao();

    if (fotosCanceladas && !atualizados.length && !falhas.length) {
      mostrarAlerta("", "");
      return;
    }
    const msgsOk = [];
    if (atualizados.length) {
      const lista = juntarNomes(atualizados);
      msgsOk.push(`${lista} ${atualizados.length > 1 ? "atualizados" : "atualizado"}.`);
    }
    if (resumoFotos) msgsOk.push(formatarResumoFotos(resumoFotos));

    if (falhas.length && msgsOk.length) {
      mostrarAlerta("erro", `${msgsOk.join(" ")} Falha em ${falhas.join(" | ")}`);
    } else if (falhas.length) {
      mostrarAlerta("erro", falhas.join(" | "));
    } else if (msgsOk.length) {
      mostrarAlerta("ok", msgsOk.join(" "));
    }
  }

  function limparSelecao() {
    if (enviandoFotos) {
      cancelarEnvioFotos();
      return;
    }
    for (const b of BASES) {
      selecionados[b] = null;
      errosMsg[b] = "";
      document.getElementById("in-" + b).value = "";
    }
    fotosDir = null;
    limparCsvNaoEncontrados();
    ocultarProgressoFotos();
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
    dz.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (!bloqueadoAcesso && !enviando) dz.classList.add("arrastando");
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("arrastando"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("arrastando");
      if (bloqueadoAcesso || enviando) return;
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) escolherArquivo(b, f);
    });
  }

  document.addEventListener("click", (e) => {
    const rest = e.target.closest("[data-restaurar]");
    if (rest && !bloqueadoAcesso && !enviando) {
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
      limparCsvNaoEncontrados();
      await carregar();
      renderSelecao();
      mostrarAlerta("ok", `Versão anterior de ${NOMES[base]} restaurada.`);
    } else if (r.status !== 401) {
      mostrarAlerta("erro", (r.dados && r.dados.erro) || `Não foi possível restaurar ${NOMES[base]}.`);
    }
  });

  window.addEventListener("pagehide", limparCsvNaoEncontrados);
  renderSelecao();
  carregar();
})();
