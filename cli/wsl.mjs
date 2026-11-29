// O `pje` dentro do WSL e a sessão do Windows.
//
// O problema que isto resolve: no WSL o `pje login` precisa de um Chrome do LINUX
// (o do Windows abriria a porta de depuração noutro espaço de rede — medido em
// 20/08/2026), e a sessão de cada lado é um ARQUIVO diferente
// (`~/.tecjustica-pje/sessao.json` × `%LOCALAPPDATA%\tecjustica-pje\sessao.json`).
// Quem usa o Claude Code ou o Codex no WSL e faz o login pelo Windows ficava com o
// WSL dizendo "nenhuma sessão" — e o Codex no WSL, pela documentação dele, usa a
// pasta do Linux e não enxerga a configuração do Windows.
//
// A regra: a sessão do Windows é LEITURA DE RESERVA. Vale a MAIS RECENTE das duas
// (`capturadaEm`), e o arquivo do outro lado nunca é gravado nem apagado — nem pelo
// `pje logout`. Logar de qualquer lado passa a servir aos dois. É a mesma sessão,
// não uma nova: o PJe não vê dois logins (o mesmo princípio do `--sessao-atual`).
//
// A descoberta do caminho tem TETO e ALTERNATIVA (regra do projeto: rota que
// pendura precisa de alternativa): primeiro o próprio Windows diz onde fica o
// `%LOCALAPPDATA%` (`cmd.exe` pelo interop, 4 s), e o `wslpath` traduz; sem
// interop, procura em `/mnt/c/Users/*/AppData/Local/` — e só aceita se achar UM.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

export function ehWsl(env = process.env, plataforma = process.platform, release = os.release()) {
  return plataforma === "linux" && (!!env.WSL_DISTRO_NAME || /microsoft/i.test(release));
}

const SUBPASTA = "tecjustica-pje";

/** O `%LOCALAPPDATA%` do Windows como caminho do WSL, ou `null`. */
export function pastaLocalDoWindows({ executar = spawnSync, existe = fs.existsSync, listar = fs.readdirSync } = {}) {
  try {
    // A pasta de trabalho em /mnt/c: rodado de dentro do Linux (`\\wsl$\…`), o cmd
    // reclama de caminho UNC antes de responder.
    const r = executar("cmd.exe", ["/d", "/c", "echo %LOCALAPPDATA%"], {
      encoding: "utf8",
      timeout: 4000,
      windowsHide: true,
      cwd: existe("/mnt/c") ? "/mnt/c" : undefined,
    });
    const win = String((r && r.stdout) || "").trim();
    if (r && r.status === 0 && /^[A-Za-z]:\\/.test(win)) {
      const t = executar("wslpath", ["-u", win], { encoding: "utf8", timeout: 4000 });
      const unix = String((t && t.stdout) || "").trim();
      if (t && t.status === 0 && unix && existe(unix)) return unix;
    }
  } catch {
    /* sem interop: a alternativa abaixo */
  }
  try {
    const raiz = "/mnt/c/Users";
    const achados = listar(raiz)
      .map((u) => path.posix.join(raiz, u, "AppData", "Local"))
      .filter((p) => existe(path.posix.join(p, SUBPASTA, "sessao.json")));
    return achados.length === 1 ? achados[0] : null;
  } catch {
    return null;
  }
}

/** A sessão salva no lado Windows (`{arquivo, sessao}`), ou `null`. Só leitura. */
export function sessaoDoWindows(opts = {}) {
  const local = pastaLocalDoWindows(opts);
  if (!local) return null;
  const arquivo = path.posix.join(local, SUBPASTA, "sessao.json");
  try {
    const sessao = JSON.parse((opts.ler || fs.readFileSync)(arquivo, "utf8"));
    return sessao && sessao.cookie ? { arquivo, sessao } : null;
  } catch {
    return null;
  }
}

/**
 * Entre a sessão daqui e a do Windows, a MAIS RECENTE. Puro.
 * Devolve `{sessao, deOnde: "local"|"windows", arquivo}` ou `null`.
 */
export function escolherSessao(local, doWindows) {
  if (!doWindows) return local ? { sessao: local, deOnde: "local", arquivo: null } : null;
  if (!local) return { sessao: doWindows.sessao, deOnde: "windows", arquivo: doWindows.arquivo };
  const t = (s) => Date.parse(s && s.capturadaEm) || 0;
  return t(doWindows.sessao) > t(local)
    ? { sessao: doWindows.sessao, deOnde: "windows", arquivo: doWindows.arquivo }
    : { sessao: local, deOnde: "local", arquivo: null };
}
