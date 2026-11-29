// Núcleo PURO do `pje filas | etiquetas | processos | etiquetar`: resolver o nome
// que a pessoa (ou o agente) DIGITOU contra a lista que o PJe devolveu agora, e
// filtrar processos. Sem rede, sem disco — o teste roda tudo em memória.
//
// POR QUE RESOLVER, e nunca mandar o texto digitado: nome de fila e de etiqueta é
// CHAVE EXATA no PJe. Na tela a pessoa clica num item da lista; aqui o nome
// atravessa o shell, e um espaço a menos muda tudo:
// - etiqueta com o nome que não casa EXATAMENTE faz o PJe CRIAR uma etiqueta nova
//   para a unidade inteira, sem aviso (`criarTag`);
// - fila pelo nome aparado responde 200 com "0 processos" (uma das 124 filas do
//   TJCE termina em espaço) — a lista diria "fila vazia" sem erro nenhum.
// Por isso o argumento é casado contra a lista (sem acento, sem caixa, espaços
// juntados) e o que segue para o PJe é o nome CRU da lista. Nenhum ou mais de um
// candidato: recusa, e diz quais existem.

/** Sem acento, maiúsculas, espaços juntados e aparados: a chave de COMPARAÇÃO. */
export function normalizar(s) {
  return String(s == null ? "" : s)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Casa o que foi digitado contra uma lista de `{nome, id?}`.
 * Devolve `{item}` (um só), `{ambiguos: [...]}` ou `{nenhum: true, parecidos: [...]}`.
 *
 * Ordem: id numérico (só se a lista tiver id) → nome CRU idêntico → nome
 * normalizado idêntico. Duas entradas com o MESMO nome cru (a duplicata do
 * cadastro, dois ids) são ambíguas: só o id decide.
 */
export function resolverNome(lista, digitado) {
  const itens = Array.isArray(lista) ? lista : [];
  const txt = String(digitado == null ? "" : digitado);
  if (/^\s*\d{1,18}\s*$/.test(txt) && itens.some((x) => x.id !== undefined)) {
    const id = Number(txt.trim());
    const porId = itens.filter((x) => x.id === id);
    if (porId.length === 1) return { item: porId[0] };
  }
  const crus = itens.filter((x) => x.nome === txt);
  if (crus.length === 1) return { item: crus[0] };
  if (crus.length > 1) return { ambiguos: crus };
  const chave = normalizar(txt);
  if (!chave) return { nenhum: true, parecidos: [] };
  const iguais = itens.filter((x) => normalizar(x.nome) === chave);
  if (iguais.length === 1) return { item: iguais[0] };
  if (iguais.length > 1) return { ambiguos: iguais };
  const parecidos = itens.filter((x) => normalizar(x.nome).includes(chave)).slice(0, 12);
  return { nenhum: true, parecidos };
}

/** A frase de um nome que não resolveu, com o que existe — o próximo passo à vista. */
export function fraseDoNaoResolvido(r, oQue, digitado) {
  const mostra = (x) => '  "' + String(x.nome).trim() + '"' + (x.id !== undefined ? "  (id " + x.id + ")" : "");
  if (r.ambiguos) {
    return (
      "Mais de uma " + oQue + ' casa com "' + String(digitado).trim() + '":\n' +
      r.ambiguos.map(mostra).join("\n") +
      (r.ambiguos.some((x) => x.id !== undefined) ? "\nRepita informando o id." : "\nRepita com o nome exato, entre aspas.")
    );
  }
  return (
    "Não achei a " + oQue + ' "' + String(digitado).trim() + '".' +
    (r.parecidos && r.parecidos.length ? "\nParecidas:\n" + r.parecidos.map(mostra).join("\n") : "") +
    "\nPara ver todas: pje " + (oQue === "fila" ? "filas" : "etiquetas")
  );
}

/** Instante em ms de um campo do painel (número em ms ou texto que o `Date.parse` lê). */
export function emMs(v) {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  if (typeof v === "string" && v.trim()) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

const DIA_MS = 86400000;

/**
 * Recorta uma lista de processos (o `itemDoPainel`). FILTRO NUNCA ACRESCENTA: só tira.
 * Critérios (todos opcionais, todos E):
 *   busca     texto em CNJ, classe, assunto, tarefa, órgão, último movimento, etiquetas
 *   classe    texto na classe (sigla) · assunto: texto no assunto
 *   prioridade true = só com prioridade
 *   sigiloso  true = só sigilosos · false = só os que não são
 *   paradoHaDias n = último movimento (ou, sem ele, a chegada) há n dias ou mais;
 *             sem data nenhuma, o processo NÃO passa (e é contado em `semData`)
 * `agora` entra para o teste fixar o relógio.
 */
export function filtrarProcessos(itens, crit = {}, agora = Date.now()) {
  const busca = crit.busca ? normalizar(crit.busca) : "";
  const classe = crit.classe ? normalizar(crit.classe) : "";
  const assunto = crit.assunto ? normalizar(crit.assunto) : "";
  const dias = Number.isFinite(crit.paradoHaDias) && crit.paradoHaDias > 0 ? crit.paradoHaDias : null;
  let semData = 0;
  const saida = (Array.isArray(itens) ? itens : []).filter((p) => {
    if (busca) {
      const alvo = normalizar(
        [p.cnj, p.classe, p.assunto, p.tarefa, p.orgaoJulgador, p.descricaoUltimoMovimento, ...(p.etiquetas || [])].filter(Boolean).join(" | ")
      );
      // O CNJ também sem pontuação: "0200049172020" acha "0200049-17.2020…".
      const soDigitos = busca.replace(/\D/g, "");
      const cnjDigitos = String(p.cnj || "").replace(/\D/g, "");
      if (!alvo.includes(busca) && !(soDigitos.length >= 7 && cnjDigitos.includes(soDigitos))) return false;
    }
    if (classe && !normalizar(p.classe).includes(classe)) return false;
    if (assunto && !normalizar(p.assunto).includes(assunto)) return false;
    if (crit.prioridade === true && !p.prioridade) return false;
    if (crit.sigiloso === true && !p.sigiloso) return false;
    if (crit.sigiloso === false && p.sigiloso) return false;
    if (dias !== null) {
      const t = emMs(p.ultimoMovimento) ?? emMs(p.dataChegada);
      if (t === null) {
        semData++;
        return false;
      }
      if (agora - t < dias * DIA_MS) return false;
    }
    return true;
  });
  return { itens: saida, semData };
}

/**
 * Cruza os processos com as LISTAS OFICIAIS das etiquetas (`Map nome → Set(cnj)`,
 * uma leitura de `etiquetas/{id}/processos/` por etiqueta). A pertença sai dessas
 * listas, nunca das etiquetas que o item da fila traz — o PJe omite a lista do item
 * quando o processo não tem nenhuma. `com`: todas; `qualquer`: ao menos uma;
 * `sem`: nenhuma delas. Só recorta.
 */
export function cruzarPorEtiquetas(itens, listas, { com = [], qualquer = [], sem = [] } = {}) {
  const tem = (nome, cnj) => {
    const s = listas.get(nome);
    return !!(s && s.has(cnj));
  };
  return (Array.isArray(itens) ? itens : []).filter((p) => {
    if (com.length && !com.every((n) => tem(n, p.cnj))) return false;
    if (qualquer.length && !qualquer.some((n) => tem(n, p.cnj))) return false;
    if (sem.length && sem.some((n) => tem(n, p.cnj))) return false;
    return true;
  });
}

/** Ordena uma cópia: `chegada` (mais antiga primeiro), `movimento` (parado há mais tempo primeiro) ou `cnj`. */
export function ordenar(itens, ordem) {
  const lista = [...(Array.isArray(itens) ? itens : [])];
  const nulosNoFim = (a, b) => (a === null) - (b === null) || (a ?? 0) - (b ?? 0);
  if (ordem === "chegada") return lista.sort((a, b) => nulosNoFim(emMs(a.dataChegada), emMs(b.dataChegada)));
  if (ordem === "movimento") return lista.sort((a, b) => nulosNoFim(emMs(a.ultimoMovimento), emMs(b.ultimoMovimento)));
  if (ordem === "cnj") return lista.sort((a, b) => String(a.cnj).localeCompare(String(b.cnj)));
  return lista;
}
