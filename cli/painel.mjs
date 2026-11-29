// O PAINEL DO USUÁRIO do PJe pelo terminal: as filas, as etiquetas, os processos de
// cada uma e — a única escrita do CLI — pôr e retirar etiqueta.
//
// É a TERCEIRA implementação do mesmo cliente, e de propósito a mais parecida
// possível com as outras duas: `src/lote.js` (a extensão) e
// `desktop/motor/painel-pje.ts` (o app). As rotas, os formatos e as armadilhas
// foram medidos lá (TJCE 2.9.7.0, setembro e outubro de 2026; ver
// `docs/pje-api-rest.md`, "O painel de tarefas" e "As etiquetas"). Divergir delas
// é recomeçar a medição.
//
// POR QUE UM MÓDULO À PARTE do `pje-http.mjs`: aquele é SÓ GET, re-tenta sozinho e
// é contrato com o app desktop. Aqui há POST que é LEITURA (`tarefas`, a lista da
// fila) e POST que ESCREVE (`processoTags/inserir`/`remover`) no mesmo controller —
// e escrita NUNCA re-tenta sozinha: uma falha depois do envio pode ter gravado.
//
// AS REGRAS, todas herdadas e todas provadas por teste:
// 1. LISTA FECHADA por MÉTODO e CAMINHO, conferida no ponto único `requisitar`,
//    antes da rede. "Só GET" não separaria nada: no mesmo controller,
//    `movimentar/{instância}/{saída}` é um GET que ANDA o processo, sem desfazer.
//    Desde 29/11/2026 ele ENTRA (pedido do dono), só com a saída CODIFICADA e
//    aceitável depois de decodificada (`problemaDaSaida`), e as guardas de quem o
//    chama estão em `movimentar.mjs`. `movimentarIndividual`, assinar, criar etiqueta
//    pela rota `tags` e o resto do controller NÃO entram (etiqueta nova nasce pelo
//    `inserir`, como na extensão).
// 2. TETO DE TEMPO em toda chamada (rota que pendura é pior que rota que falha).
// 3. `redirect: "manual"`: redirecionamento aqui é o SSO pedindo login, e segui-lo
//    entregaria a página de login no lugar dos dados.
// 4. 200 com corpo VAZIO é a cara da sessão morta nestas rotas (e também já veio
//    com a sessão viva). Lido como lista vazia, diria "você não tem filas". Ele
//    LANÇA com `sessaoSuspeita`, e quem chama confere a sessão antes de afirmar.
// 5. `page` é OFFSET (`setFirstResult` no DAO), não número de página.
// 6. Nome de fila e de etiqueta é CHAVE EXATA e viaja CRU: uma fila real do TJCE
//    termina em espaço, e pelo nome aparado o PJe responde "0 processos".
// 7. O cookie nunca vai a log nem a mensagem de erro.

import { lerBase } from "./pje-http.mjs";

const SUFIXO = "/seam/resource/rest/pje-legacy/";

export const TETO_PADRAO_MS = 20000;
/** A rota de uma etiqueta NÃO pagina: medido 2,4 s para 242 processos. */
export const TETO_DA_ETIQUETA_MS = 60000;
export const TETO_DA_PAUTA_MS = 30000;
export const POR_PAGINA = 100;
export const MAX_PROCESSOS = 20000;

const RE_ID = /^\d{1,18}$/;

