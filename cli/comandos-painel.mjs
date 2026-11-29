// Os comandos do PAINEL do PJe: filas, etiquetas, processos, um processo, a pauta,
// e pôr/retirar etiqueta (prévia → plano → aplicar).
//
// Regras de saída, para gente e para agente (Claude Code, Codex):
// - `--json`: o stdout leva SÓ o JSON (em ASCII, ver saida.mjs); o que é para gente
//   vai ao stderr. Falha também sai em JSON: `{ok:false, erro, motivo}`.
// - `--cnjs`: um número por linha, para encadear (`… --cnjs | pje baixar --lista -`).
// - `--csv [arquivo]`: a planilha (`;`, BOM, CRLF) no arquivo, ou no stdout.
// - Códigos de saída: 0 ok · 1 uso · 2 sessão · 3 concluído com falhas · 4 sem rede.

import fs from "node:fs";
import path from "node:path";
import { abrirConexao, estadoDaSessao, fraseSemRede } from "./conexao.mjs";
import { lerListaCnj, valores, RE_CNJ } from "./entrada.mjs";
import { resolverNome, fraseDoNaoResolvido, filtrarProcessos, cruzarPorEtiquetas, ordenar, normalizar, emMs } from "./filtros.mjs";
import { jsonAscii, csv, tabela, dataCurta, dataHora } from "./saida.mjs";
import {
  preverPlano,
  gravarPlano,
  lerPlano,
  aplicarPlano,
  lerRegistro,
  alvosDoDesfazer,
  problemaDoPlano,
  nomeDeEtiquetaNova,
  VALIDADE_DO_PLANO_MS,
} from "./etiquetar.mjs";
import { preverMovimento, aplicarMovimento, saidasDaFila, problemaDaFila } from "./movimentar.mjs";

export const SAIDA = { OK: 0, USO: 1, SESSAO: 2, PARCIAL: 3, REDE: 4 };

/** Erro de USO (nome que não resolveu, combinação de opções inválida): sai com 1. */
class ErroDeUso extends Error {}

function modo(args) {
  const json = !!args.json;
  // Quando o stdout leva DADOS — JSON, os números (`--cnjs`, para o pipe) ou o CSV
  // sem arquivo —, o progresso para gente vai ao stderr. Uma linha "Lendo a fila…"
  // no meio dos números entraria no `pje baixar --lista -` (achado pelo
  // t-cli-comandos).
  const stdoutDeDados = json || !!args.cnjs || args.csv === true;
  return {
    json,
    diz: stdoutDeDados ? (...a) => console.error(...a) : (...a) => console.log(...a),
    entregar(obj, texto) {
      if (json) console.log(jsonAscii({ ok: true, ...obj }));
      else if (texto !== undefined && texto !== null) console.log(texto);
    },
    falhar(frase, saida, extra = {}) {
      if (json) console.log(jsonAscii({ ok: false, erro: frase, ...extra }));
      else console.log(frase);
      return saida;
    },
  };
}

/**
 * Abre a conexão, roda `fn` e traduz o que pode dar errado na frase certa: rede
 * (4), sessão (2, só depois de conferir — um 200 vazio já veio com a sessão viva),
 * uso (1). `fn` devolve o código de saída.
 */
async function comPainel(args, config, m, fn) {
  const c = await abrirConexao(args, config);
  if (c.falha) return m.falhar(c.falha, c.saida, { motivo: c.motivo, codigo: c.codigo || undefined });
  try {
    return await fn(c);
  } catch (e) {
    if (e instanceof ErroDeUso) return m.falhar(e.message, SAIDA.USO, { motivo: "uso" });
    if (e && e.erroDeRede) return m.falhar(fraseSemRede(e.codigo), SAIDA.REDE, { motivo: "sem-rede", codigo: e.codigo || undefined });
    if (e && (e.sessaoSuspeita || e.sessao)) {
      const est = await estadoDaSessao(c.cli).catch(() => ({ estado: "sem-rede" }));
      if (est.estado === "expirada") return m.falhar("A sessão do PJe expirou. Rode:  pje login", SAIDA.SESSAO, { motivo: "expirada" });
      if (est.estado === "sem-rede") return m.falhar(fraseSemRede(est.codigo), SAIDA.REDE, { motivo: "sem-rede" });
      return m.falhar("O PJe respondeu sem os dados agora (" + e.message + "). Tente de novo em instantes.", SAIDA.USO, { motivo: "pje" });
    }
    return m.falhar("Não deu: " + ((e && e.message) || e), SAIDA.USO, { motivo: "erro" });
  }
}

function resolverOuFalhar(lista, digitado, oQue) {
  const r = resolverNome(lista, digitado);
  if (!r.item) throw new ErroDeUso(fraseDoNaoResolvido(r, oQue, digitado));
  return r.item;
}

const um = (v) => {
  const vs = valores(v);
  return vs.length ? vs[vs.length - 1] : null;
};

// ---------------------------------------------------------------------------
// pje filas
// ---------------------------------------------------------------------------

export function cmdFilas(args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ painel }) => {
    let etiqueta = null;
    if (um(args.etiqueta)) etiqueta = resolverOuFalhar(await painel.cadastroDeEtiquetas(), um(args.etiqueta), "etiqueta");
    const [eu, filas] = await Promise.all([painel.usuario(), painel.filas(etiqueta ? etiqueta.nome : undefined)]);
    const busca = um(args.busca) ? normalizar(um(args.busca)) : "";
    const lista = busca ? filas.filter((f) => normalizar(f.nome).includes(busca)) : filas;
    const total = lista.reduce((a, f) => a + f.pendentes, 0);
    m.entregar(
      { perfil: eu.perfil, etiqueta: etiqueta ? etiqueta.nome : null, filas: lista, processos: total },
      [
        "Perfil: " + (eu.perfil || "?") + (etiqueta ? ' · só as filas com a etiqueta "' + etiqueta.nome.trim() + '"' : ""),
        "",
        lista.length ? tabela(lista, [{ chave: "pendentes", titulo: "Processos" }, { chave: "nome", titulo: "Fila" }]) : "Nenhuma fila" + (busca ? " com esse texto." : "."),
        "",
        lista.length + " fila(s), " + total + " processo(s).",
        lista.length ? 'Para ver os processos de uma:  pje processos --fila "<nome>"' : "",
      ].join("\n").replace(/\n+$/, "")
    );
    return SAIDA.OK;
  });
}

