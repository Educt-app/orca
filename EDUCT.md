# Orca da Educt (fork)

Fork do [stablyai/orca](https://github.com/stablyai/orca), licença MIT. O objetivo é um servidor do Orca compartilhado pelo time: cada pessoa pareia o próprio Orca oficial com ele, e o servidor sabe quem é cada um. O plano está na task EDU-1398 do Linear, no projeto "Hub de inteligência da Educt".

## Branches

| Branch           | O que tem                                                         | Recebe PR                                |
| ---------------- | ----------------------------------------------------------------- | ---------------------------------------- |
| `educt` (padrão) | A versão estável do upstream que adotamos, mais o código da Educt | Sim. Toda task sai dela e volta para ela |
| `main`           | Cópia da `main` do upstream, sem código nosso                     | Não                                      |

A branch de cada task usa o nome que o Linear gera ("Copy git branch name").

## Onde fica o código da Educt

Todo código novo fica em `src/main/educt/`. Fora dessa pasta entram só os pontos de integração, listados na tabela abaixo. Isso mantém a sincronização com o upstream sem conflito fora desses pontos.

| Arquivo do upstream | O que muda | Task |
| ------------------- | ---------- | ---- |
| (nenhum ainda)      |            |      |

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
