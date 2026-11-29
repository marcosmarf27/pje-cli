// MOVIMENTAR processos pelo terminal: fechar a tarefa de cada processo por UMA
// saída escolhida, em lote. É escrita SEM DESFAZER — o PJe anda o processo no fluxo,
// lança os movimentos pendentes e grava quem está conectado como responsável.
//
// O desenho é o do etiquetar (prévia → plano → gravar), com duas diferenças:
// - o plano é `irreversivel` e só se grava pelo `pje aplicar-sem-desfazer` (o `pje
//   aplicar`, que uma lista de permissões de agente pode ter liberado para as
//   etiquetas, o RECUSA);
// - nenhum `desfazer` existe, e o `pje desfazer` de uma movimentação é recusado.
//
// As guardas são as do `desktop/motor/movimentar-pje.ts` e do `src/lote.js` (pelo
// fonte do PJe, `FluxoService.finalizarTarefa`), mais as desta primeira versão:
// - SÓ a partir de uma FILA, e só fila com `podeMovimentarEmLote === true` (a mesma
//   trava da tela do PJe; `null`, sem o dado, também recusa). Relida no ato de gravar;
// - a saída é resolvida contra as transições da tarefa (`problemaDaSaida`: vazia
//   viraria a `DEFAULT_TRANSITION`; barra não passa) e RELIDA em cada processo, com
//   igualdade exata;
// - o casamento é pela INSTÂNCIA da tarefa (`idTaskInstance`), nunca pelo nome: a
//   instância tem de estar na fila relida E aberta no `historicoTarefas`;
// - sucesso é a RELEITURA (a instância fechou). O 200 do sucesso vem VAZIO, igual à
//   sessão morta. Falha depois do envio é "não confirmou" — nunca "não feito" — e
//   NUNCA se repete;
// - ENQUANTO A ROTA NÃO FOR MEDIDA NUM PJe REAL, qualquer "não confirmou" ou
//   "recusado" PARA O LOTE (o resto fica "não feito"), e o registro guarda o status
//   HTTP e o tempo de cada envio — é o que falta medir.

import crypto from "node:crypto";
import { problemaDaSaida } from "./painel.mjs";
import { resolverNome, fraseDoNaoResolvido } from "./filtros.mjs";
import { VALIDADE_DO_PLANO_MS, gravarPlano, registrar, problemaDoPlano } from "./etiquetar.mjs";

/** Quantas instâncias a prévia lê para conhecer as saídas (elas são do nó do fluxo). */
export const AMOSTRA_DE_SAIDAS = 3;

const ehDeSessaoOuRede = (e) => !!(e && (e.sessaoSuspeita || e.erroDeRede));

/** As saídas de uma fila, pela amostra das primeiras instâncias, sem repetir. */
export async function saidasDaFila(painel, instancias) {
  const saidas = [];
  for (const id of instancias.slice(0, AMOSTRA_DE_SAIDAS)) {
    for (const s of await painel.saidasDaTarefa(id)) if (!saidas.includes(s)) saidas.push(s);
  }
  return saidas;
}

/** Por que esta fila não anda em lote, ou `null`. */
export function problemaDaFila(podeMovimentarEmLote) {
  if (podeMovimentarEmLote === true) return null;
  if (podeMovimentarEmLote === false) {
    return "O PJe não deixa movimentar esta fila em lote (a tela dele diz o mesmo): costuma ser tarefa com formulário, como a data numa designação de audiência. Mova pela tela do PJe.";
  }
  return "Não consegui saber se esta fila anda em lote (o PJe não disse). Por segurança, nada será movimentado: mova pela tela do PJe.";
}

/**
 * A PRÉVIA: confere a fila, a saída e a instância de cada processo, e devolve o
 * plano (ainda não gravado). Só lê.
 * pedido: { fila (nome CRU), itens (da leitura da fila, já recortados),
 *           podeMovimentarEmLote, saidaDigitada, recorte }
 */
export async function preverMovimento(deps, pedido) {
  const { painel } = deps;
  const agora = deps.agora ? deps.agora() : new Date();
  const eu = await painel.usuario();
  if (eu.idUsuario === null) throw new Error("Não consegui confirmar quem está conectado ao PJe. Nada foi planejado.");
  const p = problemaDaFila(pedido.podeMovimentarEmLote);
  if (p) throw new Error(p);
  const comInstancia = pedido.itens.filter((x) => x.idTaskInstance !== null && x.idTaskInstance !== undefined);
  if (!comInstancia.length) throw new Error("Nenhum processo da fila veio com a instância da tarefa: nada a movimentar.");
  const saidas = await saidasDaFila(painel, comInstancia.map((x) => x.idTaskInstance));
  if (!saidas.length) throw new Error("A tarefa desta fila não tem saídas que o PJe mostre por aqui. Mova pela tela do PJe.");
  const r = resolverNome(saidas.map((nome) => ({ nome })), pedido.saidaDigitada);
  if (!r.item) {
    throw new Error(
      fraseDoNaoResolvido(r, "saída", pedido.saidaDigitada).replace(/\nPara ver todas: pje [a-z]+$/, "") +
        "\nAs saídas desta fila:\n" + saidas.map((s) => '  "' + s + '"').join("\n")
    );
  }
  const saida = r.item.nome;
  const problema = problemaDaSaida(saida);
  if (problema) throw new Error("Esta saída não pode ir por aqui: " + problema + ".");

  const vistos = new Set();
  const itens = [];
  for (const x of pedido.itens) {
    if (vistos.has(x.cnj)) continue;
    vistos.add(x.cnj);
    itens.push(
      x.idTaskInstance
        ? { cnj: x.cnj, idProcesso: x.idProcesso, idTaskInstance: x.idTaskInstance, situacao: "vai-andar" }
        : { cnj: x.cnj, idProcesso: x.idProcesso, idTaskInstance: null, situacao: "sem-instancia" }
    );
  }
  const conta = {};
  for (const it of itens) conta[it.situacao] = (conta[it.situacao] || 0) + 1;
  return {
    versao: 1,
    id: crypto.randomBytes(4).toString("hex"),
    criadoEm: agora.toISOString(),
    expiraEm: new Date(agora.getTime() + VALIDADE_DO_PLANO_MS).toISOString(),
    host: painel.ctx.host,
    base: painel.ctx.base,
    perfil: eu.perfil,
    idUsuario: eu.idUsuario,
    acao: "movimentar",
    irreversivel: true,
    fila: pedido.fila,
    saida,
    saidasDaFila: saidas,
    recorte: pedido.recorte || null,
    itens,
    resumo: conta,
    aEscrever: conta["vai-andar"] || 0,
    aplicadoEm: null,
  };
}