// ---------------------------------------------------------------------------
// pje etiquetas
// ---------------------------------------------------------------------------

export function cmdEtiquetas(args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ painel }) => {
    const busca = um(args.busca) ? normalizar(um(args.busca)) : "";
    if (um(args.fila)) {
      const fila = resolverOuFalhar(await painel.filas(), um(args.fila), "fila");
      const etqs = await painel.etiquetasDaFila(fila.nome);
      const lista = busca ? etqs.filter((e) => normalizar(e.nome).includes(busca)) : etqs;
      m.entregar(
        { fila: fila.nome, etiquetas: lista },
        [
          "Fila: " + fila.nome.trim() + " (" + fila.pendentes + " processos)",
          "",
          lista.length
            ? tabela(lista, [{ chave: "id", titulo: "Id" }, { chave: "quantidade", titulo: "Processos" }, { chave: "nome", titulo: "Etiqueta" }])
            : "Nenhuma etiqueta nesta fila.",
          "",
          "Um processo pode ter várias etiquetas: as contagens podem somar mais que a fila.",
        ].join("\n")
      );
      return SAIDA.OK;
    }
    const cad = await painel.cadastroDeEtiquetas();
    const lista = busca ? cad.filter((e) => normalizar(e.nome).includes(busca)) : cad;
    m.entregar(
      { etiquetas: lista, total: cad.length },
      [
        lista.length ? tabela(lista, [{ chave: "id", titulo: "Id" }, { chave: "nome", titulo: "Etiqueta" }]) : "Nenhuma etiqueta" + (busca ? " com esse texto." : "."),
        "",
        lista.length + " de " + cad.length + " etiqueta(s) do cadastro da unidade.",
        'Processos de uma:  pje processos --etiqueta "<nome ou id>"',
      ].join("\n")
    );
    return SAIDA.OK;
  });
}

// ---------------------------------------------------------------------------
// A ESCOLHA dos processos — o `pje processos` e a origem do `pje etiquetar`
// ---------------------------------------------------------------------------

/** O critério dos filtros locais, a partir das opções. */
function criterioDe(args) {
  const n = Number(um(args["parado-ha"]));
  return {
    busca: um(args.busca) || "",
    classe: um(args.classe) || "",
    assunto: um(args.assunto) || "",
    prioridade: args.prioridade === true ? true : undefined,
    sigiloso: args.sigiloso === true ? true : args["nao-sigiloso"] === true ? false : undefined,
    paradoHaDias: Number.isFinite(n) && n > 0 ? n : null,
  };
}

const temFiltroLocal = (c) => !!(c.busca || c.classe || c.assunto || c.prioridade !== undefined || c.sigiloso !== undefined || c.paradoHaDias);

/**
 * O recorte pedido, em texto de opção ("--parado-ha 180 --sem-etiqueta …"): vai ao
 * plano e à prévia. Quem aprova precisa VER que o recorte valeu.
 */
function recorteDe(args, origem) {
  const c = criterioDe(args);
  const partes = [];
  if (args["sem-etiqueta"]) partes.push("--sem-etiqueta");
  for (const [op, nomes] of [["com", (origem && origem.etiquetas && origem.etiquetas.com) || []], ["qualquer", (origem && origem.etiquetas && origem.etiquetas.qualquer) || []], ["sem", (origem && origem.etiquetas && origem.etiquetas.sem) || []]]) {
    for (const n of nomes) partes.push("--" + op + ' "' + n.trim() + '"');
  }
  if (c.busca) partes.push('--busca "' + c.busca + '"');
  if (c.classe) partes.push('--classe "' + c.classe + '"');
  if (c.assunto) partes.push('--assunto "' + c.assunto + '"');
  if (c.prioridade) partes.push("--prioridade");
  if (c.sigiloso === true) partes.push("--sigiloso");
  if (c.sigiloso === false) partes.push("--nao-sigiloso");
  if (c.paradoHaDias) partes.push("--parado-ha " + c.paradoHaDias);
  if (um(args.ordem)) partes.push("--ordem " + um(args.ordem));
  if (um(args.limite)) partes.push("--limite " + um(args.limite));
  return {
    origem: origem ? { tipo: origem.tipo, nome: origem.nome } : { tipo: "lista" },
    filtros: partes,
    texto: partes.length ? partes.join(" ") : "nenhum (todos da origem)",
  };
}

/**
 * Os processos de `--fila` ou `--etiqueta`, recortados pelas etiquetas
 * (`--com`/`--qualquer`/`--sem`, pelas LISTAS OFICIAIS de cada uma) e pelos filtros.
 * Devolve `{origem, total, itens, semData}`.
 */
async function escolherProcessos(painel, args, m) {
  const filaArg = um(args.fila);
  const etqArg = um(args.etiqueta);
  if (filaArg && etqArg) throw new ErroDeUso("Use --fila OU --etiqueta como origem (para recortar uma pela outra: --fila X --com Y).");
  if (!filaArg && !etqArg) throw new ErroDeUso('Diga de onde vêm os processos:  --fila "<nome>"  ou  --etiqueta "<nome>"   (as listas: pje filas · pje etiquetas)');
  if (args["sem-etiqueta"] && !filaArg) throw new ErroDeUso("--sem-etiqueta só vale com --fila (é o filtro da própria fila).");

  const com = valores(args.com);
  const qualquer = valores(args.qualquer);
  const sem = valores(args.sem);
  const precisaCadastro = !!etqArg || com.length || qualquer.length || sem.length;
  const cadastro = precisaCadastro ? await painel.cadastroDeEtiquetas() : [];

  let origem;
  let base;
  if (filaArg) {
    const fila = resolverOuFalhar(await painel.filas(), filaArg, "fila");
    m.diz("Lendo a fila " + fila.nome.trim() + " (" + fila.pendentes + ")…");
    base = await painel.processosDaFila(fila.nome, { semEtiqueta: !!args["sem-etiqueta"] });
    origem = { tipo: "fila", nome: fila.nome, semEtiqueta: !!args["sem-etiqueta"], podeMovimentarEmLote: base.podeMovimentarEmLote };
  } else {
    const etq = resolverOuFalhar(cadastro, etqArg, "etiqueta");
    m.diz("Lendo a etiqueta " + etq.nome.trim() + "…");
    base = await painel.processosDaEtiqueta(etq.id);
    origem = { tipo: "etiqueta", nome: etq.nome, id: etq.id };
  }

  let itens = base.itens;
  if (com.length || qualquer.length || sem.length) {
    const listas = new Map();
    const resolvidas = { com: [], qualquer: [], sem: [] };
    for (const [grupo, nomes] of [["com", com], ["qualquer", qualquer], ["sem", sem]]) {
      for (const n of nomes) {
        const etq = resolverOuFalhar(cadastro, n, "etiqueta");
        resolvidas[grupo].push(etq.nome);
        if (!listas.has(etq.nome)) {
          m.diz("Lendo os processos da etiqueta " + etq.nome.trim() + "…");
          listas.set(etq.nome, new Set((await painel.processosDaEtiqueta(etq.id)).itens.map((x) => x.cnj)));
        }
      }
    }
    itens = cruzarPorEtiquetas(itens, listas, resolvidas);
    origem.etiquetas = resolvidas;
  }
  const f = filtrarProcessos(itens, criterioDe(args));
  let lista = ordenar(f.itens, um(args.ordem));
  const limite = Number(um(args.limite));
  if (Number.isFinite(limite) && limite > 0) lista = lista.slice(0, limite);
  return { origem, total: base.total, itens: lista, semData: f.semData, filtrados: f.itens.length };
}

