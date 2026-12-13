# O que muda nesta versão do Maestro

Esta distribuição mantém mudanças locais sobre o [Maestro oficial](https://github.com/RunMaestro/Maestro). A branch de trabalho é `maestro-local`. O projeto e as alterações conservam a [licença AGPL-3.0](../LICENSE).

## Base inicial

- Versão oficial [v1.0.4](https://github.com/RunMaestro/Maestro/releases/tag/v1.0.4), commit [508ef120](https://github.com/RunMaestro/Maestro/commit/508ef1201846f16fdf79f3b75ce17db838aa2dbc).
- Primeira instalação local no Fedora com o RPM `maestro-1.0.4-2.x86_64`.
- [Comparar a branch com a base inicial](https://github.com/RafaCartaxo/maestro/compare/508ef1201846f16fdf79f3b75ce17db838aa2dbc...maestro-local).

## Base integrada

- Versão oficial [v1.0.5](https://github.com/RunMaestro/Maestro/releases/tag/v1.0.5), commit `151e3c58`.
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

## Como mantemos a distribuição

Em um checkout novo, adicione o projeto oficial como remoto `upstream`. O clone já usa este repositório como `origin`.

```bash
git remote add upstream https://github.com/RunMaestro/Maestro.git
```

1. Busque as tags de `upstream` e revise a próxima versão estável do projeto original.
2. Integre a tag escolhida em `maestro-local`. Atualize a seção **Base inicial** com a versão e o commit adotados e registre as mudanças que afetam o uso.
3. Rode as verificações do repositório e o teste de inicialização do pacote Linux. Registre o commit exato e os resultados nas notas de cada versão distribuída.
4. Publique o instalador e o código-fonte correspondente em uma release própria, com uma tag no formato `local-v<versão>-<revisão>`. Use o mesmo identificador de pacote para que a atualização substitua a instalação anterior e reaproveite o atalho do sistema.

Os workflows de publicação oficial, promoção de branches e manutenção automática de issues são restritos ao repositório original. A CI roda em `maestro-local`.