const ROTA_PERFIL = "usuario/currentUser";
const ROTA_FILAS = "painelUsuario/tarefas";
const ROTA_CADASTRO = "painelUsuario/processoTags/todas";
const ROTA_INSERIR = "painelUsuario/processoTags/inserir";
const ROTA_REMOVER = "painelUsuario/processoTags/remover";
const RE_PROCESSOS_DA_FILA = /^painelUsuario\/recuperarProcessosTarefaPendenteComCriterios\/[^/]+\/false$/;
const RE_ETIQUETAS_DA_FILA = /^painelUsuario\/recuperarEtiquetasQuantitativoProcessoTarefaPendente\/[^/]+\/false$/;
const RE_ETIQUETAS_DO_PROCESSO = /^painelUsuario\/processoTags\/listar\/\d{1,18}$/;
// Com a barra final, como foi medida; só GET (`Allow: HEAD, GET, OPTIONS`).
const RE_PROCESSOS_DA_ETIQUETA = /^painelUsuario\/etiquetas\/\d{1,18}\/processos\/$/;
const RE_HISTORICO = /^painelUsuario\/historicoTarefas\/\d{1,18}$/;
const RE_FICHA = /^processos\/\d{1,18}$/;
// MOVIMENTAR (29/11/2026): as saídas de uma tarefa (leitura) e o `movimentar` (GET
// que ESCREVE, sem desfazer), as mesmas do lote.js e do painel-pje.ts.
const RE_TRANSICOES = /^painelUsuario\/transicoes\/\d{1,18}$/;
const RE_MOVIMENTAR = /^painelUsuario\/movimentar\/\d{1,18}\/([^/]+)$/;
/** O `movimentar` não é leitura: o PJe fecha a tarefa e roda os nós automáticos do fluxo. */
export const TETO_DO_MOVIMENTAR_MS = 60000;

/**
 * Por que a saída não pode ir ao PJe, ou `null`. A guarda que mais importa:
 * - VAZIA: o `finalizarTarefa` troca a saída vazia pela `DEFAULT_TRANSITION` da
 *   tarefa — o processo andaria por uma saída que ninguém escolheu;
 * - com BARRA: codificada vira `%2F`, que o Tomcat recusa; crua parte o caminho;
 * - caractere de controle: nenhuma saída real tem.
 * NUNCA apara: o nome da saída é chave exata do fluxo.
 */
export function problemaDaSaida(saida) {
  if (typeof saida !== "string" || !saida.trim()) return "a saída está vazia";
  if (saida.length > 300) return "a saída é longa demais";
  if (/[/\\]/.test(saida)) return "o nome da saída tem barra, e o PJe não aceita movê-la por aqui: mova pela tela do PJe";
  for (const c of saida) {
    const n = c.charCodeAt(0);
    if (n < 32 || n === 127) return "a saída tem caractere que não é de nome";
  }
  return null;
}

/** A rota de movimentar só passa com a saída CODIFICADA e aceitável depois de decodificada. */
function movimentarValido(rota) {
  const m = RE_MOVIMENTAR.exec(rota);
  if (!m) return false;
  let saida;
  try {
    saida = decodeURIComponent(m[1]);
  } catch {
    return false;
  }
  return problemaDaSaida(saida) === null && encodeURIComponent(saida) === m[1];
}
// A PAUTA DE AUDIÊNCIAS — a ÚNICA rota fora de `pje-legacy/` (mora em
// `/seam/resource/rest/informacaoAudiencia`), e só nesta forma: as DUAS datas e o
// órgão julgador. Sem `dataFim` o PJe não devolve nada; sem o órgão, varre a pauta
// do TRIBUNAL inteiro. Medida no TJCE em 06/10/2026 (a mesma `RE_PAUTA` do lote.js).
const RE_PAUTA = /^informacaoAudiencia\?dataInicio=\d{2}%2F\d{2}%2F\d{4}&dataFim=\d{2}%2F\d{2}%2F\d{4}&idOrgaoJulgador=\d{1,9}$/;

/**
 * A lista fechada. Leitura: quem está conectado, as filas e os processos de uma
 * fila, a contagem por etiqueta numa fila, o cadastro de etiquetas, as etiquetas de
 * um processo, os processos de uma etiqueta, as tarefas abertas, as saídas de uma
 * tarefa e a ficha de um processo, e a pauta. Escrita: vincular e desvincular
 * etiqueta, e movimentar por uma saída válida. Nada mais.
 */