const COLUNAS_PROCESSOS = [
  { chave: "cnj", titulo: "Processo" },
  { chave: "classe", titulo: "Classe", max: 14 },
  { chave: "assunto", titulo: "Assunto", max: 34 },
  { chave: "etiquetasTxt", titulo: "Etiquetas", max: 34 },
  { chave: "chegadaTxt", titulo: "Chegou" },
  { chave: "movTxt", titulo: "Últ. mov." },
  { chave: "marcas", titulo: "" },
];

const COLUNAS_CSV = [
  { chave: "cnj", titulo: "Processo" },
  { chave: "classe", titulo: "Classe" },
  { chave: "assunto", titulo: "Assunto" },
  { chave: "tarefa", titulo: "Fila" },
  { chave: "etiquetasTxt", titulo: "Etiquetas" },
  { chave: "chegadaTxt", titulo: "Chegou na fila" },
  { chave: "movTxt", titulo: "Último movimento" },
  { chave: "descricaoUltimoMovimento", titulo: "Descrição do último movimento" },
  { chave: "prioridadeTxt", titulo: "Prioridade" },
  { chave: "sigilosoTxt", titulo: "Sigiloso" },
  { chave: "orgaoJulgador", titulo: "Órgão julgador" },
];

function paraLinha(p) {
  return {
    ...p,
    etiquetasTxt: (p.etiquetas || []).map((e) => e.trim()).join(", "),
    chegadaTxt: dataCurta(emMs(p.dataChegada)),
    movTxt: dataCurta(emMs(p.ultimoMovimento)),
    marcas: (p.prioridade ? "P" : "") + (p.sigiloso ? "S" : ""),
    prioridadeTxt: p.prioridade ? "sim" : "",
    sigilosoTxt: p.sigiloso ? "sim" : "",
  };
}

export function cmdProcessos(args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ painel }) => {
    const r = await escolherProcessos(painel, args, m);
    if (args.cnjs) {
      for (const p of r.itens) console.log(p.cnj);
      return SAIDA.OK;
    }
    const linhas = r.itens.map(paraLinha);
    if (args.csv) {
      const conteudo = csv(linhas, COLUNAS_CSV);
      if (typeof args.csv === "string") {
        fs.writeFileSync(args.csv, conteudo, "utf8");
        m.diz("Planilha gravada: " + path.resolve(args.csv) + " (" + linhas.length + " processos)");
        if (m.json) m.entregar({ arquivo: path.resolve(args.csv), quantidade: linhas.length });
      } else process.stdout.write(conteudo);
      return SAIDA.OK;
    }
    const sigilosos = r.itens.filter((p) => p.sigiloso).length;
    const nomeOrigem = (r.origem.tipo === "fila" ? "Fila " : "Etiqueta ") + r.origem.nome.trim() + (r.origem.semEtiqueta ? " · sem etiqueta" : "");
    m.entregar(
      { origem: r.origem, totalNaOrigem: r.total, quantidade: r.itens.length, semData: r.semData, processos: r.itens },
      [
        nomeOrigem + ": " + r.total + " processo(s) no PJe" + (r.filtrados !== r.total || r.itens.length !== r.total ? " · " + r.itens.length + " depois dos filtros" : ""),
        "",
        r.itens.length ? tabela(linhas, COLUNAS_PROCESSOS) : "Nenhum processo.",
        "",
        "P = prioridade · S = sigiloso" + (sigilosos ? " (" + sigilosos + " aqui)" : ""),
        r.semData ? r.semData + " processo(s) sem data ficaram fora do --parado-ha." : "",
        r.itens.length ? "Encadear:  pje processos ... --cnjs | pje baixar --lista -" : "",
      ]
        .filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== ""))
        .join("\n")
        .replace(/\n+$/, "")
    );
    return SAIDA.OK;
  });
}

// ---------------------------------------------------------------------------
// pje processo <cnj>
// ---------------------------------------------------------------------------

