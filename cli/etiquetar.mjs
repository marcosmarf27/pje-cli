// Pôr e retirar etiqueta pelo terminal — a ÚNICA escrita do `pje` no PJe.
//
// O DESENHO É PRÉVIA → PLANO → APLICAR, e não uma flag `--confirmar`. Num CLI que
// um agente (Claude Code, Codex) dirige, a flag não é gesto humano: o agente a
// acrescenta sozinho. O gesto real é o pedido de permissão da ferramenta, e para
// ele valer a escrita precisa de um COMANDO PRÓPRIO:
//   - `pje etiquetar` / `pje desetiquetar` / `pje desfazer` SÓ LEEM: conferem cada
//     processo no PJe e gravam um PLANO, com um id;
//   - `pje aplicar <plano>` é o único comando que escreve, e só executa um plano,
//     uma vez, dentro da validade. Quem libera "pje etiquetar" na lista de
//     permissões do agente não liberou "pje aplicar".
//
// As guardas são as da extensão (`src/lote.js`) e do app (`etiquetas-pje.ts`),
// medidas no TJCE 2.9.7.0 (15/09/2026):
// - o nome vai CRU e só se estiver no cadastro lido AGORA — nome que não casa
//   exatamente faz o PJe CRIAR etiqueta nova para a unidade inteira. Criar só com
//   `--criar` (pedido explícito), num plano marcado `irreversivel` que o `pje
//   aplicar` RECUSA: ele vai pelo `pje aplicar-sem-desfazer` (o desfazer tira a
//   etiqueta dos processos, mas ela fica no cadastro — não há rota para apagá-la).
//   A regra do nome novo é a da extensão (`nomeDeEtiquetaNova`), e o que segue
//   depois do 1º envio é o nome e o id que o PJe GRAVOU, relidos no cadastro;
// - "já tem" é a regra do PJe (maiúsculas, sem aparar), conferida antes: vincular
//   de novo responde 500;
// - sucesso é a RELEITURA mostrando a etiqueta em nome de quem está conectado,
//   nunca o status (o 500 não separa "já tinha" de recusa; um 200 não prova nada);
// - `inserir` com `idProcesso` TEXTO, `remover` com NÚMERO (no `painel.mjs`);
// - retirar é por ID e EXATO; a de colega e a AUTOMÁTICA (`idUsuario` nulo, os
//   Filtros do PJe) só saem com `--incluir-de-outros`;
// - DESFAZER tira só o que a operação pôs e que ainda está em nome de quem está
//   conectado. Retirar não tem desfazer: re-pôr trocaria o autor da etiqueta;
// - um por vez, e falha DEPOIS do envio nunca é "não feito" nem é re-tentada.
//
// O registro (`registro-etiquetas.jsonl`) e os planos moram na pasta do `pje`,
// fora do repositório. Sem cookie, sem conteúdo de autos.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pastaBase } from "./config.mjs";
import { mesmaEtiqueta } from "./painel.mjs";
import { normalizar } from "./filtros.mjs";

export const VALIDADE_DO_PLANO_MS = 60 * 60 * 1000;
export const CONCORRENCIA_DA_PREVIA = 3;

export function caminhosDasEtiquetas(base = pastaBase()) {
  return {
    planos: path.join(base, "planos"),
    registro: path.join(base, "registro-etiquetas.jsonl"),
    registroMovimentacoes: path.join(base, "registro-movimentacoes.jsonl"),
  };
}

/**
 * O nome de uma etiqueta NOVA, ou o problema dele. A regra da extensão
 * (`nomeDeEtiquetaNova` do lote.js): espaços juntados e aparados, de 2 a 80
 * caracteres, sem caractere de controle. Inválido é recusado ANTES de escrever.
 */
export function nomeDeEtiquetaNova(txt) {
  const nome = String(txt == null ? "" : txt).replace(/\s+/g, " ").trim();
  if (nome.length < 2) return { problema: "o nome da etiqueta nova precisa de ao menos 2 caracteres" };
  if (nome.length > 80) return { problema: "o nome da etiqueta nova passa de 80 caracteres" };
  for (const c of nome) {
    const n = c.charCodeAt(0);
    if (n < 32 || n === 127) return { problema: "o nome da etiqueta nova tem caractere que não é de nome" };
  }
  return { nome };
}