export function rotaPermitida(metodo, rota) {
  if (typeof rota !== "string") return false;
  if (metodo === "GET") {
    return (
      rota === ROTA_PERFIL ||
      rota === ROTA_CADASTRO ||
      RE_ETIQUETAS_DO_PROCESSO.test(rota) ||
      RE_PROCESSOS_DA_ETIQUETA.test(rota) ||
      RE_HISTORICO.test(rota) ||
      RE_FICHA.test(rota) ||
      RE_PAUTA.test(rota) ||
      RE_TRANSICOES.test(rota) ||
      movimentarValido(rota)
    );
  }
  if (metodo === "POST") {
    return (
      rota === ROTA_FILAS ||
      RE_PROCESSOS_DA_FILA.test(rota) ||
      RE_ETIQUETAS_DA_FILA.test(rota) ||
      rota === ROTA_INSERIR ||
      rota === ROTA_REMOVER
    );
  }
  return false;
}

/**
 * Erro do painel. `sessaoSuspeita`: corpo vazio, redirecionamento, 401/403 ou
 * página no lugar dos dados — PODE ser a sessão, e quem chama confere.
 * `erroDeRede` + `codigo` (EACCES, ENOTFOUND, TEMPO…): a requisição nem chegou ao
 * PJe. O `EACCES` é o que o sandbox do Codex devolve (medido em 29/11/2026).
 */
export class ErroDoPainel extends Error {
  constructor(mensagem, sessaoSuspeita = false, extra = {}) {
    super(mensagem);
    this.name = "ErroDoPainel";
    this.sessaoSuspeita = !!sessaoSuspeita;
    Object.assign(this, extra);
  }
}

/** O "já tem" do PJe (`existeTag`): mesmo nome em maiúsculas, SEM aparar. */
export function mesmaEtiqueta(a, b) {
  return String(a).toUpperCase() === String(b).toUpperCase();
}

const nomeDaEtiqueta = (t) =>
  t && typeof t.nomeTagCompleto === "string" ? t.nomeTagCompleto : t && typeof t.nomeTag === "string" ? t.nomeTag : "";