export function cmdProcesso(args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ cli, painel }) => {
    const cnj = (String(args._[0] || "").match(RE_CNJ) || [])[0];
    if (!cnj) throw new ErroDeUso("Informe o número:  pje processo 0000000-00.0000.0.00.0000");
    const id = await cli.idPorCnj(cnj).catch((e) => {
      if (/não foi encontrado/i.test(e.message)) throw new ErroDeUso(e.message);
      throw e;
    });
    const [eu, ficha, etqs, tarefas] = await Promise.all([painel.usuario(), painel.ficha(id), painel.etiquetasDoProcesso(id), painel.tarefasAbertas(id)]);
    const quem = (t) => (t.idUsuario === null ? "automática" : t.idUsuario === eu.idUsuario ? "você" : "colega");
    const f = ficha || {};
    const sigilo = f.nivelAcesso !== undefined && f.nivelAcesso !== null && Number(f.nivelAcesso) > 0;
    const dados = {
      cnj,
      idProcesso: id,
      classe: typeof f.classeJudicial === "string" ? f.classeJudicial.trim() : null,
      orgaoJulgador: typeof f.orgaoJulgador === "string" ? f.orgaoJulgador.trim() : null,
      jurisdicao: typeof f.jurisdicao === "string" ? f.jurisdicao.trim() : null,
      distribuicao: dataCurta(emMs(f.dataDistribuicao)) || null,
      segredoDeJustica: sigilo,
      filas: tarefas.map((t) => t.nome),
      etiquetas: etqs.map((t) => ({ id: t.idTag, nome: t.nome, quem: quem(t) })),
    };
    m.entregar(
      dados,
      [
        cnj + "  (id " + id + ")",
        dados.classe ? "Classe ........ " + dados.classe : "",
        dados.orgaoJulgador ? "Órgão ......... " + dados.orgaoJulgador : "",
        dados.distribuicao ? "Distribuído em  " + dados.distribuicao : "",
        sigilo ? "Segredo de justiça: sim" : "",
        "Fila(s) ....... " + (dados.filas.length ? dados.filas.map((n) => n.trim()).join(" | ") : "nenhuma tarefa aberta"),
        "Etiquetas ..... " + (dados.etiquetas.length ? "" : "nenhuma"),
        ...dados.etiquetas.map((e) => "  " + e.nome.trim() + "  (" + e.quem + ", id " + e.id + ")"),
      ]
        .filter(Boolean)
        .join("\n")
    );
    return SAIDA.OK;
  });
}

// ---------------------------------------------------------------------------
// pje pauta --de DD/MM/AAAA [--ate DD/MM/AAAA]
// ---------------------------------------------------------------------------

const DIA_MS = 86400000;

function diaDe(txt) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(txt || "").trim());
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return d.getDate() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 ? d : null;
}

const fmtDia = (d) => String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + d.getFullYear();

/**
 * As janelas que cobrem [de, até]. O PJe recusa mais de 30 dias entre as datas
 * (400, com a frase dele); 29 deixa folga para a contagem inclusiva. Pura.
 */
export function janelasDaPauta(de, ate) {
  const fim = new Date(ate.getFullYear(), ate.getMonth(), ate.getDate() + 1);
  const out = [];
  for (let ini = new Date(de); ini < fim; ) {
    const fimJanela = new Date(Math.min(fim.getTime(), new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + 29).getTime()));
    out.push([fmtDia(ini), fmtDia(fimJanela)]);
    ini = fimJanela;
  }
  return out;
}

export function cmdPauta(args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ painel }) => {
    const de = diaDe(um(args.de));
    const ate = um(args.ate) ? diaDe(um(args.ate)) : de;
    if (!de || !ate) throw new ErroDeUso("Informe o período:  pje pauta --de 01/12/2026 --ate 31/12/2026   (DD/MM/AAAA)");
    if (ate < de) throw new ErroDeUso("--ate vem antes de --de.");
    if ((ate - de) / DIA_MS > 366) throw new ErroDeUso("Período longo demais (até um ano por vez).");
    const eu = await painel.usuario();
    if (!eu.idOrgaoJulgador) throw new ErroDeUso("O perfil conectado no PJe não tem órgão julgador: a pauta é lida por ele.");
    const inicio = de.getTime();
    const fim = new Date(ate.getFullYear(), ate.getMonth(), ate.getDate() + 1).getTime();
    const vistas = new Set();
    const auds = [];
    for (const [a, b] of janelasDaPauta(de, ate)) {
      for (const x of await painel.pauta(eu.idOrgaoJulgador, a, b)) {
        // O PJe compara com a MEIA-NOITE das duas datas: filtra-se pelo instante.
        if (x.quando !== null && (x.quando < inicio || x.quando >= fim)) continue;
        const chave = x.cnj + "|" + x.quando + "|" + x.tipo;
        if (vistas.has(chave)) continue;
        vistas.add(chave);
        auds.push(x);
      }
    }
    auds.sort((x, y) => (x.quando ?? Infinity) - (y.quando ?? Infinity));
    const linhas = auds.map((x) => ({
      ...x,
      quandoTxt: dataHora(x.quando),
      partesTxt: x.partes.map((p) => p.nome + (p.qualificacao ? " (" + p.qualificacao.toLowerCase() + ")" : "")).join("; "),
    }));
    if (args.csv) {
      const conteudo = csv(linhas, [
        { chave: "quandoTxt", titulo: "Data e hora" },
        { chave: "tipo", titulo: "Tipo" },
        { chave: "cnj", titulo: "Processo" },
        { chave: "orgaoJulgador", titulo: "Órgão julgador" },
        { chave: "partesTxt", titulo: "Partes" },
      ]);
      if (typeof args.csv === "string") {
        fs.writeFileSync(args.csv, conteudo, "utf8");
        m.diz("Planilha gravada: " + path.resolve(args.csv) + " (" + linhas.length + " audiências)");
      } else process.stdout.write(conteudo);
      return SAIDA.OK;
    }
    m.entregar(
      { de: fmtDia(de), ate: fmtDia(ate), audiencias: auds },
      [
        "Pauta de " + fmtDia(de) + " a " + fmtDia(ate) + ": " + auds.length + " audiência(s) marcada(s)",
        "",
        linhas.length
          ? tabela(linhas, [
              { chave: "quandoTxt", titulo: "Quando" },
              { chave: "tipo", titulo: "Tipo", max: 28 },
              { chave: "cnj", titulo: "Processo" },
              { chave: "partesTxt", titulo: "Partes", max: 60 },
            ])
          : "Nenhuma audiência no período.",
      ].join("\n")
    );
    return SAIDA.OK;
  });
}

// ---------------------------------------------------------------------------
// Etiquetar: prévia → plano → aplicar
// ---------------------------------------------------------------------------

const SITUACAO = {
  "vai-receber": "vai receber",
  "ja-tem": "já tem",
  "nao-encontrado": "não encontrado nesta instância",
  "vai-sair": "vai sair",
  "nao-tem": "não tem",
  "de-colega": "de colega — fica",
  automatica: "automática (Filtros do PJe) — fica",
  "vai-andar": "vai andar (movimentar)",
  "sem-instancia": "sem a instância da tarefa — fica",
};

