// A ENTRADA do `pje`: os argumentos e a lista de processos.
//
// Saiu do `pje.mjs` para os comandos do painel (`comandos-painel.mjs`) a usarem sem
// import circular. O `pje.mjs` a reexporta: nada muda para quem a importava dele.

import fs from "node:fs";
import path from "node:path";
import { ehPlanilha, cnjsDaPlanilha } from "./planilha.mjs";

export const RE_CNJ = /\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/;

// Flags SEM valor precisam ser DECLARADAS. Sem isto, `--sondar 0205435-...`
// consome o CNJ como se fosse o valor da flag, e o programa termina dizendo
// "nenhum processo informado" com o processo ali na linha de comando.
export const FLAGS = new Set([
  "forcar", "zip", "json", "sessao-atual", "clipboard", "ajuda", "help", "h", "versao", "headless",
  // Os do painel (filtros e saídas): nenhum leva valor.
  "sem-etiqueta", "prioridade", "sigiloso", "nao-sigiloso", "cnjs", "incluir-de-outros", "criar",
]);

/**
 * Argumentos. Flag de valor REPETIDA vira lista (`--com A --com B` → `["A","B"]`):
 * é assim que se passam várias etiquetas, cujo nome pode ter vírgula.
 */
export function lerArgs(argv) {
  const a = { _: [] };
  const por = (nome, valor) => {
    if (nome in a && a[nome] !== true) a[nome] = [].concat(a[nome], valor);
    else a[nome] = valor;
  };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t.startsWith("--")) {
      const nome = t.slice(2);
      if (FLAGS.has(nome)) {
        a[nome] = true;
        continue;
      }
      const prox = argv[i + 1];
      if (prox === undefined || prox.startsWith("--")) a[nome] = a[nome] !== undefined && a[nome] !== true ? a[nome] : true;
      else {
        por(nome, prox);
        i++;
      }
    } else a._.push(t);
  }
  return a;
}