/**
 * GRAVA: movimenta um processo por vez. deps: { painel, base, agora(), deveParar(),
 * aoProgresso(feitos, total, item), semDesfazer }.
 */
export async function aplicarMovimento(deps, plano) {
  const { painel } = deps;
  const quando = () => (deps.agora ? deps.agora() : new Date()).toISOString();
  const p = problemaDoPlano(plano, painel.ctx, deps.agora ? deps.agora() : new Date());
  if (p) throw new Error(p);
  if (plano.acao !== "movimentar" || !plano.irreversivel) throw new Error("Este plano não é de movimentar.");
  if (!deps.semDesfazer) throw new Error("Movimentar não tem desfazer: grave com  pje aplicar-sem-desfazer " + plano.id);
  const eu = await painel.usuario();
  if (eu.idUsuario === null || eu.idUsuario !== plano.idUsuario) throw new Error("A sessão de agora não é a de quem fez a prévia. Faça a prévia de novo.");
  if (problemaDaSaida(plano.saida)) throw new Error("A saída do plano não pode ir por aqui: " + problemaDaSaida(plano.saida) + ".");

  // A fila RELIDA agora: a trava do lote e as instâncias que ela ainda lista.
  const lida = await painel.processosDaFila(plano.fila);
  const pf = problemaDaFila(lida.podeMovimentarEmLote);
  if (pf) throw new Error(pf);
  const naFila = new Set(lida.itens.map((x) => x.idTaskInstance).filter((x) => x !== null));

  plano.aplicadoEm = quando();
  gravarPlano(plano, deps.base);

  const fila = plano.itens.filter((x) => x.situacao === "vai-andar");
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
      r = await moverUm(painel, it, plano, naFila, () => (enviou = true));
    } catch (e) {
      if (ehDeSessaoOuRede(e)) {
        interrompida = e.sessaoSuspeita
          ? "A sessão do PJe parece ter caído (" + e.message + "). Confira com `pje status`."
          : "A conexão com o PJe falhou (" + e.message + ").";
      }
      r = enviou
        ? { resultado: "nao-confirmou", motivo: "não deu para conferir no PJe se o processo andou: confira antes de qualquer coisa" }
        : { resultado: interrompida ? "nao-feito" : "falhou", motivo: interrompida ? null : String((e && e.message) || e) };
    }
    // Enquanto a rota não for medida num PJe real, o que não se confirmou PARA o lote.
    if ((r.resultado === "nao-confirmou" || r.resultado === "recusado") && interrompida === null) {
      interrompida = "O PJe não confirmou a movimentação de " + it.cnj + ". Parei antes dos outros: confira esse processo no PJe.";
    }
    itens.push({ cnj: it.cnj, ...r });
    if (r.resultado !== "nao-feito") {
      try {
        registrar(
          {
            acao: "movimentar",
            operacao: plano.id,
            quando: quando(),
            host: plano.host,
            perfil: plano.perfil,
            fila: plano.fila,
            saida: plano.saida,
            cnj: it.cnj,
            idProcesso: it.idProcesso,
            idTaskInstance: it.idTaskInstance,
            resultado: r.resultado,
            status: r.status ?? null,
            ms: r.ms ?? null,
            destino: r.destino || null,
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

/** Um processo: reconfere instância e saída, envia, e decide pela RELEITURA. */
async function moverUm(painel, it, plano, naFila, marcarEnvio) {
  if (!naFila.has(it.idTaskInstance)) return { resultado: "ja-andou", motivo: "não está mais nesta fila (o processo andou desde a prévia)" };
  const abertas = await painel.tarefasAbertas(it.idProcesso);
  if (!abertas.some((t) => t.id === it.idTaskInstance)) return { resultado: "ja-andou", motivo: "a tarefa desta fila já não está aberta" };
  const saidas = await painel.saidasDaTarefa(it.idTaskInstance);
  if (!saidas.includes(plano.saida)) return { resultado: "sem-a-saida", motivo: "a tarefa deste processo não oferece essa saída agora" };
  marcarEnvio();
  const { status, ms } = await painel.movimentar(it.idTaskInstance, plano.saida);
  const depois = await painel.tarefasAbertas(it.idProcesso);
  if (!depois.some((t) => t.id === it.idTaskInstance)) {
    return { resultado: "movimentado", motivo: null, status, ms, destino: depois.map((t) => t.nome) };
  }
  return status === 200
    ? { resultado: "nao-confirmou", motivo: "o PJe respondeu, mas a tarefa continua aberta", status, ms }
    : { resultado: "recusado", motivo: "o PJe recusou (HTTP " + status + "); a tarefa continua aberta", status, ms };
}