/** As do cadastro que se parecem com o nome novo (contêm ou estão contidas, sem acento e caixa). Puro. */
export function parecidas(cadastro, nome) {
  const n = normalizar(nome);
  if (n.length < 3) return [];
  return cadastro.filter((t) => {
    const c = normalizar(t.nome);
    return c && (c.includes(n) || n.includes(c));
  }).slice(0, 12);
}

const ehNaoEncontrado = (e) => /não foi encontrado/i.test(String((e && e.message) || e));
const ehDeSessaoOuRede = (e) => !!(e && (e.sessaoSuspeita || e.erroDeRede));

// ---------------------------------------------------------------------------
// Planos
// ---------------------------------------------------------------------------

export function gravarPlano(plano, base) {
  const { planos } = caminhosDasEtiquetas(base);
  fs.mkdirSync(planos, { recursive: true });
  const arq = path.join(planos, plano.id + ".json");
  const tmp = arq + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(plano, null, 2), "utf8");
  fs.renameSync(tmp, arq);
  // Planos com mais de 7 dias saem: são de operações encerradas ou abandonadas.
  try {
    for (const f of fs.readdirSync(planos)) {
      const p = path.join(planos, f);
      if (/\.json$/.test(f) && Date.now() - fs.statSync(p).mtimeMs > 7 * 86400000) fs.unlinkSync(p);
    }
  } catch {
    /* limpeza é melhor esforço */
  }
  return arq;
}

export function lerPlano(id, base) {
  if (!/^[0-9a-f]{8}$/.test(String(id))) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(caminhosDasEtiquetas(base).planos, id + ".json"), "utf8"));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Registro
// ---------------------------------------------------------------------------

// As movimentações ficam num arquivo à parte (`registro-movimentacoes.jsonl`): são
// outra natureza de escrita (sem desfazer), e o `pje registro` junta os dois.
export function registrar(linha, base) {
  const c = caminhosDasEtiquetas(base);
  const arq = linha && linha.acao === "movimentar" ? c.registroMovimentacoes : c.registro;
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  fs.appendFileSync(arq, JSON.stringify(linha) + "\n", "utf8");
}

export function lerRegistro(base) {
  const c = caminhosDasEtiquetas(base);
  const out = [];
  for (const arq of [c.registro, c.registroMovimentacoes]) {
    let texto = "";
    try {
      texto = fs.readFileSync(arq, "utf8");
    } catch {
      continue;
    }
    for (const l of texto.split("\n")) {
      if (!l.trim()) continue;
      try {
        out.push(JSON.parse(l));
      } catch {
        /* linha partida (gravação interrompida): as outras valem */
      }
    }
  }
  return out.sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
}

/**
 * O que DESFAZER de uma operação: cada processo em que ela PÔS a etiqueta
 * (`aplicada`, com o id) e que nenhum desfazer posterior já resolveu. Puro.
 */
