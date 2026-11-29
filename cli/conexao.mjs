// A CONEXÃO do terminal com o PJe: qual sessão vale e se ela está viva — dito com
// a causa certa.
//
// O DEFEITO QUE ISTO CORRIGE (medido em 29/11/2026, Codex 0.155 no Windows): no
// sandbox padrão do Codex a rede é barrada antes de sair (`connect EACCES`), e o
// `pje status` respondia "expirada — rode `pje login`". O `autenticado()` do
// cliente devolve `false` para QUALQUER falha — e ele é contrato com o app desktop,
// então não muda. Aqui, antes de afirmar "expirou", pergunta-se ao `status/info`
// (que responde sem login): se nem ele responde, o problema é a REDE, e a frase
// diz isso — com a saída para o sandbox, quando o código é o do sandbox.

import { lerSessaoSalva } from "./config.mjs";
import { resolverSessao } from "./sessao.mjs";
import { criarCliente } from "./pje-http.mjs";
import { criarPainel } from "./painel.mjs";
import { ehWsl, sessaoDoWindows, escolherSessao } from "./wsl.mjs";

/**
 * A sessão que vale agora. Fora do WSL, a de sempre. No WSL, a MAIS RECENTE entre a
 * daqui e a do Windows (só lida; ver wsl.mjs). `deOnde` diz qual foi.
 */
export function sessaoEfetiva(args, config) {
  if (args.curl) return resolverSessao(args, config);
  const local = lerSessaoSalva();
  const escolha = escolherSessao(local, ehWsl() ? sessaoDoWindows() : null);
  const s = resolverSessao(args, config, { salva: escolha ? escolha.sessao : null });
  if (s && escolha) {
    s.deOnde = escolha.deOnde;
    s.arquivoDoWindows = escolha.arquivo;
  }
  return s;
}

/**
 * `viva` | `expirada` | `sem-rede` (com o `codigo` da falha). O diagnóstico só
 * roda quando o `autenticado()` diz não — no caminho feliz é uma ida só.
 */
export async function estadoDaSessao(cli) {
  if (await cli.autenticado()) return { estado: "viva" };
  try {
    await cli.statusInfo();
    return { estado: "expirada" };
  } catch (e) {
    if (e && e.erroDeRede) return { estado: "sem-rede", codigo: e.codigo || null };
    // O PJe respondeu, mas não com o status: não é rede. Fica o diagnóstico de antes.
    return { estado: "expirada" };
  }
}

/** Códigos de quem barrou a conexão ANTES de ela sair da máquina. */
const BARRADA = new Set(["EACCES", "EPERM"]);

/**
 * A frase de uma conexão que não chegou ao PJe. Nada foi feito no PJe.
 *
 * O sandbox do Codex se denuncia de DUAS formas, medidas em 29/11/2026 (0.155):
 * no Windows, a conexão é barrada com `EACCES`, sem variável nenhuma; no Linux
 * (WSL), o DNS falha (`EAI_AGAIN`, que sozinho pareceria internet caída) e o
 * Codex põe `CODEX_SANDBOX_NETWORK_DISABLED=1` no ambiente. Os dois levam à frase
 * do sandbox.
 */
export function fraseSemRede(codigo, env = process.env) {
  if (BARRADA.has(codigo) || (env && env.CODEX_SANDBOX_NETWORK_DISABLED === "1")) {
    return [
      "Não consegui falar com o PJe: a conexão foi BARRADA nesta máquina, antes de sair (" + codigo + ").",
      "Se quem rodou este comando foi um agente com sandbox (o Codex, ou o Claude Code com o",
      "sandbox ligado), o `pje` precisa rodar COM ACESSO À REDE: aprove a execução fora do",
      "sandbox, ou rode o mesmo comando num terminal comum. Nada foi feito no PJe.",
    ].join("\n");
  }
  if (codigo === "ENOTFOUND" || codigo === "EAI_AGAIN") {
    return "Não consegui falar com o PJe: o endereço não foi encontrado (" + codigo + "). Confira a internet (ou o DNS) e tente de novo.";
  }
  if (codigo === "TEMPO" || codigo === "ETIMEDOUT" || codigo === "UND_ERR_CONNECT_TIMEOUT") {
    return "O PJe não respondeu a tempo. Pode ser instabilidade do tribunal ou da rede: tente de novo em instantes.";
  }
  return "Não consegui falar com o PJe agora" + (codigo ? " (" + codigo + ")" : "") + ". Confira a internet e tente de novo.";
}

/** A frase de quem não pode gravar numa pasta (o outro limite do sandbox do Codex). */
export function fraseSemPermissaoDeGravar(pasta, codigo) {
  return [
    "Não tenho permissão para gravar em " + pasta + " (" + codigo + ").",
    "Num agente com sandbox (o Codex grava só na pasta do projeto), baixe numa pasta",
    "dentro do projeto — por exemplo  --destino ./autos-pje  — ou aprove a execução fora",
    "do sandbox.",
  ].join("\n");
}

/**
 * Abre o cliente (download) e o painel (filas, etiquetas) com a sessão que vale,
 * e confere que ela está viva. Devolve `{cli, painel, sessao}` ou `{falha, saida}`
 * — `falha` é a frase, `saida` o código de saída (2 sessão, 4 rede).
 */
export async function abrirConexao(args, config) {
  const sessao = sessaoEfetiva(args, config);
  if (!sessao || !sessao.cookie) {
    return { falha: "Nenhuma sessão guardada. Rode:  pje login", saida: 2, motivo: "sem-sessao" };
  }
  const cli = criarCliente(sessao);
  const est = await estadoDaSessao(cli);
  if (est.estado === "sem-rede") return { falha: fraseSemRede(est.codigo), saida: 4, motivo: "sem-rede", codigo: est.codigo };
  if (est.estado !== "viva") {
    return { falha: "A sessão do PJe expirou. Rode:  pje login\n(nada foi feito)", saida: 2, motivo: "expirada" };
  }
  return { cli, painel: criarPainel(sessao), sessao };
}
