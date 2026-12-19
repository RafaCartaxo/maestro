# O que muda nesta versão do Maestro

Esta distribuição mantém mudanças locais sobre o [Maestro oficial](https://github.com/RunMaestro/Maestro). A branch de trabalho é `maestro-local`. O projeto e as alterações conservam a [licença AGPL-3.0](../LICENSE).

## Base inicial

- Versão oficial [v1.0.4](https://github.com/RunMaestro/Maestro/releases/tag/v1.0.4), commit [508ef120](https://github.com/RunMaestro/Maestro/commit/508ef1201846f16fdf79f3b75ce17db838aa2dbc).
- Primeira instalação local no Fedora com o RPM `maestro-1.0.4-2.x86_64`.
- [Comparar a branch com a base inicial](https://github.com/RafaCartaxo/maestro/compare/508ef1201846f16fdf79f3b75ce17db838aa2dbc...maestro-local).

## Base integrada

- Versão oficial [v1.0.6](https://github.com/RunMaestro/Maestro/releases/tag/v1.0.6), commit `c321fd66`.
- O parser de sessões Codex processa os arquivos locais em segundo plano e conserva as métricas de contexto, custo estimado e chamadas de ferramentas da distribuição.
- A consulta OAuth oficial do Claude fornece a leitura de cotas e inventário de resets. A consulta automática do perfil Linux padrão continua restrita à leitura direta.
- A contagem de uso do Claude incorpora o preço de cache de uma hora e mantém a atualização progressiva de respostas repetidas no histórico.

## Melhorias locais

| Área                    | O que mudou                                                                                                                                                                   | Como conferir                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Context Timeline        | Cabeçalho e Timeline usam a amostra de contexto da aba ativa. Cada ponto conserva a janela usada na medição. Lacunas indicam eventos sem uma medição válida.                  | Abra duas conversas do mesmo agente e alterne entre elas. A curva deve acompanhar a aba.               |
| Codex                   | A ocupação usa a última chamada do modelo. O registro local recupera amostras quando o fluxo só informa totais do turno. Capturas duplicadas do mesmo evento são conciliadas. | A regressão com 409.335 de 475.000 tokens deve exibir 86%.                                             |
| Claude Code             | A ocupação usa a última chamada válida do assistente principal. Ao abrir uma conversa antiga, o Maestro pode recuperar essa amostra do registro local.                        | Abra uma aba ociosa com histórico local e confira o anel de contexto e o ponto recuperado no Timeline. |
| Barra de uso            | O cabeçalho mostra contexto e cotas da conta separadamente, com detalhes de tokens, atualização manual e indicação de leitura anterior.                                       | Abra os detalhes da barra e compare o contexto da conversa com as cotas de 5 horas e semanal.          |
| Modelos e custo         | A interface usa o modelo reportado quando disponível. O custo do Codex pode ser estimado a partir das chamadas registradas e é identificado como estimativa.                  | Confira a identificação do modelo e o rótulo do custo no cabeçalho.                                    |
| Instruções para agentes | O `AGENTS.md` cabe no limite de leitura informado pelo Codex e aponta para o guia completo em `CLAUDE.md`.                                                                    | Abra uma nova sessão Codex neste checkout.                                                             |

## Acompanhamento do Auto Run no checkout

No seletor de agentes, **Needs attention** reúne os agentes com Auto Run pausado por erro antes dos grupos Live e Idle. O selo **Auto paused** mantém o progresso. Quando o agente está ocioso, a descrição da tarefa aparece abaixo do nome se estiver disponível. Selecione o agente para consultar o erro no painel Auto Run. O histórico de Activity registra tentativas individuais e pode incluir erros já resolvidos.

Use `node dist/cli/maestro-cli.js auto-run-status -a <id>` após compilar a CLI. Durante a execução, o comando mostra o documento e o progresso disponíveis. Em uma pausa por erro, informa também a tarefa e a mensagem recebidas do aplicativo. Se estiver inativo, exibe até cinco eventos recentes do agente. Cada evento mostra o resultado e a quantidade de tarefas concluídas quando registrados. Confira as datas, pois os eventos podem abranger mais de uma execução.

No histórico do desktop, o detalhe de cada tentativa por documento registra o modelo e o esforço solicitados. O provedor pode escolher outros valores. O resumo de uma parada normal mostra o último avanço e o último erro registrados naquela execução, quando disponíveis. Um erro anterior pode já ter sido resolvido.

Antes de reiniciar, confira os arquivos produzidos e a primeira tarefa aberta. Uma execução encerrada precisa de um novo início. A retomada de erro se aplica a uma execução ainda pausada.

Os prompts padrão de execução por documento e por objetivo pedem autorização específica para commit e publicação. Essa orientação não bloqueia comandos de Git. Confira também prompts personalizados e a opção de criar PR automaticamente em worktrees.

## Responsividade no checkout

Estas mudanças ainda não estão no RPM local 1.0.6-1. Para conferir, abra o Maestro compilado a partir deste checkout.

- **Conversa e busca.** Abra as duas barras laterais. Com menos de 36 rem de largura no painel da conversa, o horário passa para cima da mensagem. Na busca, o campo e os controles podem ocupar linhas diferentes. Confira Enter e Shift+Enter com vários resultados.
- **Compositor.** Confira uma sugestão de comando extensa e uma pergunta lateral com erro. O texto longo deve permanecer acessível por rolagem e os botões de confirmação devem continuar visíveis.
- **Notificações.** Teste o sino perto da borda inferior, redimensione a janela com o menu aberto e confira os quatro controles. Na central, teste origem, não lidas, detalhes e navegação por teclado. Em alertas flutuantes, verifique links longos, cópia e fechamento com a barra de rolagem visível.
- **AgentRun e Monitor de Processos.** Verifique campanhas, caminhos, comandos e nomes extensos em janela estreita e com texto ampliado. A lista de execuções deve ficar acima dos detalhes quando faltar largura.

- **Histórico no celular.** No Maestro Web em modo retrato, abra um agente, deslize da borda direita para dentro e toque em **History**. Confira filtros, nomes longos e a rolagem do detalhe. Em paisagem, o modo de leitura oculta as laterais.
- **Janelas lado a lado.** O mínimo solicitado ao sistema agora é 520 × 420. Ao reduzir a janela com foco no histórico, confira se a lateral direita permanece aberta. Ao alternar as laterais, a última aberta tem prioridade quando as duas não cabem.
- **Context Timeline.** Toque no indicador de contexto, selecione a Timeline quando houver menu e toque nos pontos do gráfico. Um toque fora fecha o painel.

### Próximas verificações de layout

- Conferir se tabelas, blocos de código e anexos do chat mantêm a rolagem dentro da mensagem com as duas laterais abertas.
- Testar a central de notificações com teclado virtual e o empilhamento de alertas com o player aberto.
- Validar o histórico e a Timeline em aparelho físico. Revisar as sessões dos agentes, as configurações e os gráficos de consumo em janelas baixas, com fontes ampliadas.

## Próximas melhorias no fluxo de manutenção

- Comparar a versão do checkout, da CLI compilada e do RPM instalado antes de validar uma correção. No Fedora, use `node -p "require('./package.json').version"`, `node dist/cli/maestro-cli.js --version` e `rpm -q maestro`.
- Verificar a disponibilidade de `g++` antes da recompilação nativa e testar a abertura de um pseudoterminal e de um banco SQLite em memória no Electron de destino.
- Agrupar os eventos do Auto Run por execução quando houver um identificador confiável. Até lá, evite somar contagens dos cinco eventos recentes.

## Como mantemos a distribuição

Em um checkout novo, adicione o projeto oficial como remoto `upstream`. O clone já usa este repositório como `origin`.

```bash
git remote add upstream https://github.com/RunMaestro/Maestro.git
```

1. Busque as tags de `upstream` e revise a próxima versão estável do projeto original.
2. Integre a tag escolhida em `maestro-local`. Atualize a seção **Base integrada** com a versão e o commit adotados e registre as mudanças que afetam o uso.
3. Rode as verificações do repositório e o teste de inicialização do pacote Linux. Registre o commit exato e os resultados nas notas de cada versão distribuída.
4. Publique o instalador e o código-fonte correspondente em uma release própria, com uma tag no formato `local-v<versão>-<revisão>`. Use o mesmo identificador de pacote para que a atualização substitua a instalação anterior e reaproveite o atalho do sistema.

Os workflows de publicação oficial, promoção de branches e manutenção automática de issues são restritos ao repositório original. A CI roda em `maestro-local`.
