# O painel do PJe pelo `pje` — referência

Tudo aqui **só lê** o PJe. Quem grava é `pje aplicar` (pôr e retirar etiqueta,
SKILL.md, seção 8) e `pje aplicar-sem-desfazer` (movimentar e criar etiqueta,
seção 8b).
Com `--json`, o stdout traz só JSON em ASCII.

## Filas

```
pje filas                          as filas do perfil conectado, com quantos processos
pje filas --busca sec              só as que têm "sec" no nome
pje filas --etiqueta "URGENTE"     só as filas com processos dessa etiqueta (contagem recortada)
```

As filas dependem do **perfil** do login (servidor vê outras que magistrado); o
comando diz qual é. O nome da fila é chave exata no PJe (há fila que termina em
espaço): no JSON ele vem cru — passe-o de volta como veio, ou digite sem se
preocupar com acento e caixa, que o `pje` casa sozinho.

## Etiquetas

```
pje etiquetas                      o cadastro da unidade: id e nome
pje etiquetas --busca audi         filtra pelo nome
pje etiquetas --fila "<fila>"      as etiquetas dos processos da fila, contadas
                                   ("Sem etiqueta" vem no fim; um processo pode ter várias)
```

Duas etiquetas com o MESMO nome (acontece no cadastro) têm ids diferentes: o
`pje` recusa o nome e pede o id.

## Processos

Origem — uma das duas:

```
pje processos --fila "<fila>"
pje processos --etiqueta "<etiqueta ou id>"     da unidade inteira, não de uma fila
```

Recortes (combinam entre si; repita a opção para várias etiquetas):

| Opção | Fica |
|---|---|
| `--com <etq>` | quem tem TODAS estas |
| `--qualquer <etq>` | quem tem ao menos uma destas |
| `--sem <etq>` | quem não tem nenhuma destas |
| `--sem-etiqueta` | sem etiqueta nenhuma (só com `--fila`; é o filtro do PJe) |
| `--busca <texto>` | o texto no número (com ou sem pontuação), classe, assunto, fila, etiquetas |
| `--classe <texto>` / `--assunto <texto>` | o texto na classe (vem como SIGLA, ex. APN) / no assunto |
| `--prioridade` | só com prioridade |
| `--sigiloso` / `--nao-sigiloso` | só os sigilosos / só os que não são |
| `--parado-ha <dias>` | último movimento há N dias ou mais (sem data, não entra — e é contado) |
| `--ordem chegada\|movimento\|cnj` | ordena (chegada e movimento: o mais antigo primeiro) |
| `--limite <n>` | os n primeiros |

Saídas: tabela (padrão), `--json`, `--cnjs` (um número por linha), `--csv
<arquivo>` (planilha para o Excel: `;`, com acentos certos).

Exemplos:

```
# a fila inteira, para ver
pje processos --fila "[Sec] Cumprir decisão"

# da fila, os que não têm etiqueta e estão parados há 90 dias
pje processos --fila "[Sec] Cumprir decisão" --sem-etiqueta --parado-ha 90

# da etiqueta, os de ação penal que não estão também com "URGENTE"
pje processos --etiqueta "AUDIÊNCIA - DESIGNAR" --classe APN --sem "URGENTE"

# baixar os autos de todos os de uma etiqueta
pje processos --etiqueta "TRIAGEM" --cnjs | pje baixar --lista -

# planilha da fila
pje processos --fila "[Gab] Minutar sentença" --csv fila.csv
```

## Um processo

```
pje processo <CNJ>       classe, órgão, distribuição, segredo de justiça,
                         a fila (tarefa aberta) e as etiquetas — com quem pôs
                         cada uma (você, colega ou automática)
```

## Pauta de audiências

```
pje pauta --de 01/12/2026 --ate 31/12/2026        as audiências MARCADAS do órgão julgador do perfil
pje pauta --de 03/12/2026                          um dia
pje pauta --de 01/12/2026 --ate 31/12/2026 --csv pauta.csv
```

Traz data e hora, tipo, processo e as partes (nome e qualificação). Até um ano
por vez (o `pje` divide em janelas que o PJe aceita).

## Etiquetar com a origem do painel

Os mesmos recortes valem como origem da prévia:

```
pje etiquetar "URGENTE" --fila "[Sec] Cumprir decisão" --parado-ha 180 --json
pje desetiquetar "TRIAGEM" --etiqueta "TRIAGEM" --com "CONCLUÍDO" --json
```

O que a prévia devolve (`plano.itens[].situacao`):

| Situação | Quer dizer |
|---|---|
| `vai-receber` / `vai-sair` | é o que o `pje aplicar` vai gravar |
| `ja-tem` / `nao-tem` | nada a fazer nele |
| `de-colega` / `automatica` | ao retirar: posta por outra pessoa ou pelos Filtros do PJe — fica (só sai com `--incluir-de-outros`, se o usuário pedir) |
| `nao-encontrado` | o número não está nesta instância (tribunal, grau, dígito, sigilo) |

O que o `pje aplicar` devolve (`itens[].resultado`):

| Resultado | Quer dizer |
|---|---|
| `aplicada` / `retirada` | feito, e conferido relendo o PJe |
| `ja-tinha` / `ja-nao-estava` | o processo mudou desde a prévia; nada a fazer |
| `nao-mexi` | ao retirar: a etiqueta estava em nome de outra pessoa |
| `nao-confirmou` | **o PJe pode ter gravado**: confira com `pje processo <CNJ>` antes de repetir |
| `falhou` | não foi gravado; o motivo vem junto |
| `nao-feito` | não chegou a ser tentado (parado com Ctrl+C, ou a sessão/rede caiu) |

## Movimentar (sem desfazer)

```
pje saidas --fila "<fila>"                 as saídas da tarefa e se a fila anda em lote
pje movimentar --fila "<fila>" --saida "<saída>" [recortes] --json     a prévia
pje aplicar-sem-desfazer <id> --json       grava (só com o OK do usuário)
```

A saída é casada como os nomes de fila (sem acento e caixa) e vai CRUA; saída com
barra não passa (mova pela tela do PJe). Fila que o PJe não deixa mover em lote é
recusada. Os recortes do `pje processos` valem (`--com`, `--sem-etiqueta`,
`--parado-ha`…); `--etiqueta` como origem não (movimentar sai de uma FILA).

| Resultado | Quer dizer |
|---|---|
| `movimentado` | a tarefa fechou (conferido); `destino` diz onde o processo está agora |
| `ja-andou` | saiu da fila desde a prévia: nada enviado |
| `sem-a-saida` | a tarefa dele não oferece mais essa saída: nada enviado |
| `nao-confirmou` / `recusado` | **o lote PARA**: confira esse processo no PJe |
| `nao-feito` | não chegou a ser tentado |

## Criar etiqueta (sem desfazer completo)

```
pje etiquetar "<nome novo>" <processos> --criar --json    a prévia (mostra as parecidas)
pje aplicar-sem-desfazer <id> --json                       cria e põe
```

Se o nome já existe (mesmo com outra caixa ou sem acento), vale a do cadastro, e o
plano é comum (`pje aplicar`). A etiqueta nova fica no cadastro da unidade mesmo
depois de `pje desfazer`.