/** Os valores de uma flag que pode vir repetida, sempre como lista de textos. */
export function valores(v) {
  if (v === undefined || v === null || v === false || v === true) return [];
  return (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string");
}

function lerEntradaPadrao() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

/**
 * Os CNJs da linha de comando e de `--lista` (arquivo de texto, planilha ou `-`, a
 * entrada padrão — para encadear: `pje processos --fila X --cnjs | pje baixar --lista -`).
 * `diz` recebe as linhas para gente (no modo `--json` elas vão ao stderr).
 */
export function lerListaCnj(args, diz = console.log) {
  const brutos = [];
  const cnjs = [];
  // O que NÃO entrou (linha que não é CNJ, dígito verificador errado na planilha)
  // viaja junto, em `cnjs.invalidas`: o `etiquetar` RECUSA a lista com sobra —
  // numa escrita, "ignorado" dito no stderr não basta.
  const recusados = [];
  // `processos` continua aceito: era o nome da flag antes dos subcomandos.
  for (const arq of [...valores(args.lista), ...valores(args.processos)]) {
    if (arq === "-") {
      brutos.push(...lerEntradaPadrao().split(/\r?\n/));
      continue;
    }
    if (!ehPlanilha(arq)) {
      brutos.push(...fs.readFileSync(arq, "utf8").split(/\r?\n/));
      continue;
    }
    // Planilha: o texto inteiro é varrido atrás do padrão CNJ, com o dígito
    // verificador conferido (ver planilha.mjs). O que casou o padrão mas não o
    // DV é DITO, nunca descartado em silêncio — a mesma regra das linhas abaixo.
    const r = cnjsDaPlanilha(fs.readFileSync(arq), arq);
    for (const c of r.cnjs) if (!cnjs.includes(c)) cnjs.push(c);
    diz("Planilha " + path.basename(arq) + ": " + r.cnjs.length + " número(s) de processo.");
    if (r.invalidos.length) {
      diz("Dígito verificador não confere (ficaram de fora):");
      for (const c of r.invalidos) diz("  " + c);
      recusados.push(...r.invalidos);
    }
    diz("");
  }
  brutos.push(...args._);

  const invalidas = [];
  for (const linha of brutos) {
    const t = String(linha).trim();
    if (!t || t.startsWith("#")) continue;
    const m = t.match(RE_CNJ);
    if (m) {
      if (!cnjs.includes(m[0])) cnjs.push(m[0]);
    } else invalidas.push(t);
  }
  // Linha que não é CNJ nunca é ignorada em silêncio: um dígito a menos por erro
  // de digitação viraria "processo não baixado" sem ninguém saber por quê.
  if (invalidas.length) {
    diz("Ignorado (não é um CNJ no formato NNNNNNN-DD.AAAA.J.TR.OOOO):");
    for (const l of invalidas) diz("  " + l);
    diz("");
  }
  cnjs.invalidas = [...recusados, ...invalidas];
  return cnjs;
}

/**
 * As opções que cada comando aceita. Opção fora da lista é RECUSADA, nunca
 * ignorada: `--parado-há 180` (com acento) ignorado calado deixaria a prévia do
 * etiquetar cobrir a FILA INTEIRA; e flag com erro de digitação engole o token
 * seguinte (`--sem-etiquet URGENTE`). A lista de rotas do painel é fechada; a das
 * opções também.
 */
const SESSAO = ["json", "base", "curl", "cookie"];
const RECORTES = [
  "fila", "etiqueta", "com", "qualquer", "sem", "sem-etiqueta", "busca", "classe", "assunto",
  "prioridade", "sigiloso", "nao-sigiloso", "parado-ha", "ordem", "limite",
];
export const OPCOES = {
  baixar: [...SESSAO, "lista", "processos", "destino", "zip", "forcar", "concorrencia"],
  atualizar: [...SESSAO, "lista", "processos", "destino", "zip", "forcar", "concorrencia"],
  sondar: ["base", "curl", "cookie", "lista", "processos", "limite"],
  status: ["json", "destino"],
  logout: [],
  comandos: ["json"],
  filas: [...SESSAO, "busca", "etiqueta"],
  etiquetas: [...SESSAO, "busca", "fila"],
  processos: [...SESSAO, ...RECORTES, "cnjs", "csv"],
  processo: [...SESSAO],
  pauta: [...SESSAO, "de", "ate", "csv"],
  etiquetar: [...SESSAO, ...RECORTES, "lista", "processos", "criar"],
  desetiquetar: [...SESSAO, ...RECORTES, "lista", "processos", "incluir-de-outros"],
  desfazer: [...SESSAO],
  aplicar: [...SESSAO],
  "aplicar-sem-desfazer": [...SESSAO],
  saidas: [...SESSAO, "fila"],
  movimentar: [...SESSAO, ...RECORTES, "saida"],
  registro: ["json", "operacao"],
};

/** Quantos argumentos posicionais cada comando aceita: [mínimo, máximo]. */
const POSICIONAIS = {
  status: [0, 0], logout: [0, 0], comandos: [0, 0], filas: [0, 0], etiquetas: [0, 0],
  processos: [0, 0], pauta: [0, 0], registro: [0, 0], saidas: [0, 0], movimentar: [0, 0],
  processo: [1, 1], desfazer: [1, 1], aplicar: [1, 1], "aplicar-sem-desfazer": [1, 1],
};

/** O problema com as opções e os argumentos deste comando, ou `null`. Puro. */
export function problemaDasOpcoes(comando, args) {
  const aceitas = OPCOES[comando];
  if (!aceitas) return null;
  const desconhecidas = Object.keys(args).filter((k) => k !== "_" && !aceitas.includes(k));
  if (desconhecidas.length) {
    return (
      "Opção desconhecida para `pje " + comando + "`: " + desconhecidas.map((k) => "--" + k).join(", ") + "." +
      (aceitas.length ? "\nAs deste comando: " + aceitas.filter((k) => !SESSAO.includes(k) || k === "json").map((k) => "--" + k).join(" ") : "") +
      "\nVeja:  pje ajuda"
    );
  }
  const lim = POSICIONAIS[comando];
  const n = (args._ || []).length;
  if (lim && (n < lim[0] || n > lim[1])) {
    if (n > lim[1]) {
      return (
        "Argumento sobrando para `pje " + comando + "`: " + args._.slice(lim[1]).map((x) => '"' + x + '"').join(" ") + "." +
        (comando === "processos" ? "\n(--sem-etiqueta não leva valor; para tirar quem tem uma etiqueta: --sem \"<etiqueta>\")" : "") +
        "\nVeja:  pje ajuda"
      );
    }
    return "Falta o argumento de `pje " + comando + "`. Veja:  pje ajuda";
  }
  return null;
}