const RESULTADO = {
  aplicada: "posta",
  "ja-tinha": "já tinha",
  retirada: "retirada",
  "ja-nao-estava": "já não estava",
  "nao-mexi": "não mexi",
  "nao-confirmou": "NÃO CONFIRMOU",
  falhou: "FALHOU",
  "nao-feito": "não feito",
  movimentado: "movimentado",
  "ja-andou": "já tinha andado — nada enviado",
  "sem-a-saida": "sem essa saída agora — nada enviado",
  recusado: "RECUSADO pelo PJe",
};

function textoDoPlano(plano, origemTxt) {
  const verbo = plano.desfaz ? "DESFAZER a operação " + plano.desfaz + " — tirar" : plano.acao === "por" ? "PÔR" : "RETIRAR";
  const alvo = plano.acao === "por" ? "vai-receber" : "vai-sair";
  const linhas = [
    "PRÉVIA (nada foi gravado no PJe): " + verbo + " a etiqueta " + (plano.etiqueta.criar ? "NOVA " : "") + '"' + plano.etiqueta.nome.trim() + '"' + (origemTxt ? " · " + origemTxt : ""),
    "Conectado como: " + (plano.perfil || "?") + " · " + plano.host,
  ];
  if (plano.etiqueta.criar) {
    linhas.push(
      "",
      'ATENÇÃO: "' + plano.etiqueta.nome + '" NÃO existe no cadastro. Ao gravar, ela será CRIADA para a unidade inteira,',
      "e FICA no cadastro mesmo se você desfizer (o desfazer tira dos processos; apagar a etiqueta é pela tela do PJe)."
    );
    if (plano.parecidas && plano.parecidas.length) {
      linhas.push("Parecidas que JÁ existem (talvez você quisesse uma delas):");
      for (const t of plano.parecidas) linhas.push('  "' + t.nome.trim() + '"  (id ' + t.id + ")");
    }
  }
  if (plano.recorte && plano.recorte.origem.tipo !== "lista") linhas.push("Recorte: " + plano.recorte.texto);
  linhas.push("");
  for (const [sit, n] of Object.entries(plano.resumo)) linhas.push("  " + String(n).padStart(5) + "  " + (SITUACAO[sit] || sit));
  const mostrar = plano.itens.filter((x) => x.situacao === alvo).slice(0, 40);
  if (mostrar.length) {
    linhas.push("", plano.acao === "por" ? "Vão receber:" : "Vão sair:");
    for (const x of mostrar) linhas.push("  " + x.cnj + (x.quem && x.quem !== "voce" ? "  (" + (x.quem === "colega" ? "posta por colega" : "automática") + ")" : ""));
    if (plano.aEscrever > mostrar.length) linhas.push("  … e mais " + (plano.aEscrever - mostrar.length) + " (todos no --json)");
  }
  const naoAchados = plano.itens.filter((x) => x.situacao === "nao-encontrado");
  if (naoAchados.length) linhas.push("", "Não encontrados (tribunal ou grau errado, dígito, sigilo): " + naoAchados.map((x) => x.cnj).join(", "));
  if (plano.acao === "retirar" && !plano.incluirDeOutros && (plano.resumo["de-colega"] || plano.resumo.automatica)) {
    linhas.push("", "As de colega e as automáticas ficam. Para tirá-las também:  --incluir-de-outros");
  }
  linhas.push("");
  if (plano.aEscrever) {
    linhas.push(
      "Para gravar no PJe (vale " + Math.round(VALIDADE_DO_PLANO_MS / 60000) + " min):  " + comandoDeGravar(plano),
      plano.acao === "retirar" && !plano.desfaz ? "Atenção: retirar não tem desfazer." : "Depois, se precisar:  pje desfazer " + plano.id
    );
  } else linhas.push("Nada a gravar.");
  return linhas.join("\n");
}

async function cmdPlanejar(acao, args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ cli, painel }) => {
    const nome = args._[0];
    if (!nome || RE_CNJ.test(nome)) {
      throw new ErroDeUso(
        "Diga primeiro a etiqueta, depois os processos:\n" +
          '  pje ' + (acao === "por" ? "etiquetar" : "desetiquetar") + ' "<etiqueta>" 0000000-00.0000.0.00.0000 ...\n' +
          '  pje ' + (acao === "por" ? "etiquetar" : "desetiquetar") + ' "<etiqueta>" --fila "<fila>" [filtros]'
      );
    }
    const cadastro = await painel.cadastroDeEtiquetas();
    // CRIAR só com `--criar`, pedido explícito. Sem ele, nome fora do cadastro é
    // recusado — e a recusa NÃO sugere o `--criar`: um agente seguiria a dica sozinho,
    // e um erro de digitação viraria etiqueta nova na unidade.
    let etiqueta;
    const r0 = resolverNome(cadastro, nome);
    if (r0.item) {
      etiqueta = r0.item;
      if (args.criar) m.diz('A etiqueta "' + r0.item.nome.trim() + '" já existe no cadastro (id ' + r0.item.id + "): vou usar essa, sem criar outra.");
    } else if (args.criar && acao === "por" && !r0.ambiguos) {
      const n = nomeDeEtiquetaNova(nome);
      if (n.problema) throw new ErroDeUso("Não dá para criar: " + n.problema + ".");
      etiqueta = { id: null, nome: n.nome, criar: true };
    } else {
      throw new ErroDeUso(fraseDoNaoResolvido(r0, "etiqueta", nome));
    }

    let alvos = null;
    let cnjs = [];
    let origemTxt = "";
    let recorte;
    const temOrigemDoPainel = um(args.fila) || um(args.etiqueta);
    const resto = { ...args, _: args._.slice(1) };
    if (temOrigemDoPainel) {
      if (resto._.length || valores(args.lista).length) throw new ErroDeUso("Use os números OU --fila/--etiqueta, não os dois.");
      const r = await escolherProcessos(painel, args, m);
      const vistos = new Set();
      alvos = r.itens.filter((p) => !vistos.has(p.cnj) && vistos.add(p.cnj)).map((p) => ({ cnj: p.cnj, idProcesso: p.idProcesso }));
      recorte = recorteDe(args, r.origem);
      origemTxt = (r.origem.tipo === "fila" ? "fila " : "etiqueta ") + r.origem.nome.trim() + " (" + alvos.length + " de " + r.total + " processos)";
    } else {
      if (temFiltroLocal(criterioDe(args)) || valores(args.com).length || valores(args.qualquer).length || valores(args.sem).length || args["sem-etiqueta"] || um(args.ordem) || um(args.limite)) {
        throw new ErroDeUso("Os filtros só valem com --fila ou --etiqueta (uma lista de números não traz os dados do painel).");
      }
      cnjs = lerListaCnj(resto, m.diz);
      // Numa ESCRITA, nada é ignorado: linha que não é número (ou com o dígito
      // verificador errado) para tudo, para a pessoa corrigir antes da prévia.
      if (cnjs.invalidas.length) {
        throw new ErroDeUso(
          "Estes não são números de processo válidos:\n" + cnjs.invalidas.slice(0, 20).map((x) => "  " + x).join("\n") +
            "\nCorrija e repita: para pôr ou retirar etiqueta, nada é ignorado."
        );
      }
      recorte = recorteDe(args, null);
      origemTxt = cnjs.length + " processo(s) informado(s)";
    }
    if (!(alvos ? alvos.length : cnjs.length)) throw new ErroDeUso("Nenhum processo para conferir.");
    m.diz("Conferindo " + (alvos ? alvos.length : cnjs.length) + " processo(s) no PJe…");

    const plano = await preverPlano(
      { painel, idPorCnj: (c) => cli.idPorCnj(c), sessaoViva: () => cli.autenticado() },
      { acao, etiqueta, cnjs, alvos, incluirDeOutros: acao === "retirar" && !!args["incluir-de-outros"], recorte }
    );
    if (plano.aEscrever) gravarPlano(plano);
    m.entregar(
      {
        plano: { ...plano, idUsuario: undefined },
        aplicar: plano.aEscrever ? comandoDeGravar(plano) : null,
      },
      textoDoPlano(plano, origemTxt)
    );
    return SAIDA.OK;
  });
}