const limpo = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() || null : null);
const instante = (v) => (Number.isFinite(v) && v > 0 ? v : typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Um processo de fila ou de etiqueta, só com o que serve para escolher e filtrar.
 * PARTES NUNCA: o que o painel traz de polo ativo e passivo fica aqui. A classe vem
 * como SIGLA. As etiquetas do item são INFORMATIVAS — o PJe OMITE a lista quando o
 * processo não tem nenhuma; quem decide pertença é a lista oficial de cada etiqueta.
 */
export function itemDoPainel(e) {
  const x = e && typeof e === "object" ? e : {};
  const tags = Array.isArray(x.tagsProcessoList) ? x.tagsProcessoList : Array.isArray(x.tags) ? x.tags : [];
  return {
    cnj: typeof x.numeroProcesso === "string" ? x.numeroProcesso.trim() : "",
    idProcesso: Number.isSafeInteger(x.idProcesso) && x.idProcesso > 0 ? String(x.idProcesso) : null,
    idTaskInstance: Number.isSafeInteger(x.idTaskInstance) && x.idTaskInstance > 0 ? x.idTaskInstance : null,
    classe: limpo(x.classeJudicial),
    assunto: limpo(x.assuntoPrincipal),
    tarefa: typeof x.nomeTarefa === "string" && x.nomeTarefa.trim() ? x.nomeTarefa : null,
    orgaoJulgador: limpo(x.orgaoJulgador),
    prioridade: x.prioridade === true,
    sigiloso: x.sigiloso === true,
    etiquetas: tags.map(nomeDaEtiqueta).filter((n) => n && n.trim()),
    dataChegada: instante(x.dataChegada),
    ultimoMovimento: instante(x.ultimoMovimento),
    descricaoUltimoMovimento: limpo(x.descricaoUltimoMovimento),
  };
}

/**
 * O cliente. `fetch` e `tetoMs` só o teste muda. A sessão é a do `pje login`
 * (cookie, user-agent e os cabeçalhos `X-pje-*` que o navegador mandava).
 */
export function criarPainel({ urlBase, cookie, userAgent, extras, fetch: f, tetoMs } = {}) {
  const ctx = lerBase(urlBase);
  if (!cookie || !String(cookie).trim()) throw new Error("sessão sem cookie");
  const buscar = f || ((...a) => fetch(...a));
  const teto = tetoMs || TETO_PADRAO_MS;
  const prefixo = ctx.origem + "/" + ctx.base + SUFIXO;
  // A raiz REST sem o `pje-legacy/`: SÓ a pauta sai por ela.
  const raizRest = ctx.origem + "/" + ctx.base + "/seam/resource/rest/";
  const cabecalhosExtras = extras && typeof extras === "object" ? extras : {};
  const ua = userAgent || "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

  /** O ponto ÚNICO que vai à rede. Devolve `{status, texto}`; lança o que impede saber. */
  async function requisitar(metodo, rota, corpo, tetoDaVez) {
    if (!rotaPermitida(metodo, rota)) {
      throw new Error("rota fora da lista do painel: " + metodo + " " + String(rota).split("/").slice(0, 2).join("/"));
    }
    const ms = tetoDaVez || teto;
    const ctl = new AbortController();
    const relogio = setTimeout(() => ctl.abort(), ms);
    let r;
    let texto;
    try {
      r = await buscar((RE_PAUTA.test(rota) ? raizRest : prefixo) + rota, {
        method: metodo,
        redirect: "manual",
        headers: {
          ...cabecalhosExtras,
          Cookie: cookie,
          Accept: "application/json, text/plain, */*",
          "User-Agent": ua,
          ...(corpo !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        signal: ctl.signal,
      });
      texto = await r.text();
    } catch (e) {
      // Nunca a mensagem crua do fetch: ela pode trazer a URL.
      if (e && e.name === "AbortError") {
        throw new ErroDoPainel("o PJe não respondeu em " + Math.round(ms / 1000) + " s", false, { erroDeRede: true, codigo: "TEMPO" });
      }
      const codigo = (e && e.cause && e.cause.code) || (e && e.code) || null;
      throw new ErroDoPainel("não consegui falar com o PJe agora (falha de rede" + (codigo ? ", " + codigo : "") + ")", false, {
        erroDeRede: true,
        codigo,
      });
    } finally {
      clearTimeout(relogio);
    }
    if (r.type === "opaqueredirect" || r.status === 0 || (r.status >= 300 && r.status < 400)) {
      throw new ErroDoPainel("o PJe pediu um novo login", true);
    }
    if (r.status === 401 || r.status === 403) {
      throw new ErroDoPainel("o PJe recusou o acesso (HTTP " + r.status + ")", true, { status: r.status });
    }
    return { status: r.status, texto };
  }

  /** Uma LEITURA: só 200 com JSON serve; vazio e página são suspeitos de sessão. */
  async function pedir(metodo, rota, corpo, tetoDaVez) {
    const { status, texto } = await requisitar(metodo, rota, corpo, tetoDaVez);
    if (status !== 200) throw new ErroDoPainel("o PJe recusou o pedido (HTTP " + status + ")", false, { status });
    if (!texto.trim()) throw new ErroDoPainel("o PJe respondeu vazio", true);
    try {
      return JSON.parse(texto);
    } catch {
      throw new ErroDoPainel("o PJe respondeu com uma página em vez dos dados", /^\s*</.test(texto));
    }
  }

  /** Página a página POR OFFSET, sem repetir; para em página curta, no total ou sem nada novo. */
  async function paginar(rota, filtro) {
    const vistos = new Set();
    const itens = [];
    let total = 0;
    let podeMovimentarEmLote = null;
    for (let offset = 0; offset < MAX_PROCESSOS; offset += POR_PAGINA) {
      const j = await pedir("POST", rota, { page: offset, maxResults: POR_PAGINA, ...(filtro || {}) });
      if (!j || typeof j !== "object" || !Array.isArray(j.entities)) {
        throw new ErroDoPainel("o PJe devolveu os processos da fila num formato inesperado");
      }
      if (offset === 0) {
        total = Number.isFinite(Number(j.count)) ? Number(j.count) : 0;
        if (j.entities[0] && typeof j.entities[0].podeMovimentarEmLote === "boolean") podeMovimentarEmLote = j.entities[0].podeMovimentarEmLote;
      }
      let novos = 0;
      for (const e of j.entities) {
        const it = itemDoPainel(e);
        const chave = it.idTaskInstance !== null ? "t" + it.idTaskInstance : "n" + it.cnj;
        if (!it.cnj || vistos.has(chave)) continue;
        vistos.add(chave);
        novos++;
        itens.push(it);
      }
      if (j.entities.length < POR_PAGINA || novos === 0 || (total > 0 && itens.length >= total)) break;
    }
    return { total, itens, podeMovimentarEmLote };
  }

  return {
    ctx,

    /** Quem está conectado: o papel, o id (é ele que o PJe grava em cada etiqueta) e o órgão. */
    async usuario() {
      const j = await pedir("GET", ROTA_PERFIL);
      return {
        perfil: j && typeof j.descricaoPapel === "string" ? j.descricaoPapel.trim() || null : null,
        idUsuario: j && Number.isSafeInteger(j.idUsuario) ? j.idUsuario : null,
        idOrgaoJulgador: j && Number.isSafeInteger(j.idOrgaoJulgador) && j.idOrgaoJulgador > 0 ? j.idOrgaoJulgador : null,
      };
    },

    /**
     * As filas COM processo do perfil, com o nome CRU. Com `etiqueta` (o NOME: com o
     * id o PJe devolve vazio, medido), o próprio PJe recorta: só as filas com
     * processos dela, e a contagem já recortada.
     */
    async filas(etiqueta) {
      const etqs = typeof etiqueta === "string" && etiqueta.trim() ? [etiqueta] : [];
      // As três chaves são obrigatórias: o PJe faz `getString` e lança sem elas.
      const j = await pedir("POST", ROTA_FILAS, { numeroProcesso: "", competencia: "", etiquetas: etqs });
      if (!Array.isArray(j)) throw new ErroDoPainel("o PJe devolveu as filas num formato inesperado");
      const vistas = new Set();
      const out = [];
      for (const x of j) {
        const nome = x && typeof x.nome === "string" ? x.nome : "";
        if (!nome.trim() || vistas.has(nome)) continue;
        vistas.add(nome);
        const q = Number(x.quantidadePendente);
        out.push({ nome, pendentes: Number.isFinite(q) && q > 0 ? Math.floor(q) : 0 });
      }
      return out.sort((a, b) => a.nome.trim().localeCompare(b.nome.trim(), "pt-BR"));
    },

    /** Todos os processos de uma fila. `semEtiqueta`: o filtro do próprio PJe (medido em 09/10/2026). */
    processosDaFila(nome, { semEtiqueta = false } = {}) {
      if (typeof nome !== "string" || !nome.trim()) throw new Error("fila inválida");
      const rota = "painelUsuario/recuperarProcessosTarefaPendenteComCriterios/" + encodeURIComponent(nome) + "/false";
      return paginar(rota, semEtiqueta ? { semEtiqueta: true } : null);
    },

    /** As etiquetas dos processos de uma fila, com a contagem. `id 0` = "Sem etiqueta". */
    async etiquetasDaFila(nome) {
      if (typeof nome !== "string" || !nome.trim()) throw new Error("fila inválida");
      const j = await pedir(
        "POST",
        "painelUsuario/recuperarEtiquetasQuantitativoProcessoTarefaPendente/" + encodeURIComponent(nome) + "/false",
        { page: 0, maxResults: 500 }
      );
      const lista = Array.isArray(j) ? j : j && Array.isArray(j.entities) ? j.entities : null;
      if (!lista) throw new ErroDoPainel("o PJe devolveu as etiquetas da fila num formato inesperado");
      const vistas = new Set();
      const out = [];
      for (const e of lista) {
        const id = e && e.id;
        const q = Number(e && e.qtdeProcessos);
        if (!Number.isSafeInteger(id) || id < 0 || vistas.has(id) || !(q > 0)) continue;
        const nomeTag = typeof e.nomeTagCompleto === "string" && e.nomeTagCompleto.trim() ? e.nomeTagCompleto : id === 0 ? "Sem etiqueta" : "";
        if (!nomeTag) continue;
        vistas.add(id);
        out.push({ id, nome: nomeTag, quantidade: Math.floor(q) });
      }
      return out.sort(
        (a, b) => (a.id === 0) - (b.id === 0) || a.nome.trim().localeCompare(b.nome.trim(), "pt-BR", { sensitivity: "base" }) || a.id - b.id
      );
    },

    /**
     * O cadastro de etiquetas da unidade: `{id, nome}` com o nome CRU. Uma duplicata
     * exata de nome tem dois ids — e dois conjuntos de processos —, e aparece duas vezes.
     */
    async cadastroDeEtiquetas() {
      const j = await pedir("GET", ROTA_CADASTRO);
      if (!Array.isArray(j)) throw new ErroDoPainel("o PJe devolveu as etiquetas num formato inesperado");
      const vistos = new Set();
      const out = [];
      for (const t of j) {
        const nome = nomeDaEtiqueta(t);
        if (!nome.trim() || !Number.isSafeInteger(t.id) || t.id <= 0 || vistos.has(t.id)) continue;
        vistos.add(t.id);
        out.push({ id: t.id, nome });
      }
      return out.sort((a, b) => a.nome.trim().localeCompare(b.nome.trim(), "pt-BR", { sensitivity: "base" }) || a.id - b.id);
    },

    /** Os processos de uma etiqueta, da unidade inteira (não de uma fila). Não pagina. */
    async processosDaEtiqueta(idTag) {
      if (!Number.isSafeInteger(idTag) || idTag <= 0) throw new Error("etiqueta inválida");
      const j = await pedir("GET", "painelUsuario/etiquetas/" + idTag + "/processos/", undefined, Math.max(teto, TETO_DA_ETIQUETA_MS));
      if (!Array.isArray(j)) throw new ErroDoPainel("o PJe devolveu os processos da etiqueta num formato inesperado");
      const vistos = new Set();
      const itens = [];
      for (const e of j) {
        const it = itemDoPainel(e);
        if (!it.cnj || vistos.has(it.cnj)) continue;
        vistos.add(it.cnj);
        itens.push(it);
        if (itens.length >= MAX_PROCESSOS) break;
      }
      return { total: j.length, itens };
    },

    /** As etiquetas de um processo: `idUsuario` nulo = a automação do próprio PJe (Filtros). */
    async etiquetasDoProcesso(idProcesso) {
      if (!RE_ID.test(String(idProcesso))) throw new Error("id de processo inválido");
      const j = await pedir("GET", "painelUsuario/processoTags/listar/" + idProcesso);
      if (!Array.isArray(j)) throw new ErroDoPainel("o PJe devolveu as etiquetas do processo num formato inesperado");
      const out = [];
      for (const t of j) {
        const nome = nomeDaEtiqueta(t);
        if (!t || !Number.isSafeInteger(t.id) || !nome) continue;
        out.push({
          idTag: t.id,
          nome,
          idUsuario: Number.isSafeInteger(t.idUsuario) ? t.idUsuario : null,
          idProcessoTag: Number.isSafeInteger(t.idProcessoTag) ? t.idProcessoTag : null,
        });
      }
      return out;
    },

    /** As tarefas ABERTAS do processo (o nome é o da fila em que ele está). */
    async tarefasAbertas(idProcesso) {
      if (!RE_ID.test(String(idProcesso))) throw new Error("id de processo inválido");
      const j = await pedir("GET", "painelUsuario/historicoTarefas/" + idProcesso);
      if (!j || typeof j !== "object" || !Array.isArray(j.tarefas)) {
        throw new ErroDoPainel("o PJe devolveu o histórico de tarefas num formato inesperado");
      }
      const out = [];
      for (const t of j.tarefas) {
        if (!t || t.aberta !== true || !Number.isSafeInteger(t.id) || t.id <= 0 || typeof t.nome !== "string" || !t.nome.trim()) continue;
        if (out.some((a) => a.id === t.id)) continue;
        out.push({ id: t.id, nome: t.nome });
      }
      return out;
    },

    /**
     * O RESUMO de uma fila sem lê-la inteira (a mesma rota, `maxResults` pequeno):
     * quantos há, se a TAREFA anda em lote (o PJe o calcula só para o 1º item — é da
     * definição da tarefa) e as instâncias dos primeiros, para ler as saídas.
     */
    async resumoDaFila(nome, quantos = 3) {
      if (typeof nome !== "string" || !nome.trim()) throw new Error("fila inválida");
      const rota = "painelUsuario/recuperarProcessosTarefaPendenteComCriterios/" + encodeURIComponent(nome) + "/false";
      const j = await pedir("POST", rota, { page: 0, maxResults: quantos });
      if (!j || typeof j !== "object" || !Array.isArray(j.entities)) throw new ErroDoPainel("o PJe devolveu os processos da fila num formato inesperado");
      const e = j.entities[0] || null;
      return {
        total: Number.isFinite(Number(j.count)) ? Number(j.count) : 0,
        podeMovimentarEmLote: e && typeof e.podeMovimentarEmLote === "boolean" ? e.podeMovimentarEmLote : null,
        instancias: j.entities.map((x) => itemDoPainel(x).idTaskInstance).filter((x) => x !== null),
      };
    },

    /** As saídas da tarefa, CRUAS e com o número ("22 - Enviar concluso para despacho"). */
    async saidasDaTarefa(idTaskInstance) {
      if (!Number.isSafeInteger(idTaskInstance) || idTaskInstance <= 0) throw new Error("tarefa inválida");
      const j = await pedir("GET", "painelUsuario/transicoes/" + idTaskInstance);
      if (!Array.isArray(j)) throw new ErroDoPainel("o PJe devolveu as saídas da tarefa num formato inesperado");
      const out = [];
      for (const s of j) if (s && typeof s.nomeSaida === "string" && s.nomeSaida.trim() && !out.includes(s.nomeSaida)) out.push(s.nomeSaida);
      return out;
    },

    /**
     * MOVIMENTA: fecha a tarefa pela saída e segue o fluxo, SEM desfazer. Devolve o
     * status e o tempo SEM lançar (o sucesso vem 200 VAZIO — igual à sessão morta —, e
     * 500 quando a tarefa já terminou): quem decide é a RELEITURA. Lança antes da rede
     * se a saída for recusada. Quem chama NUNCA re-tenta.
     */
    async movimentar(idTaskInstance, saida) {
      if (!Number.isSafeInteger(idTaskInstance) || idTaskInstance <= 0) throw new Error("tarefa inválida");
      const p = problemaDaSaida(saida);
      if (p) throw new Error(p);
      const t0 = Date.now();
      const { status } = await requisitar(
        "GET",
        "painelUsuario/movimentar/" + idTaskInstance + "/" + encodeURIComponent(saida),
        undefined,
        Math.max(teto, TETO_DO_MOVIMENTAR_MS)
      );
      return { status, ms: Date.now() - t0 };
    },

    /** A ficha enxuta do processo, CRUA (classe, órgão, distribuição…): quem mostra escolhe. */
    async ficha(idProcesso) {
      if (!RE_ID.test(String(idProcesso))) throw new Error("id de processo inválido");
      const j = await pedir("GET", "processos/" + idProcesso);
      return j && typeof j === "object" && !Array.isArray(j) ? j : null;
    },

    /**
     * VINCULA pelo NOME cru. Devolve o status SEM lançar: 500 é o "já tinha" do PJe
     * (e também recusa de verdade), e um 200 não prova nada — quem decide é a
     * RELEITURA. `idProcesso` vai como TEXTO: o PJe faz `getString`.
     */
    async vincularEtiqueta(idProcesso, nome) {
      if (!RE_ID.test(String(idProcesso))) throw new Error("id de processo inválido");
      if (typeof nome !== "string" || !nome.trim()) throw new Error("etiqueta inválida");
      const { status } = await requisitar("POST", ROTA_INSERIR, { idProcesso: String(idProcesso), tag: nome });
      return { status };
    },

    /** DESVINCULA pelo id. Mesmo contrato; aqui os dois são NÚMEROS (o PJe faz `getInt`). */
    async desvincularEtiqueta(idProcesso, idTag) {
      if (!RE_ID.test(String(idProcesso)) || !Number.isSafeInteger(Number(idProcesso))) throw new Error("id de processo inválido");
      if (!Number.isSafeInteger(idTag) || idTag <= 0) throw new Error("etiqueta inválida");
      const { status } = await requisitar("POST", ROTA_REMOVER, { idProcesso: Number(idProcesso), idTag });
      return { status };
    },

    /**
     * A PAUTA de um órgão julgador (só as audiências MARCADAS), de `de` a `ate`
     * (DD/MM/AAAA). O PJe compara com a MEIA-NOITE das duas (`BETWEEN`) e recusa
     * mais de 30 dias: quem chama fatia o período e filtra pelo instante. Os
     * DOCUMENTOS das partes (CPF, RG) que vêm junto são DESCARTADOS aqui.
     */
    async pauta(idOrgaoJulgador, de, ate) {
      const RE_DIA = /^\d{2}\/\d{2}\/\d{4}$/;
      if (!Number.isSafeInteger(idOrgaoJulgador) || idOrgaoJulgador <= 0) throw new Error("órgão julgador inválido");
      if (!RE_DIA.test(String(de)) || !RE_DIA.test(String(ate))) throw new Error("data inválida");
      const rota =
        "informacaoAudiencia?dataInicio=" + encodeURIComponent(de) + "&dataFim=" + encodeURIComponent(ate) + "&idOrgaoJulgador=" + idOrgaoJulgador;
      const { status, texto } = await requisitar("GET", rota, undefined, Math.max(teto, TETO_DA_PAUTA_MS));
      if (status === 400) {
        const frase = texto.trim() && !/^\s*</.test(texto) ? ": " + texto.replace(/\s+/g, " ").trim().slice(0, 160) : "";
        throw new ErroDoPainel("o PJe recusou a consulta da pauta" + frase, false, { status });
      }
      if (status !== 200) throw new ErroDoPainel("o PJe recusou o pedido (HTTP " + status + ")", false, { status });
      if (!texto.trim()) throw new ErroDoPainel("o PJe respondeu vazio", true);
      let j;
      try {
        j = JSON.parse(texto);
      } catch {
        throw new ErroDoPainel("o PJe respondeu com uma página em vez dos dados", /^\s*</.test(texto));
      }
      if (!j || typeof j !== "object" || Array.isArray(j)) throw new ErroDoPainel("o PJe devolveu a pauta num formato inesperado");
      // O serializador OMITE a lista vazia (`{}`) e DESEMBRULHA a de um item só.
      const comoLista = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []);
      const out = [];
      for (const a of comoLista(j.audiencias)) {
        const cnj = a && limpo(a.numeroProcesso);
        if (!cnj) continue;
        const t = typeof a.dtInicio === "number" ? a.dtInicio : typeof a.dtInicio === "string" ? Date.parse(a.dtInicio) : NaN;
        out.push({
          quando: Number.isFinite(t) && t > 0 ? t : null,
          tipo: limpo(a.tipoAudiencia),
          cnj,
          orgaoJulgador: limpo(a.nomeOrgaoJulgador),
          partes: comoLista(a.partes)
            .map((p) => ({ nome: p && limpo(p.nome), qualificacao: p && limpo(p.qualificacao) }))
            .filter((p) => p.nome)
            .slice(0, 20),
        });
      }
      return out;
    },

    // Só para o teste chamar o ponto único direto: nenhum método público monta
    // rota proibida, então só assim tirar a conferência de lá derruba teste.
    _requisitar: requisitar,
  };
}