export function alvosDoDesfazer(linhas, operacao) {
  const resolvidos = new Set(
    linhas
      .filter((l) => l.desfaz === operacao && (l.resultado === "retirada" || l.resultado === "ja-nao-estava"))
      .map((l) => l.cnj)
  );
  const vistos = new Set();
  const out = [];
  for (const l of linhas) {
    if (l.operacao !== operacao || l.acao !== "por" || l.resultado !== "aplicada") continue;
    if (!l.idProcesso || !Number.isSafeInteger(l.idTag) || resolvidos.has(l.cnj) || vistos.has(l.cnj)) continue;
    vistos.add(l.cnj);
    out.push({ cnj: l.cnj, idProcesso: l.idProcesso, idTag: l.idTag, etiqueta: l.etiqueta });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Prévia
// ---------------------------------------------------------------------------

/**
 * Situação de UM processo diante da ação, pelas etiquetas que ele tem AGORA. Puro.
 * pôr:      vai-receber | ja-tem
 * retirar:  vai-sair | nao-tem | de-colega | automatica   (os dois últimos viram
 *           `vai-sair` com `incluirDeOutros`, e o `quem` continua dito)
 */
export function situacaoDoProcesso(acao, atuais, etiqueta, idUsuario, incluirDeOutros) {
  if (acao === "por") {
    return atuais.some((t) => mesmaEtiqueta(t.nome, etiqueta.nome)) ? { situacao: "ja-tem" } : { situacao: "vai-receber" };
  }
  const t = atuais.find((x) => x.idTag === etiqueta.id);
  if (!t) return { situacao: "nao-tem" };
  const quem = t.idUsuario === idUsuario ? "voce" : t.idUsuario === null ? "automatica" : "colega";
  if (quem === "voce" || incluirDeOutros) return { situacao: "vai-sair", quem };
  return { situacao: quem === "automatica" ? "automatica" : "de-colega", quem };
}

/**
 * Confere cada processo no PJe e devolve o PLANO (ainda não gravado).
 * deps: { painel, idPorCnj(cnj), sessaoViva() → Promise<boolean>, agora() }
 * pedido: { acao: "por"|"retirar", etiqueta: {id, nome} (já resolvida contra o
 *           cadastro), cnjs, incluirDeOutros, desfaz: operação | null,
 *           alvos: [{cnj, idProcesso}] (só no desfazer) }
 */
export async function preverPlano(deps, pedido) {
  const { painel } = deps;
  const agora = deps.agora ? deps.agora() : new Date();
  const eu = await painel.usuario();
  if (eu.idUsuario === null) throw new Error("Não consegui confirmar quem está conectado ao PJe. Nada foi planejado.");
  const cadastro = await painel.cadastroDeEtiquetas();
  const criar = pedido.acao === "por" && !!pedido.etiqueta.criar;
  if (criar) exigirAusente(cadastro, pedido.etiqueta.nome);
  else exigirNoCadastro(cadastro, pedido.etiqueta, pedido.acao);

  const lista = pedido.alvos ? pedido.alvos.map((a) => a.cnj) : [...new Set(pedido.cnjs.map(String))];
  const idsDados = new Map((pedido.alvos || []).map((a) => [a.cnj, a.idProcesso]));
  const itens = new Array(lista.length);
  let viva = null;
  let proximo = 0;
  let falha = null;
  const trabalhar = async () => {
    while (!falha && proximo < lista.length) {
      const i = proximo++;
      const cnj = lista[i];
      try {
        const idProcesso = idsDados.get(cnj) || String(await deps.idPorCnj(cnj)).trim();
        if (!/^\d{1,18}$/.test(idProcesso)) throw new Error("o PJe devolveu um id de processo inesperado");
        const atuais = await painel.etiquetasDoProcesso(idProcesso);
        itens[i] = { cnj, idProcesso, ...situacaoDoProcesso(pedido.acao, atuais, pedido.etiqueta, eu.idUsuario, !!pedido.incluirDeOutros) };
      } catch (e) {
        if (ehNaoEncontrado(e)) {
          // "Não foi encontrado" só vale com a sessão VIVA: com o login caído, a
          // rota que confere o número devolve página sem número e o erro sai igual.
          if (viva === null) viva = await deps.sessaoViva().catch(() => false);
          if (viva) {
            itens[i] = { cnj, idProcesso: null, situacao: "nao-encontrado" };
            continue;
          }
          falha = new Error("A sessão do PJe não está ativa. Rode `pje login` e repita.");
          falha.sessao = true;
          return;
        }
        falha = e;
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCORRENCIA_DA_PREVIA, lista.length) }, trabalhar));
  if (falha) throw falha;

  const conta = {};
  for (const it of itens) conta[it.situacao] = (conta[it.situacao] || 0) + 1;
  const alvo = pedido.acao === "por" ? "vai-receber" : "vai-sair";
  return {
    versao: 1,
    id: crypto.randomBytes(4).toString("hex"),
    criadoEm: agora.toISOString(),
    expiraEm: new Date(agora.getTime() + VALIDADE_DO_PLANO_MS).toISOString(),
    host: painel.ctx.host,
    base: painel.ctx.base,
    perfil: eu.perfil,
    idUsuario: eu.idUsuario,
    acao: pedido.acao,
    etiqueta: criar ? { id: null, nome: pedido.etiqueta.nome, criar: true } : { id: pedido.etiqueta.id, nome: pedido.etiqueta.nome },
    // CRIAR deixa a etiqueta no cadastro da unidade para sempre: o plano vai pelo
    // `pje aplicar-sem-desfazer`, nunca pelo `pje aplicar` (ver aplicarPlano).
    irreversivel: criar,
    parecidas: criar ? parecidas(cadastro, pedido.etiqueta.nome).map((t) => ({ id: t.id, nome: t.nome })) : undefined,
    incluirDeOutros: !!pedido.incluirDeOutros,
    desfaz: pedido.desfaz || null,
    // De onde vieram os processos e com que recorte: a prévia DIZ o recorte, para
    // quem aprova ver que "--parado-ha 180" foi aplicado (e não a fila inteira).
    recorte: pedido.recorte || null,
    itens,
    resumo: conta,
    aEscrever: itens.filter((x) => x.situacao === alvo).length,
    aplicadoEm: null,
  };
}

/**
 * A etiqueta tem de estar no cadastro EXATAMENTE como veio (o mesmo id e o mesmo
 * nome cru). Para PÔR, um nome que outra etiqueta do cadastro também tem é recusado:
 * o `inserir` vai pelo nome, e o PJe escolheria uma das duas.
 */
export function exigirNoCadastro(cadastro, etiqueta, acao) {
  const mesma = cadastro.find((t) => t.id === etiqueta.id);
  if (!mesma || mesma.nome !== etiqueta.nome) {
    throw new Error('A etiqueta "' + String(etiqueta.nome).trim() + '" não está mais no cadastro da unidade no PJe, como estava. Confira com: pje etiquetas');
  }
  if (acao === "por" && cadastro.filter((t) => t.nome === etiqueta.nome).length > 1) {
    throw new Error(
      'Há mais de uma etiqueta chamada "' + etiqueta.nome.trim() + '" no cadastro da unidade, e o PJe põe pelo NOME: ele escolheria uma delas. Ponha esta pela tela do PJe.'
    );
  }
}

/**
 * Para CRIAR, o nome não pode existir no cadastro — nem com outra caixa, nem sem
 * acento: aí vale a do cadastro, nunca uma quase-gêmea (a regra da extensão).
 */
export function exigirAusente(cadastro, nome) {
  const gemea = cadastro.find((t) => normalizar(t.nome) === normalizar(nome));
  if (gemea) {
    throw new Error('A etiqueta "' + gemea.nome.trim() + '" já existe no cadastro (id ' + gemea.id + "): use-a, sem criar outra quase igual.");
  }
}

// ---------------------------------------------------------------------------
// Aplicar
// ---------------------------------------------------------------------------

/** Por que o plano não pode ser aplicado agora, ou `null`. Puro (o resto confere com o PJe). */
export function problemaDoPlano(plano, ctx, agora = new Date()) {
  if (!plano) return "Não achei este plano. Faça a prévia de novo (pje etiquetar / desetiquetar / desfazer).";
  if (plano.versao !== 1) return "Este plano é de outra versão do pje. Faça a prévia de novo.";
  if (plano.aplicadoEm) return "Este plano já foi aplicado em " + plano.aplicadoEm + ". Faça uma prévia nova.";
  if (Date.parse(plano.expiraEm) < agora.getTime()) return "Este plano venceu (vale 1 hora). Faça a prévia de novo: o PJe pode ter mudado.";
  if (plano.host !== ctx.host || plano.base !== ctx.base) return "Este plano é de outro PJe (" + plano.host + "/" + plano.base + "). A sessão de agora é de " + ctx.host + "/" + ctx.base + ".";
  return null;
}

/**
 * EXECUTA o plano, um processo por vez. Para entre um e outro quando `deveParar()`
 * diz que sim (Ctrl+C) ou quando a sessão ou a rede caem; o que já foi feito fica
 * feito e registrado.
 * deps: { painel, base, agora(), deveParar(), aoProgresso(feitos, total, item) }
 */
export async function aplicarPlano(deps, plano) {
  const { painel } = deps;
  const quando = () => (deps.agora ? deps.agora() : new Date()).toISOString();
  const p = problemaDoPlano(plano, painel.ctx, deps.agora ? deps.agora() : new Date());
  if (p) throw new Error(p);
  // O COMANDO CERTO para o plano: o que não tem desfazer completo (criar etiqueta)
  // só pelo `pje aplicar-sem-desfazer` — a permissão dada ao `pje aplicar` numa lista
  // de permissões de agente não pode passar a cobrir escrita sem volta.
  if (!!plano.irreversivel !== !!deps.semDesfazer) {
    throw new Error(
      plano.irreversivel
        ? 'Este plano CRIA a etiqueta "' + plano.etiqueta.nome + '" no cadastro da unidade, e ela fica lá mesmo se você desfizer. Grave com:  pje aplicar-sem-desfazer ' + plano.id
        : "Este plano tem desfazer: grave com  pje aplicar " + plano.id
    );
  }
  const eu = await painel.usuario();
  if (eu.idUsuario === null || eu.idUsuario !== plano.idUsuario) {
    throw new Error("A sessão de agora não é a de quem fez a prévia. Faça a prévia de novo.");
  }
  const cadastro = await painel.cadastroDeEtiquetas();
  let idsAntes = null;
  if (plano.etiqueta.criar) {
    const exata = cadastro.find((t) => t.nome === plano.etiqueta.nome);
    if (exata) {
      // Alguém a criou depois da prévia, com o mesmo nome: usa-se a do cadastro.
      plano.etiqueta = { id: exata.id, nome: exata.nome };
      exigirNoCadastro(cadastro, plano.etiqueta, "por");
    } else {
      exigirAusente(cadastro, plano.etiqueta.nome);
      idsAntes = new Set(cadastro.map((t) => t.id));
    }
  } else exigirNoCadastro(cadastro, plano.etiqueta, plano.acao);

  // Marca o plano ANTES da primeira escrita: uma segunda execução (o agente que
  // repete o comando) não pode aplicar de novo o que esta já pode ter aplicado.
  plano.aplicadoEm = quando();
  gravarPlano(plano, deps.base);

  const alvo = plano.acao === "por" ? "vai-receber" : "vai-sair";
  const fila = plano.itens.filter((x) => x.situacao === alvo);
  const itens = [];
  let interrompida = null;
  for (let i = 0; i < fila.length; i++) {
    const it = fila[i];
    if (interrompida === null && deps.deveParar && deps.deveParar()) interrompida = "Você parou a operação.";
    if (interrompida !== null) {
      itens.push({ cnj: it.cnj, resultado: "nao-feito", motivo: null });
      continue;
    }
    let enviou = false;
    let r;
    try {
      if (idsAntes) {
        // A 1ª vez da etiqueta NOVA: o PJe a cria no `inserir`. Daqui em diante vale o
        // nome e o id que ele GRAVOU (relidos no cadastro): se ele normalizar o nome,
        // reenviar o digitado criaria outra etiqueta a cada processo.
        r = await porUmCriando(painel, it, plano, eu, idsAntes, () => (enviou = true));
        idsAntes = null;
        if (r.resultado !== "aplicada") {
          interrompida = "A criação da etiqueta não se confirmou no PJe (" + (r.motivo || r.resultado) + "). Parei antes dos outros processos: confira no PJe.";
        }
      } else {
        r = plano.acao === "por" ? await porUm(painel, it, plano, eu, () => (enviou = true)) : await retirarUm(painel, it, plano, eu, () => (enviou = true));
      }
    } catch (e) {
      if (idsAntes) {
        idsAntes = null;
        interrompida = interrompida || "A criação da etiqueta não se confirmou no PJe. Parei antes dos outros processos: confira no PJe.";
      }
      if (ehDeSessaoOuRede(e)) {
        interrompida = e.sessaoSuspeita
          ? "A sessão do PJe parece ter caído (" + e.message + "). Confira com `pje status`."
          : "A conexão com o PJe falhou (" + e.message + ").";
      }
      // Falha DEPOIS do envio nunca é "não feito": o PJe pode ter recebido.
      r = enviou
        ? { resultado: "nao-confirmou", motivo: "não deu para conferir no PJe se a operação entrou: confira o processo antes de repetir" }
        : { resultado: interrompida ? "nao-feito" : "falhou", motivo: interrompida ? null : String((e && e.message) || e) };
    }
    itens.push({ cnj: it.cnj, ...r });
    if (r.resultado !== "nao-feito") {
      try {
        registrar(
          {
            acao: plano.acao,
            operacao: plano.id,
            desfaz: plano.desfaz || undefined,
            quando: quando(),
            host: plano.host,
            perfil: plano.perfil,
            etiqueta: plano.etiqueta.nome,
            cnj: it.cnj,
            idProcesso: it.idProcesso,
            resultado: r.resultado,
            idTag: r.idTag ?? plano.etiqueta.id,
            idProcessoTag: r.idProcessoTag ?? null,
            criou: r.criou || undefined,
            motivo: r.motivo || null,
          },
          deps.base
        );
      } catch {
        /* o registro em disco é melhor esforço: a saída do comando também diz tudo */
      }
    }
    if (deps.aoProgresso) deps.aoProgresso(i + 1, fila.length, itens[itens.length - 1]);
  }
  const conta = {};
  for (const x of itens) conta[x.resultado] = (conta[x.resultado] || 0) + 1;
  plano.resultado = { conta, interrompida, terminouEm: quando() };
  try {
    gravarPlano(plano, deps.base);
  } catch {
    /* idem */
  }
  return { operacao: plano.id, itens, interrompida, conta };
}

/**
 * Pôr a etiqueta NOVA no 1º processo: o `inserir` com o nome desconhecido faz o PJe
 * criá-la. Quem diz que ela NASCEU é o cadastro relido (uma etiqueta que não estava
 * lá, com o mesmo nome sem acento e caixa); daí em diante o plano segue com o nome e
 * o id dela. Nascida e no processo em nome de quem está conectado = `aplicada`.
 */
async function porUmCriando(painel, it, plano, eu, idsAntes, marcarEnvio) {
  marcarEnvio();
  const { status } = await painel.vincularEtiqueta(it.idProcesso, plano.etiqueta.nome);
  const novas = (await painel.cadastroDeEtiquetas()).filter((t) => !idsAntes.has(t.id) && normalizar(t.nome) === normalizar(plano.etiqueta.nome));
  if (novas.length !== 1) {
    return {
      resultado: "nao-confirmou",
      motivo: novas.length
        ? "apareceram " + novas.length + " etiquetas novas com esse nome no cadastro"
        : status === 200
          ? "o PJe respondeu, mas a etiqueta nova não apareceu no cadastro"
          : "o PJe recusou (HTTP " + status + ")",
    };
  }
  plano.etiqueta = { id: novas[0].id, nome: novas[0].nome, criada: true };
  const noProcesso = (await painel.etiquetasDoProcesso(it.idProcesso)).find((t) => t.idTag === novas[0].id);
  if (noProcesso && noProcesso.idUsuario === eu.idUsuario) {
    return { resultado: "aplicada", motivo: null, idTag: noProcesso.idTag, idProcessoTag: noProcesso.idProcessoTag, criou: true };
  }
  return { resultado: "nao-confirmou", motivo: "a etiqueta nasceu no cadastro, mas não apareceu no processo em seu nome" };
}

async function porUm(painel, it, plano, eu, marcarEnvio) {
  const antes = await painel.etiquetasDoProcesso(it.idProcesso);
  if (antes.some((t) => mesmaEtiqueta(t.nome, plano.etiqueta.nome))) return { resultado: "ja-tinha", motivo: null };
  marcarEnvio();
  const { status } = await painel.vincularEtiqueta(it.idProcesso, plano.etiqueta.nome);
  const depois = await painel.etiquetasDoProcesso(it.idProcesso);
  const nova = depois.find((t) => t.nome === plano.etiqueta.nome) || depois.find((t) => mesmaEtiqueta(t.nome, plano.etiqueta.nome));
  if (nova && nova.idUsuario === eu.idUsuario) return { resultado: "aplicada", motivo: null, idTag: nova.idTag, idProcessoTag: nova.idProcessoTag };
  if (nova) return { resultado: "ja-tinha", motivo: "outra pessoa pôs a mesma etiqueta ao mesmo tempo" };
  return {
    resultado: "nao-confirmou",
    motivo: status === 200 ? "o PJe respondeu, mas a etiqueta não apareceu no processo" : "o PJe recusou (HTTP " + status + ")",
  };
}

async function retirarUm(painel, it, plano, eu, marcarEnvio) {
  const atual = (await painel.etiquetasDoProcesso(it.idProcesso)).find((t) => t.idTag === plano.etiqueta.id);
  if (!atual) return { resultado: "ja-nao-estava", motivo: null };
  // De quem é AGORA, não na prévia: no desfazer e sem `--incluir-de-outros`, só a de quem está conectado sai.
  if (atual.idUsuario !== eu.idUsuario && !plano.incluirDeOutros) {
    return { resultado: "nao-mexi", motivo: atual.idUsuario === null ? "a etiqueta é automática (Filtros do PJe)" : "a etiqueta está no processo em nome de outra pessoa" };
  }
  marcarEnvio();
  const { status } = await painel.desvincularEtiqueta(it.idProcesso, plano.etiqueta.id);
  const continua = (await painel.etiquetasDoProcesso(it.idProcesso)).some((t) => t.idTag === plano.etiqueta.id);
  if (!continua) return { resultado: "retirada", motivo: null };
  return {
    resultado: "nao-confirmou",
    motivo: status === 200 ? "o PJe respondeu, mas a etiqueta continua no processo" : "o PJe recusou (HTTP " + status + ")",
  };
}