/** O comando que grava ESTE plano: o que não tem desfazer completo vai por outro. */
function comandoDeGravar(plano) {
  return (plano.irreversivel ? "pje aplicar-sem-desfazer " : "pje aplicar ") + plano.id;
}

export const cmdEtiquetar = (args, config) => cmdPlanejar("por", args, config);
export const cmdDesetiquetar = (args, config) => cmdPlanejar("retirar", args, config);

export function cmdDesfazer(args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ cli, painel }) => {
    const op = String(args._[0] || "").trim();
    if (!/^[0-9a-f]{8}$/.test(op)) throw new ErroDeUso("Informe a operação:  pje desfazer <id>   (os ids: pje registro)");
    const linhas = lerRegistro();
    const daOp = linhas.filter((l) => l.operacao === op);
    if (!daOp.length) throw new ErroDeUso("Não achei a operação " + op + " no registro desta máquina. Veja:  pje registro");
    if (daOp.some((l) => l.acao === "movimentar")) {
      throw new ErroDeUso("A operação " + op + " MOVIMENTOU processos: movimentar não tem desfazer. Para voltar um processo, use a tela do PJe.");
    }
    if (daOp.every((l) => l.acao === "retirar")) throw new ErroDeUso("A operação " + op + " RETIROU etiquetas: retirar não tem desfazer (pôr de novo trocaria o autor da etiqueta). Use pje etiquetar.");
    if (daOp[0].host !== painel.ctx.host) throw new ErroDeUso("A operação " + op + " foi feita em " + daOp[0].host + "; a sessão de agora é de " + painel.ctx.host + ".");
    const alvos = alvosDoDesfazer(linhas, op);
    if (!alvos.length) {
      m.entregar({ plano: null, aplicar: null }, "Nada a desfazer: a operação " + op + " não pôs etiqueta, ou o que ela pôs já foi tirado.");
      return SAIDA.OK;
    }
    const etiqueta = { id: alvos[0].idTag, nome: alvos[0].etiqueta };
    m.diz("Conferindo " + alvos.length + " processo(s) no PJe…");
    const plano = await preverPlano(
      { painel, idPorCnj: (c) => cli.idPorCnj(c), sessaoViva: () => cli.autenticado() },
      { acao: "retirar", etiqueta, alvos, incluirDeOutros: false, desfaz: op }
    );
    if (plano.aEscrever) gravarPlano(plano);
    m.entregar({ plano: { ...plano, idUsuario: undefined }, aplicar: plano.aEscrever ? "pje aplicar " + plano.id : null }, textoDoPlano(plano, ""));
    return SAIDA.OK;
  });
}

/**
 * GRAVA um plano. DOIS comandos, de propósito: `pje aplicar` (pôr e retirar
 * etiqueta, que têm volta) e `pje aplicar-sem-desfazer` (movimentar e criar
 * etiqueta). Quem libera o `pje aplicar` na lista de permissões de um agente não
 * libera escrita sem volta; cada um RECUSA o plano do outro, dizendo qual é.
 */
