# Orca da Educt (fork)

Fork do [stablyai/orca](https://github.com/stablyai/orca), licença MIT. O objetivo é um servidor do Orca compartilhado pelo time: cada pessoa pareia o próprio Orca oficial com ele, e o servidor sabe quem é cada um. O plano está na task EDU-1398 do Linear, no projeto "Hub de inteligência da Educt".

## Branches

| Branch           | O que tem                                                         | Recebe PR                                |
| ---------------- | ----------------------------------------------------------------- | ---------------------------------------- |
| `educt` (padrão) | A versão estável do upstream que adotamos, mais o código da Educt | Sim. Toda task sai dela e volta para ela |
| `main`           | Cópia da `main` do upstream, sem código nosso                     | Não                                      |

A branch de cada task usa o nome que o Linear gera ("Copy git branch name").

## Onde fica o código da Educt

Todo código novo fica em `src/main/educt/`, e os comandos de administração em `config/scripts/educt/`. Fora dessas pastas entram só os pontos de integração, listados na tabela abaixo. Isso mantém a sincronização com o upstream sem conflito fora desses pontos.

| Arquivo do upstream                                         | O que muda                                                                                       | Task     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------- |
| `src/main/runtime/rpc/server/runtime-rpc-binary-routing.ts` | Cria o registro de aparelhos da Educt (`createEductDeviceRegistry`) no lugar do `DeviceRegistry` | EDU-1401 |
| `src/main/runtime/rpc/callers/rpc-caller-typed-by.ts`       | A mensagem de um aparelho ligado leva o nome do usuário (`eductTypedByOf`)                       | EDU-1401 |
| `config/main-sync-fs-baseline.txt`                          | Exceção para a leitura única de `educt-users.json` na partida do servidor                        | EDU-1401 |
| `src/main/runtime/push/push-target-registry.ts`             | Celular sem usuário não é destino de push (`eductAdmitsDevice`)                                  | EDU-1401 |

## Usuários

Os usuários ficam em `educt-users.json`, na pasta de dados do servidor, ao lado do `orca-devices.json`. Cada aparelho pareado é ligado a um usuário.

- O servidor lê o arquivo uma vez ao subir, antes de qualquer aparelho entrar.
- Se ele sobe sem o arquivo, age como o upstream: todo aparelho pareado age como dono. Criar o arquivo depois liga os usuários na hora.
- Com o arquivo, aparelho sem usuário é recusado no login e em cada pedido.
- Herdam o usuário, como no upstream: a chave derivada de um aparelho, o celular repassado por ele e o pareamento próprio que esse celular cria. Um aparelho pareado a partir do terminal de outro (`orca-ide pair` rodado lá) precisa de `bind` próprio.
- O servidor relê o arquivo assim que ele muda: observa a pasta e, se não conseguir, confere o arquivo a cada 1 segundo. Quando um aparelho perde o usuário, as conexões abertas dele são fechadas.
- Celular sem usuário não recebe avisos dos agentes, e a contagem no ícone dele para de ser atualizada: fica no último valor, sem zerar. O registro de notificações fica intacto. Se o celular for ligado de novo, os avisos voltam, e a contagem volta a ser atualizada quando ela mudar.
- Depois de subir, o servidor só aplica um arquivo válido. Se o arquivo ficar inválido, sumir ou não puder ser lido, ele mantém a última versão válida e registra o erro no log uma vez. Isso cobre editor que grava aos pedaços ou renomeia antes de salvar.
- Se o servidor sobe com o arquivo inválido ou ilegível, o pareamento fica indisponível (`device_registry_unavailable`): os clientes tentam de novo, sem se achar revogados. Corrija o arquivo e reinicie o servidor.
- Para desligar os usuários: apague o arquivo e reinicie o servidor.
- A mensagem de um aparelho ligado aparece no Orca oficial como "From <nome>", em todos os clientes, inclusive no do próprio autor. O servidor não tem conta de dono para comparar.
- O papel (`admin`, `member`, `reader`) já fica gravado, mas ainda não limita nada (EDU-1403).
- O compartilhamento em time do upstream (`src/main/bots/team-share/`) não passa por essa checagem. Ele só liga com o servidor logado numa conta do Orca Cloud que tenha a flag `bots.teamSharing`. Não logue o servidor numa conta assim.

Comandos, no servidor, na pasta do fork:

```bash
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON config/scripts/educt/educt-users.mjs <comando> [--user-data <pasta>]
```

| Comando                   | O que faz                                                    |
| ------------------------- | ------------------------------------------------------------ |
| `list`                    | Usuários, aparelhos de cada um e aparelhos sem usuário       |
| `add <id> <nome> <papel>` | Cadastra. O primeiro `add` cria o arquivo e liga a recusa    |
| `role <id> <papel>`       | Troca o papel                                                |
| `bind <deviceId> <id>`    | Liga um aparelho. O `deviceId` sai de `orca-ide pair --json` |
| `unbind <deviceId>`       | Desliga um aparelho                                          |
| `remove <id>`             | Apaga o usuário e desliga os aparelhos dele                  |

Sem `--user-data`, a pasta é a mesma que o `orca-ide serve` usa: `ORCA_USER_DATA_PATH`, ou o padrão do sistema (Linux: `$XDG_CONFIG_HOME/orca` ou `~/.config/orca`). O comando mostra a pasta antes de tudo e só grava:

- numa pasta com `orca-devices.json`;
- rodando como o usuário dono dessa pasta, sem `sudo`, para o servidor conseguir ler o arquivo;
- depois de validar o arquivo com o mesmo leitor do servidor.

O `bind` não troca o dono de um aparelho já ligado, e o `unbind` recusa quando o aparelho continuaria entrando pelo vínculo de outro.

Para parear uma pessoa:

1. `orca-ide pair --rotate --json`: gera uma oferta nova e devolve o `deviceId`. Sem `--rotate`, o servidor reaproveita a última oferta não usada.
2. `bind <deviceId> <id>`.
3. A pessoa usa o link no Orca dela. Só então gere a oferta da próxima pessoa, porque o `--rotate` invalida a oferta anterior ainda não usada.

## Ambiente

- Node 24 e o pnpm fixado em `packageManager` do `package.json`. Sem instalar o pnpm globalmente: `npx --yes pnpm@12.18.0 <comando>`.
- Instalar: `npx --yes pnpm@12.18.0 install --frozen-lockfile` e `npx --yes pnpm@12.18.0 -C mobile install --frozen-lockfile`.
- As regras de código do upstream valem aqui: `AGENTS.md`, `.github/CONTRIBUTING.md` e `docs/development.md`.

## Compilar e testar o servidor

1. `npx --yes pnpm@12.18.0 build:mobile-web`
2. `npx --yes pnpm@12.18.0 build:orcad`
3. Teste de ponta a ponta do upstream: `ORCA_BACKGROUND_LAUNCH=1 node config/scripts/runtime-verification/daemon-lifecycle/runtime-serve-terminal-smoke.mjs --target orcad`. Ele sobe o servidor, pareia pela CLI, cria uma task, abre um terminal e confere a saída de um comando. Tem que terminar com `PASS`.

O build acima gera o servidor para a máquina em que roda. O pacote do servidor Linux ARM, que vai para a VPS, ainda não foi gerado pelo fork. O roteiro do upstream está em `.github/workflows/orca-server-artifact.yml` e precisa de uma máquina ARM.

## Sincronizar com o upstream

Uma vez por semana, com a última release estável do upstream.

1. Ver a release: `gh release view --repo stablyai/orca --json tagName`.
2. Trazer a tag: `git fetch upstream tag <tag> --no-tags`.
3. Branch: `git switch -c sync/<tag> educt` e `git merge <tag>`.
4. Conflito esperado: o campo `version` do `package.json`. Cada release muda só ele, por cima de um commit da `main` do upstream. Fique com a versão da tag.
5. Conferir o atualizador do servidor: em `src/main/orcad/updates/orcad-remote-updater.ts`, `ADVERTISES_CAPABILITY` estava `false` na v1.4.295. Se virar `true`, um cliente pode mandar o servidor baixar a versão oficial do upstream, que sobrescreve o fork. Antes de subir essa sincronização, aponte o atualizador para o fork ou desligue-o.
6. Conferir se o upstream lançou algo que substitui o nosso código: a [issue #23633](https://github.com/stablyai/orca/issues/23633) ("Multiplayer") e o compartilhamento em time (`src/main/bots/team-share/`, ligado pela flag `bots.teamSharing` da conta no Orca Cloud).
7. Rodar a seção "Compilar e testar o servidor".
8. Abrir o PR de `sync/<tag>` para `educt`.

## GitHub Actions

Ficam desligadas neste fork. Os workflows são os do upstream e usam segredos e máquinas deles.
