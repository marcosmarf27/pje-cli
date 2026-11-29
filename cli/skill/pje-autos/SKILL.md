---
name: pje-autos
description: Usa o comando `pje` (login do próprio usuário no PJe, numa janela do Chrome) para BAIXAR e ANALISAR os autos de processos e para trabalhar o PAINEL do PJe — listar filas, etiquetas e processos com filtros, ver a pauta de audiências, PÔR ou RETIRAR etiqueta (com prévia e o OK do usuário) e, só com pedido explícito, MOVIMENTAR processos de uma fila ou CRIAR etiqueta nova (sem desfazer). Use SEMPRE que o usuário mandar um número de processo CNJ (NNNNNNN-DD.AAAA.J.TR.OOOO) ou uma planilha/lista de processos; pedir para baixar, ler, analisar, resumir ou fazer relatório de processo; perguntar o que há numa fila ou etiqueta do PJe; pedir para etiquetar, desetiquetar, movimentar ou criar etiqueta; ou falar em "pje login" ou sessão do PJe expirada. NÃO use para peticionar ou assinar, nem para o PJe KZ (endereço com `pjekz`, como o do TRT2).
---

# O PJe pelo comando `pje`

O `pje` entra no PJe com o login do próprio usuário — uma janela do Chrome em
que ele entra como sempre — e faz três coisas: **baixa** as peças de cada
processo para uma pasta, **lista** o painel (filas, etiquetas, processos, pauta)
e **põe ou retira etiqueta**, sempre com prévia. Ele fala só com o PJe: nada
passa por servidor de terceiros. Serve ao Claude Code e ao Codex, no Windows e no
WSL.

## 1. Chamar o comando

Use sempre o **caminho completo**: logo depois da instalação o PATH do terminal
ainda não foi atualizado.

| Onde | Comando |
|---|---|
| Windows, Bash (Git Bash — o do Claude Code) | `"$LOCALAPPDATA/tecjustica-pje/bin/pje"` |
| Windows, PowerShell (o do Codex e do Claude Code) | `& "$env:LOCALAPPDATA\tecjustica-pje\bin\pje.cmd"` |
| WSL, Linux, macOS (este não testado) | `~/.local/bin/pje` |

Daqui em diante, `pje` quer dizer esse caminho.

Se o arquivo não existir, o comando não está instalado. Diga isso ao usuário e
ofereça a instalação — e só rode com o OK dele:

- Windows (PowerShell): `irm https://raw.githubusercontent.com/marcosmarf27/pje-cli/main/instalar.ps1 | iex`
- WSL, Linux, macOS: `curl -fsSL https://raw.githubusercontent.com/marcosmarf27/pje-cli/main/instalar.sh | sh`

**Para ler o resultado, prefira `--json`**: o stdout traz só JSON (em ASCII, os
acentos como `\u00e9` — imune à página de código do terminal), com `ok: true` ou
`{ok: false, erro, motivo}`. `pje comandos --json` descreve todos os comandos.

| Saída | Significado | O que fazer |
|---|---|---|
| 0 | tudo certo | seguir |
| 1 | erro de uso (nome que não existe, opção errada) | ler a mensagem: ela traz as opções |
| 2 | sessão: não há login, ou expirou | login (seção 3) |
| 3 | concluído, com parte de fora | relatar por processo |
| 4 | **sem rede**: a conexão não chegou ao PJe | seção 2 (sandbox) ou internet |

## 2. Se você é o Codex: o sandbox

Medido no Codex 0.155, sandbox padrão (`workspace-write`), no Windows e no WSL:
**a rede é barrada** (no Windows, `connect EACCES`; no WSL, o DNS falha com
`EAI_AGAIN`) e **só a pasta do projeto aceita gravação** (`EPERM`/`EROFS` em
`~/autos-pje` e na pasta do `pje`). O `pje` precisa das duas coisas.

- O `pje` diz isso com todas as letras: saída **4** e "a conexão foi BARRADA
  nesta máquina". **Não é sessão expirada** — não mande o usuário logar de novo.