function cmdGravar(semDesfazer, args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ painel }) => {
    const id = String(args._[0] || "").trim();
    const plano = lerPlano(id);
    if (!plano) throw new ErroDeUso("Não achei o plano " + (id || "(vazio)") + ". Faça a prévia: pje etiquetar / desetiquetar / desfazer / movimentar");
    if (!!plano.irreversivel !== semDesfazer) {
      throw new ErroDeUso(
        plano.irreversivel
          ? (plano.acao === "movimentar" ? "Este plano MOVIMENTA processos" : 'Este plano CRIA a etiqueta "' + plano.etiqueta.nome + '" no cadastro da unidade') +
              ", e isso não tem desfazer. Grave com:  pje aplicar-sem-desfazer " + plano.id
          : "Este plano tem desfazer: grave com  pje aplicar " + plano.id
      );
    }
    // Conferido ANTES de anunciar: no 1º teste real, a reaplicação imprimia "Pondo a
    // etiqueta…" e só depois "já foi aplicado" — quem lê a 1ª linha acha que gravou.
    const problema = problemaDoPlano(plano, painel.ctx);
    if (problema) throw new ErroDeUso(problema);
    if (plano.acao === "movimentar") return gravarMovimento(m, painel, plano);
    let parar = false;
    const aoCtrlC = () => {
      if (parar) return;
      parar = true;
      m.diz("\nParando depois do processo atual… (o que já foi feito fica registrado)");
    };
    process.on("SIGINT", aoCtrlC);
    let r;
    try {
      m.diz(
        (plano.acao === "por" ? "Pondo" : "Tirando") + ' a etiqueta "' + plano.etiqueta.nome.trim() + '" em ' + plano.aEscrever + " processo(s), um por vez. Ctrl+C para no próximo."
      );
      r = await aplicarPlano(
        {
          painel,
          semDesfazer,
          deveParar: () => parar,
          aoProgresso: (n, total, it) => m.diz("  " + String(n).padStart(String(total).length) + "/" + total + "  " + it.cnj + "  " + (RESULTADO[it.resultado] || it.resultado) + (it.motivo ? " — " + it.motivo : "")),
        },
        plano
      );
    } catch (e) {
      // Os motivos de recusa do plano (vencido, outro PJe, outra pessoa) são de USO.
      if (!e.erroDeRede && !e.sessaoSuspeita) throw new ErroDeUso(e.message);
      throw e;
    } finally {
      process.off("SIGINT", aoCtrlC);
    }
    const ruins = (r.conta["nao-confirmou"] || 0) + (r.conta.falhou || 0) + (r.conta["nao-feito"] || 0);
    const resumo = Object.entries(r.conta).map(([k, n]) => n + " " + (RESULTADO[k] || k)).join(" · ");
    const linhas = ["", "Operação " + r.operacao + ": " + (resumo || "nada a fazer")];
    if (r.interrompida) linhas.push("Interrompida: " + r.interrompida);
    if (r.conta["nao-confirmou"]) linhas.push("NÃO CONFIRMOU = o PJe pode ter gravado. Confira esses processos (pje processo <cnj>) antes de repetir.");
    if (plano.etiqueta.criada) linhas.push('A etiqueta "' + plano.etiqueta.nome + '" nasceu agora no cadastro da unidade (id ' + plano.etiqueta.id + ").");
    if (plano.acao === "por" && r.conta.aplicada) linhas.push("Para desfazer (tira só o que esta operação pôs):  pje desfazer " + r.operacao);
    linhas.push("Registro desta máquina:  pje registro --operacao " + r.operacao);
    m.entregar(
      { operacao: r.operacao, conta: r.conta, interrompida: r.interrompida, etiqueta: plano.etiqueta, itens: r.itens },
      linhas.join("\n")
    );
    if (r.interrompida && /sessão/i.test(r.interrompida)) return SAIDA.SESSAO;
    return ruins ? SAIDA.PARCIAL : SAIDA.OK;
  });
}

export const cmdAplicar = (args, config) => cmdGravar(false, args, config);
export const cmdAplicarSemDesfazer = (args, config) => cmdGravar(true, args, config);

// ---------------------------------------------------------------------------
// Movimentar: pje saidas (lê) · pje movimentar (prévia) · aplicar-sem-desfazer
// ---------------------------------------------------------------------------

/** As saídas de uma fila e se ela anda em lote. Só lê (a fila não é lida inteira). */
export function cmdSaidas(args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ painel }) => {
    if (!um(args.fila)) throw new ErroDeUso('Informe a fila:  pje saidas --fila "<fila>"   (as filas: pje filas)');
    const fila = resolverOuFalhar(await painel.filas(), um(args.fila), "fila");
    const res = await painel.resumoDaFila(fila.nome);
    const saidas = res.instancias.length ? await saidasDaFila(painel, res.instancias) : [];
    const trava = problemaDaFila(res.podeMovimentarEmLote);
    m.entregar(
      { fila: fila.nome, total: res.total, podeMovimentarEmLote: res.podeMovimentarEmLote, saidas },
      [
        "Fila: " + fila.nome.trim() + " (" + res.total + " processos)",
        "Anda em lote: " + (res.podeMovimentarEmLote === true ? "sim" : res.podeMovimentarEmLote === false ? "NÃO" : "não se sabe"),
        trava ? trava : "",
        "",
        saidas.length ? "Saídas (da tarefa desta fila):\n" + saidas.map((s) => '  "' + s + '"').join("\n") : "Nenhuma saída à vista.",
        "",
        saidas.length && !trava ? 'Prévia:  pje movimentar --fila "' + fila.nome.trim() + '" --saida "<saída>" [recortes]' : "",
      ]
        .filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== ""))
        .join("\n")
        .replace(/\n+$/, "")
    );
    return SAIDA.OK;
  });
}

/** A PRÉVIA de movimentar: só lê, grava um plano que só o `aplicar-sem-desfazer` executa. */
export function cmdMovimentar(args, config) {
  const m = modo(args);
  return comPainel(args, config, m, async ({ painel }) => {
    if (!um(args.fila)) throw new ErroDeUso('Movimentar só a partir de uma fila:  pje movimentar --fila "<fila>" --saida "<saída>"   (as saídas: pje saidas --fila "<fila>")');
    if (um(args.etiqueta)) throw new ErroDeUso("Movimentar só a partir de uma FILA (é dela que vem a tarefa de cada processo). Para recortar por etiqueta: --com <etiqueta>.");
    if (!um(args.saida)) throw new ErroDeUso('Diga a saída:  --saida "<saída>"   (as desta fila: pje saidas --fila "' + um(args.fila) + '")');
    const r = await escolherProcessos(painel, args, m);
    if (!r.itens.length) throw new ErroDeUso("Nenhum processo da fila sobrou depois dos recortes.");
    m.diz("Conferindo a fila e a saída no PJe…");
    let plano;
    try {
      plano = await preverMovimento(
        { painel },
        { fila: r.origem.nome, itens: r.itens, podeMovimentarEmLote: r.origem.podeMovimentarEmLote, saidaDigitada: um(args.saida), recorte: recorteDe(args, r.origem) }
      );
    } catch (e) {
      if (e && (e.erroDeRede || e.sessaoSuspeita)) throw e;
      throw new ErroDeUso(e.message);
    }
    if (plano.aEscrever) gravarPlano(plano);
    m.entregar(
      { plano: { ...plano, idUsuario: undefined }, aplicar: plano.aEscrever ? comandoDeGravar(plano) : null, semDesfazer: true },
      textoDoMovimento(plano, r)
    );
    return SAIDA.OK;
  });
}

