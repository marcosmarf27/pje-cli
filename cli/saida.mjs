// Núcleo PURO das saídas do `pje`: JSON para agente, CSV para planilha, tabela
// para gente. Sem disco nem rede.
//
// O JSON SAI SÓ EM ASCII: todo caractere fora do ASCII visível vira o escape
// `\uXXXX`, que qualquer leitor de JSON devolve ao caractere certo. O motivo é a
// VOLTA da saída: o Node escreve UTF-8, e quem a captura pode decodificar com
// outra página de código (o PowerShell 5.1 lê a saída de programa pela
// `[Console]::OutputEncoding`, 850 num Windows em português sem UTF-8). "AUDIÊNCIA"
// chegaria ao agente como "AUDIÃŠNCIA" — e esse nome, devolvido ao PJe, seria
// OUTRA etiqueta. Em ASCII não há o que decodificar errado.
//
// Os escapes são montados por `String.fromCharCode`, e nunca escritos como
// literal no fonte: as ferramentas de edição já trocaram um literal desses pelo
// caractere cru (ver CLAUDE.md da raiz, "NENHUM caractere de controle CRU").

const BARRA = String.fromCharCode(92);
const BOM = String.fromCharCode(0xfeff);

/** JSON indentado, só com ASCII visível (o resto como escape). */
export function jsonAscii(valor) {
  return JSON.stringify(valor, null, 2).replace(/[^\x20-\x7e\n]/g, (c) => BARRA + "u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

function celula(v) {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

/**
 * CSV no jeito que o Excel em português abre com um clique: separador `;`, BOM no
 * começo (sem ele os acentos saem quebrados) e CRLF. Aspas só onde precisa.
 * `colunas`: `[{chave, titulo}]`, na ordem.
 */
export function csv(linhas, colunas) {
  const esc = (v) => {
    const s = celula(v).replace(/\r?\n/g, " ");
    return /[";]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const corpo = [colunas.map((c) => esc(c.titulo)).join(";")];
  for (const l of linhas) corpo.push(colunas.map((c) => esc(l[c.chave])).join(";"));
  return BOM + corpo.join("\r\n") + "\r\n";
}

/**
 * Tabela de texto para o terminal. Colunas com `max` são cortadas com "…" (a
 * informação inteira está no `--json` e no `--csv`). A última coluna não é
 * preenchida com espaços.
 */
export function tabela(linhas, colunas) {
  const texto = (l, c) => {
    const s = celula(l[c.chave]).replace(/\s+/g, " ").trim();
    return c.max && s.length > c.max ? s.slice(0, c.max - 1) + "…" : s;
  };
  const larg = colunas.map((c) => Math.max(c.titulo.length, ...linhas.map((l) => texto(l, c).length)));
  const linha = (valores) =>
    valores
      .map((v, i) => (i === valores.length - 1 ? v : v + " ".repeat(Math.max(0, larg[i] - v.length))))
      .join("  ")
      .replace(/\s+$/, "");
  const out = [linha(colunas.map((c) => c.titulo)), linha(larg.map((n) => "-".repeat(n)))];
  for (const l of linhas) out.push(linha(colunas.map((c) => texto(l, c))));
  return out.join("\n");
}

/** Data curta (dd/mm/aaaa) de um instante em ms, ou "" se não houver. */
export function dataCurta(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear();
}

/** Data e hora (dd/mm/aaaa hh:mm) de um instante em ms. */
export function dataHora(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return dataCurta(ms) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