- Rode os comandos do `pje` **pedindo permissão para sair do sandbox** (com
  acesso à rede). Se a aprovação não for possível, peça ao usuário para rodar o
  comando num terminal comum e colar a saída.
- Para baixar sem sair do sandbox de gravação, use uma pasta **dentro do
  projeto**: `pje baixar <CNJ> --destino ./autos-pje` (a rede continua precisando
  de permissão).
- No Claude Code, o mesmo vale se o sandbox dele estiver ligado.

## 3. A sessão

```
pje status --json
```

- `sessao.estado`: `viva` → siga. `expirada` ou `nenhuma` → login. `sem-rede` →
  seção 2, **nunca** login.
- `base` nulo → **primeira vez**: pergunte o endereço do PJe.

### Primeira vez: o endereço do PJe

Pergunte: *"Qual é o endereço do PJe que você usa? É o que aparece na barra do
navegador até o primeiro pedaço depois do domínio."* Exemplos:
`https://pje.tjce.jus.br/pje1grau` (TJCE, 1º grau),
`https://pje1g.trf5.jus.br/pje` (TRF5, 1º grau).

**Não deduza pelo número do processo**: o mesmo tribunal tem endereços
diferentes por grau, e alguns têm mais de uma instalação.

### Login — pela janela, sem segurar o terminal

O comando abre o Chrome, espera o usuário logar (até 10 minutos) e termina
sozinho. Ele precisa de rede e grava a sessão: no Codex, fora do sandbox.

Claude Code, ferramenta Bash, com `run_in_background: true` (no WSL, Linux ou
macOS, troque o caminho por `~/.local/bin/pje`):

```bash
mkdir -p ~/autos-pje && "$LOCALAPPDATA/tecjustica-pje/bin/pje" login <ENDERECO> > ~/autos-pje/login.log 2>&1; echo "SAIDA=$?" >> ~/autos-pje/login.log
```

PowerShell (Claude Code com `run_in_background: true`; Codex, com permissão fora
do sandbox e prazo de 10 minutos):

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\autos-pje" | Out-Null; & "$env:LOCALAPPDATA\tecjustica-pje\bin\pje.cmd" login <ENDERECO> *> "$env:USERPROFILE\autos-pje\login.log"; "SAIDA=$LASTEXITCODE" | Add-Content "$env:USERPROFILE\autos-pje\login.log"
```

`<ENDERECO>` só na primeira vez; depois, `pje login` sozinho.

Diga ao usuário **só isto**: *"Abri o PJe numa janela do Chrome. Faça o login
lá, do jeito de sempre, que eu sigo sozinho."*

- `SAIDA=0` → confira com `pje status` (viva) e siga.
- `SAIDA=2` → a janela foi fechada ou passou o tempo. Ofereça de novo.
- Se o log disser que **a tela de login voltou**: o PJe está aberto e logado
  noutro navegador, e ele não aceita duas sessões. Peça para fechar lá e logar
  de novo na janela.
- **Nunca** peça CPF, senha ou código ao usuário, e nunca o mande ao DevTools
  ("Copy as cURL"). Só se o Chrome não abrir de jeito nenhum (o log diz que
  "o navegador não abriu a porta de depuração", coisa de política da
  máquina), a alternativa é ele mesmo rodar `pje login --sessao-atual` no
  terminal e seguir as instruções que aparecem.

### No WSL

O `pje` do WSL usa **a sessão mais recente** entre a dele e a do Windows (a do
Windows é só lida). Então, se o WSL não tem Chrome do Linux, o caminho mais curto
é o usuário fazer o login **no Windows** (`pje login` no PowerShell) — o WSL
passa a valer sozinho. `pje status` diz de onde veio a sessão.

## 4. Baixar os autos

```
pje baixar <CNJ> [<CNJ> ...]
pje baixar --lista "<arquivo>"
pje processos --fila "<fila>" --cnjs | pje baixar --lista -
```

- `--lista` aceita **planilha** (.xlsx, .ods, .xls), da qual os números saem de
  qualquer coluna, com o dígito verificador conferido, **texto** (.txt, .csv),
  com um número por linha, ou `-` (a entrada padrão, para encadear). Repasse ao
  usuário o que o comando disser sobre números com dígito errado.
- Destino: `~/autos-pje/processo-<CNJ>/` (no Windows,
  `%USERPROFILE%\autos-pje\...`). Só use `--destino` se o usuário pedir — ou no
  Codex (seção 2).
- Um a três processos: pode rodar em primeiro plano (prazo de 10 min). Mais que
  isso: em segundo plano, com log, e relate no fim. `--json` dá, por processo, a
  pasta e o que ficou de fora.
- Rodar de novo no mesmo processo busca **só o que apareceu depois**.
  `pje atualizar` faz isso para todos os processos do destino.
- O comando fala com **um PJe por vez**, o do login. Pelo `J.TR` do número
  (`8.06` = TJCE, `4.05` = TRF5), avise se algum processo é de outro tribunal:
  para ele é preciso `pje login <outro endereço>`.
- Não aumente `--concorrencia`.

## 5. O que vem na pasta

```
processo-<CNJ>/
  LEIA-ME.md    convenções e limites do pacote
  indice.txt    ficha do processo (classe, órgão, partes, advogados,
                segredo de justiça) + uma linha por peça
  indice.json   o mesmo, para programa
  midias.json   gravações de audiência que existem no PJe e não foram baixadas
  pecas/        NNN_Titulo-da-peca_ID.pdf  ou  .txt