function textoDoMovimento(plano, r) {
  const linhas = [
    "PRÉVIA (nada foi gravado no PJe): MOVIMENTAR pela saída \"" + plano.saida + '"',
    "Fila: " + plano.fila.trim() + " · " + plano.aEscrever + " de " + r.total + " processos · conectado como " + (plano.perfil || "?"),
  ];
  if (plano.recorte && plano.recorte.filtros.length) linhas.push("Recorte: " + plano.recorte.texto);
  linhas.push(
    "",
    "ATENÇÃO: MOVIMENTAR NÃO TEM DESFAZER. O PJe fecha a tarefa de cada processo por esta saída,",
    "lança os movimentos e segue o fluxo, em seu nome. Para voltar, só pela tela do PJe.",
    ""
  );
  for (const [sit, n] of Object.entries(plano.resumo)) linhas.push("  " + String(n).padStart(5) + "  " + (SITUACAO[sit] || sit));
  const vao = plano.itens.filter((x) => x.situacao === "vai-andar");
  if (vao.length) {
    linhas.push("", "Vão andar:");
    for (const x of vao.slice(0, 40)) linhas.push("  " + x.cnj);
    if (vao.length > 40) linhas.push("  … e mais " + (vao.length - 40) + " (todos no --json)");
  }
  linhas.push("");
  if (plano.aEscrever) {
    linhas.push(
      "Antes de gravar, cada processo é conferido de novo (a tarefa ainda nesta fila, a saída ainda oferecida).",
      "Para gravar no PJe (vale " + Math.round(VALIDADE_DO_PLANO_MS / 60000) + " min, SEM desfazer):  " + comandoDeGravar(plano)
    );
  } else linhas.push("Nada a movimentar.");
  return linhas.join("\n");
}

async function gravarMovimento(m, painel, plano) {
  let parar = false;
  const aoCtrlC = () => {
    if (parar) return;
    parar = true;
    m.diz("\nParando depois do processo atual… (o que já andou fica registrado)");
  };
  process.on("SIGINT", aoCtrlC);
  let r;
  try {
    m.diz("Movimentando " + plano.aEscrever + ' processo(s) pela saída "' + plano.saida + '", um por vez, SEM desfazer. Ctrl+C para no próximo.');
    r = await aplicarMovimento(
      {
        painel,
        semDesfazer: true,
        deveParar: () => parar,
        aoProgresso: (n, total, it) =>
          m.diz(
            "  " + String(n).padStart(String(total).length) + "/" + total + "  " + it.cnj + "  " + (RESULTADO[it.resultado] || it.resultado) +
              (it.destino && it.destino.length ? " → " + it.destino.map((d) => d.trim()).join(" | ") : "") +
              (it.motivo ? " — " + it.motivo : "")
          ),
      },
      plano
    );
  } catch (e) {
    if (!e.erroDeRede && !e.sessaoSuspeita) throw new ErroDeUso(e.message);
    throw e;
  } finally {
    process.off("SIGINT", aoCtrlC);
  }
  const ruins = (r.conta["nao-confirmou"] || 0) + (r.conta.recusado || 0) + (r.conta.falhou || 0) + (r.conta["nao-feito"] || 0);
  const resumo = Object.entries(r.conta).map(([k, n]) => n + " " + (RESULTADO[k] || k)).join(" · ");
  const linhas = ["", "Operação " + r.operacao + ": " + (resumo || "nada a fazer")];
  if (r.interrompida) linhas.push("Interrompida: " + r.interrompida);
  if (r.conta["nao-confirmou"]) linhas.push("NÃO CONFIRMOU = o processo pode ter andado. Confira no PJe (pje processo <cnj>) antes de qualquer coisa.");
  linhas.push("Movimentar não tem desfazer. Registro desta máquina:  pje registro --operacao " + r.operacao);
  m.entregar({ operacao: r.operacao, conta: r.conta, interrompida: r.interrompida, itens: r.itens }, linhas.join("\n"));
  if (r.interrompida && /sessão/i.test(r.interrompida)) return SAIDA.SESSAO;
  return ruins ? SAIDA.PARCIAL : SAIDA.OK;
}

// ---------------------------------------------------------------------------
// pje registro (local: não fala com o PJe)
// ---------------------------------------------------------------------------

export function cmdRegistro(args) {
  const m = modo(args);
  const linhas = lerRegistro();
  const op = um(args.operacao);
  if (op) {
    const daOp = linhas.filter((l) => l.operacao === op);
    m.entregar(
      { operacao: op, linhas: daOp },
      daOp.length
        ? tabela(
            daOp.map((l) => ({ ...l, r: RESULTADO[l.resultado] || l.resultado, q: dataHora(Date.parse(l.quando)) })),
            [
              { chave: "q", titulo: "Quando" },
              { chave: "acao", titulo: "Ação" },
              { chave: "cnj", titulo: "Processo" },
              { chave: "r", titulo: "Resultado" },
              { chave: "motivo", titulo: "Motivo", max: 60 },
            ]
          )
        : "Nada registrado para a operação " + op + "."
    );
    return SAIDA.OK;
  }
  const porOp = new Map();
  for (const l of linhas) {
    const o =
      porOp.get(l.operacao) ||
      {
        operacao: l.operacao,
        quando: l.quando,
        acao: l.desfaz ? "desfazer " + l.desfaz : l.acao,
        // Movimentar não tem etiqueta: a coluna diz a fila e a saída.
        etiqueta: l.acao === "movimentar" ? String(l.fila || "").trim() + " → " + l.saida : l.etiqueta,
        host: l.host,
        conta: {},
      };
    if (l.criou) o.criou = l.etiqueta;
    o.conta[l.resultado] = (o.conta[l.resultado] || 0) + 1;
    porOp.set(l.operacao, o);
  }
  const ops = [...porOp.values()].slice(-30).reverse();
  m.entregar(
    { operacoes: ops },
    ops.length
      ? tabela(
          ops.map((o) => ({
            ...o,
            q: dataHora(Date.parse(o.quando)),
            e: String(o.etiqueta || "").trim(),
            c: Object.entries(o.conta).map(([k, n]) => n + " " + (RESULTADO[k] || k)).join(", "),
          })),
          [
            { chave: "operacao", titulo: "Operação" },
            { chave: "q", titulo: "Quando" },
            { chave: "acao", titulo: "Ação" },
            { chave: "e", titulo: "Etiqueta", max: 30 },
            { chave: "c", titulo: "Resultado", max: 50 },
          ]
        ) + "\n\nDetalhe:  pje registro --operacao <id>"
      : "Nenhuma operação de etiqueta registrada nesta máquina."
  );
  return SAIDA.OK;
}