```

- **NNN** é a ordem cronológica. **ID** é o id da peça no PJe.
- `.txt` é peça redigida no editor do PJe (despachos, decisões, certidões), com
  o texto já extraído. `.pdf` é anexo ou peça digitalizada.
- Cada linha do `indice.txt`: `NNN | arquivo | id | peça | tipo oficial |
  juntado em | juntado por | formato | páginas | tamanho`.
- Um salto na numeração (…002, 004…) é uma peça que não veio. Ela está listada
  no fim do `indice.txt`, com o motivo.
- O pacote traz as **peças**, não as movimentações. O estado atual se lê nas
  últimas peças juntadas.

## 6. Analisar

1. **Leia o `indice.txt` inteiro primeiro.** Ele já responde classe, órgão,
   partes, advogados, se há segredo de justiça, a cronologia das juntadas e o
   tamanho de cada peça.
2. **Escolha as peças pela pergunta.** Para um relatório geral: petição
   inicial, contestação ou defesa, réplica, decisões (tutela, saneamento),
   sentença, recursos e acórdão, e as últimas peças juntadas. Em processo
   grande, não leia tudo por padrão.
3. **Leia.** O `.txt` se lê normalmente. O `.pdf`:
   - **Claude Code**, ferramenta Read: até **10 páginas**, sem `pages` (o PDF
     vai inteiro, e a peça digitalizada é lida pela imagem); com **mais de 10**,
     com `pages`, em faixas de até 20 (`"1-20"`, `"21-40"`). O número de páginas
     está no índice. Isso exige o `pdftoppm` (Poppler) no PATH do Claude Code.
   - Se o Read recusar ("pdftoppm is not installed"), ou se você é o **Codex**
     (caminho não testado no Codex): **renderize as páginas em imagem e leia as
     imagens**. No Windows, use o Poppler que o instalador deixa na pasta do
     `pje`:

     ```bash
     P=$(ls "$(cygpath "$LOCALAPPDATA")"/tecjustica-pje/poppler/*/Library/bin/pdftoppm.exe | head -1)
     mkdir -p "<pasta do processo>/paginas"
     "$P" -r 110 -png -f 11 -l 30 "<pasta do processo>/pecas/<arquivo>.pdf" "<pasta do processo>/paginas/<NNN>"
     ```

     No PowerShell (o do Codex no Windows), o mesmo:

     ```powershell
     $P = (Get-ChildItem "$env:LOCALAPPDATA\tecjustica-pje\poppler\*\Library\bin\pdftoppm.exe" | Select-Object -First 1).FullName
     New-Item -ItemType Directory -Force "<pasta do processo>\paginas" | Out-Null
     & $P -r 110 -png -f 11 -l 30 "<pasta do processo>\pecas\<arquivo>.pdf" "<pasta do processo>\paginas\<NNN>"
     ```

     As imagens saem como `paginas/<NNN>-11.png`, `<NNN>-12.png`… (com zeros
     à esquerda se o PDF tiver 100 páginas ou mais). No WSL ou Linux, é o próprio
     `pdftoppm`. Em PDF com camada de texto, o `pdftotext -layout <arquivo> -`
     (mesma pasta do `pdftoppm`) dá o texto direto, sem imagem. A pasta `paginas/` não é tocada pelo `pje`.
   - Para resolver de vez:
     - reabra o Claude Code, porque o PATH novo só vale para programas abertos
       depois da instalação;
     - se ainda faltar, no Windows, rode de novo a linha da instalação;
     - no WSL ou Linux, `sudo apt install -y poppler-utils`;
     - no macOS, `brew install poppler`.
   - Peça que ficou sem leitura é dita ao usuário. **Nunca finja que leu.**
4. Em processo grande, anote os achados (já com a citação) num
   `processo-<CNJ>/analise.md` à medida que lê. O `pje` só mexe em `pecas/`, e
   esse arquivo sobrevive às atualizações.
5. **Cite sempre**: `(Título da peça, id 123456, fl. 7)`, em que `fl.` é a
   página dentro do PDF da peça. O id é obrigatório: há várias peças com o
   mesmo nome.
6. Afirme só o que está nas peças lidas. O que depende de peça não lida, ou que
   não veio, é dito como tal.

Roteiro de relatório, quando o pedido for genérico:

- **Identificação**: número, classe, órgão, partes e advogados.
- **Pedido e causa de pedir.**
- **Defesa.**
- **Decisões e atos relevantes**, em ordem cronológica.
- **Situação atual e próximo passo provável.**
- **Pontos de atenção**: prazos em curso, intimações pendentes, peças que não
  vieram.

### O que ficou de fora — e por quê

| Motivo no log ou no índice | O que é | O que fazer |
|---|---|---|
| 403 | quase sempre peça **cancelada** (título riscado no PJe) | nada; a ausência está certa |
| precisa ser aberta no PJe | o PJe só monta certas peças depois de abertas | abrir o processo no PJe e rodar `pje baixar` de novo |
| mídia (`midias.json`) | gravação de audiência | ouvir no próprio PJe |
| não foi encontrado nesta instância | tribunal ou grau errado, dígito errado, sigilo sem acesso ou processo de outro sistema (no TJCE, o e-SAJ) | conferir o número e o endereço do login |
| 404 | o PJe não serve aquele documento | relatar |
| falha de rede ou de tempo | instabilidade | repetir o comando |

Relate **por processo** o que faltou e o motivo, nunca só "concluído com falhas".

## 7. O painel: filas, etiquetas, processos, pauta (só leem)

```
pje filas [--busca <texto>]
pje etiquetas [--busca <texto>] [--fila "<fila>"]
pje processos --fila "<fila>"   [recortes]   [--json | --cnjs | --csv <arquivo>]
pje processos --etiqueta "<etiqueta>"   [recortes]
pje processo <CNJ>                       ficha curta: fila e etiquetas
pje pauta --de DD/MM/AAAA --ate DD/MM/AAAA
```

O nome de fila e de etiqueta é casado com o do PJe **sem acento e sem caixa**;
se houver mais de um parecido, o comando recusa e lista as opções (saída 1) —
mostre-as ao usuário ou use o id. Os recortes e exemplos estão em
[painel.md](painel.md). Sigiloso é **marcado** (`sigiloso: true`, letra S), não
escondido.

## 8. Etiquetar: prévia → OK do usuário → aplicar

`pje etiquetar`, `pje desetiquetar` e `pje desfazer` **só leem**: conferem cada
processo no PJe e devolvem um **plano** com um id. **Só `pje aplicar <id>` grava
no PJe.**

1. Rode a prévia:
   `pje etiquetar "<etiqueta>" <CNJ>... --json` (ou `--fila`/`--etiqueta` com os
   recortes, ou `--lista`). Para retirar, `pje desetiquetar`.
2. **Mostre ao usuário** o que a prévia disse: a etiqueta (o nome exato que o PJe
   tem), quantos vão receber ou perder, quais já têm, quais não foram achados.
3. **Espere o OK dele para AQUELE plano.** O pedido inicial ("etiqueta esses")
   não é o OK: a prévia pode mostrar algo que ele não esperava.
4. Com o OK: `pje aplicar <id> --json`. Ele grava um por vez e confere cada um
   relendo o PJe. O plano vale 1 hora e se aplica uma vez.
5. Relate o resultado por processo. **NÃO CONFIRMOU** = o PJe pode ter gravado:
   confira com `pje processo <CNJ>` antes de repetir qualquer coisa.

Regras:

- **Nunca** rode `pje aplicar` sem o OK explícito do usuário para aquele plano.
- **Nunca** use `--incluir-de-outros` sem o usuário pedir: sem ele, a etiqueta
  posta por colega e a automática (Filtros do PJe) não são tiradas.
- Nome que não existe no cadastro é recusado, com as parecidas. **Nunca** use o
  `--criar` para "consertar" um nome que não foi achado: mostre as parecidas e
  pergunte. Etiqueta nova, só quando o usuário PEDIU uma etiqueta nova (seção 8b).
- Pôr tem desfazer: `pje desfazer <operação>` (outra prévia, outro aplicar) tira
  só o que aquela operação pôs e que ainda está no nome dele. **Retirar não tem
  desfazer.** `pje registro` mostra o que este computador já fez.

## 8b. Sem desfazer: movimentar e criar etiqueta

Duas escritas **não têm volta**, e por isso têm um comando de gravar PRÓPRIO,
`pje aplicar-sem-desfazer <id>` (o `pje aplicar` as recusa):

- **Movimentar** processos de uma fila por uma saída: o PJe fecha a tarefa, lança
  os movimentos e segue o fluxo, em nome do usuário. Para voltar, só pela tela do PJe.
  ```
  pje saidas --fila "<fila>"                      as saídas e se a fila anda em lote
  pje movimentar --fila "<fila>" --saida "<saída>" [recortes] --json   (prévia)
  ```
- **Criar etiqueta**: `pje etiquetar "<nome novo>" <processos> --criar --json`
  (prévia). A etiqueta nasce no cadastro da UNIDADE INTEIRA e fica lá mesmo se
  desfizer (o `pje desfazer` tira dos processos; apagar é pela tela do PJe).

Regras, além das da seção 8:

1. **Só com pedido EXPLÍCITO do usuário para aquilo** ("movimente", "mande para",
   "crie a etiqueta"). Nunca como passo intermediário que você decidiu sozinho.
2. Mostre a prévia **dizendo que não tem desfazer**: a saída exata (ou o nome exato
   da etiqueta nova), quantos processos, e as parecidas que a prévia listar.
3. Rode `pje aplicar-sem-desfazer <id>` só com o OK do usuário **para aquele plano**,
   depois de ele ter lido que não volta.
4. Movimentar só sai de uma FILA, e só de fila que o PJe deixa mover em lote. Antes de
   gravar, cada processo é conferido de novo (ainda na fila, a saída ainda oferecida);
   o que andou desde a prévia fica de fora. O primeiro "NÃO CONFIRMOU" ou "RECUSADO"
   para o lote: relate e mande conferir no PJe antes de qualquer coisa.

## 9. Regras

- **Nunca** abra, mostre ou copie o `sessao.json` nem o cookie. Ele é uma
  credencial ao portador: quem o tiver entra no PJe como o usuário.
- O `pje` não peticiona e não assina. Movimentar e criar etiqueta, só como na
  seção 8b.
- PJe KZ (endereço com `pjekz`): não suportado. Diga isso.
- `pje logout` apaga a sessão e o perfil do Chrome usado pelo `pje`.
