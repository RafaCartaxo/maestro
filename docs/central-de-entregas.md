# Central de entregas

A central reúne o plano, os arquivos de evidência, o Auto Run dos agentes, as consultas entre agentes, os eventos do Cue e as cotas do Codex. É uma visão local de leitura. O navegador e a CLI consultam a mesma implementação. Nenhum deles envia prompts.

## Como acompanhar em um minuto

O campo `missingEvidence` lista arquivos indisponíveis e `emptyEvidence` lista arquivos de zero bytes. Quando todas as tarefas estão marcadas, a conferência desses arquivos tem prioridade sobre o aceite. A presença do arquivo exige validação do conteúdo pelo responsável.

Com um documento configurado, a central recalcula `next` a cada leitura. Uma interrupção explícita (`document.halt`) ou uma aprovação humana pendente (`document.gate`) tem prioridade sobre a primeira tarefa aberta. A linha indicada começa em 1. Quando todas estão marcadas, confira as evidências antes de avaliar o aceite. Se a leitura falhar ou não houver tarefas, pede conferência do documento. A orientação original fica em `manualNext`. Sem documento, prevalece a orientação manual.

1. **Escolha o projeto.** A primeira aba representa a prioridade atual. Leia o objetivo, o responsável e o critério de aceite. A orientação tem data de revisão. Se o documento ou uma evidência mudou depois disso, confira a mudança antes de seguir a sugestão.
2. **Confira o que está rodando.** Um Auto Run inativo pode coexistir com trabalho no chat. Se o serviço estiver indisponível, o painel conserva a leitura local e informa que não obteve o estado ao vivo.
3. **Veja a primeira tarefa aberta.** Expanda o título para ler a descrição e localizar a linha. A quantidade marcada mede itens do documento. O esforço de dois itens pode ser muito diferente.
4. **Compare o resultado com a evidência.** A presença de um arquivo confirma apenas que ele existe. Confira seu conteúdo e a verificação correspondente. Só considere aceite ou publicação quando houver registro explícito.
5. **Decida o próximo passo.** Em caso de pausa por erro, confira a mensagem. Se a execução terminou, conserve os resultados parciais, revise o primeiro item aberto e só então inicie outro lote. Se estiver esperando uma decisão, registre a pergunta e o responsável.

O painel consulta dados a cada minuto quando visível e ao voltar à aba. O botão Atualizar usa um cache de até cinco segundos. A amostra da cota tem horário próprio. Contexto da conversa, cota da conta e custo estimado são medidas diferentes. Não troque de modelo por um percentual isolado.

### Atividade por aba

Em cada agente, `status` descreve o Auto Run. `chat` reúne as abas ocupadas, com espera prevista ou com resposta registrada no arquivo atual de execuções. `tabsSampledAt` indica quando a Central consultou o desktop. Se a consulta falhar, as abas aparecem como indisponíveis. `latestCue` informa o último evento encontrado na amostra de até 100 eventos do Cue.

A Central identifica a resposta pelo agente e pela aba. Agrupa as tentativas da última mensagem pelo identificador da mensagem e ignora nomeação de abas e resumos automáticos. `executionMs` mede a duração das tentativas sem contar sobreposições. `intervalMs` mede as lacunas, incluindo a espera em curso quando há previsão de cota na fila. `totalMs` soma essas duas durações. Uma lacuna pode ter outras causas. O percentual de contexto só aparece com uma estimativa válida para a mesma sessão.

Quando o Codex local informa um horário como `try again at 11:58 PM`, a nova tentativa fica prevista para cinco segundos depois desse horário. O cartão da conversa mostra a contagem regressiva e o horário. O campo `quotaRetryAt` reflete a previsão salva na fila enquanto a mensagem aguarda. O temporizador vive no desktop aberto. Horários sem fuso vindos de SSH e avisos sem hora válida seguem o intervalo de recuperação padrão.

### Modelo e continuidade

Para a primeira tarefa aberta, `agents[].nextTurn` simula o modelo e o esforço de cada agente com as configurações do agente e os marcadores do documento. O campo `warnings` avisa sobre opções ignoradas. A previsão é feita antes de substituições da execução ou da aba. O provedor pode escolher outro modelo. No Codex, `tier="high"` sozinho não seleciona Astra. Para uma revisão visual que exija Astra, confira a seleção explícita do modelo na execução.

O campo `latestAutoRun` preserva o registro AUTO mais recente do grupo nos últimos 30 dias, mesmo quando outras atividades ocupam as 12 posições do histórico. Nos registros de tarefas, `completedTaskCount` indica o aumento da quantidade de caixas marcadas. Zero pode acompanhar investigação útil. Confira o resultado e a evidência antes de repetir uma tentativa.

## Escolha do fluxo

| Situação                                     | Caminho                                                   |
| -------------------------------------------- | --------------------------------------------------------- |
| Investigar ou decidir                        | Uma conversa com o responsável pela entrega               |
| Executar trabalho independente e verificável | Auto Run com documento e evidência por resultado          |
| Obter informação específica ausente          | Uma consulta ao especialista                              |
| Reagir a uma revisão nova                    | Cue com origem, revisão, condição e destino identificados |
| Conciliar decisões de várias áreas           | Group Chat moderado                                       |
| Consultar andamento                          | Central ou CLI, sem iniciar uma rodada de IA              |

Use um responsável por conjunto de arquivos. O agente decide o método de trabalho dentro do escopo autorizado. Preserve as decisões nos documentos do projeto antes de mudar de sessão. Uma revisão já validada só deve voltar para validação por motivo registrado.

## Contrato para qualquer IA

Antes de trabalhar, consulte o painel, confira a revisão local e verifique se outro executor já está atuando. A seleção de um projeto no painel não concede permissão para editar seus arquivos. Leia as instruções do projeto de destino. Se a ação for apenas acompanhamento, pare após a consulta.

Registre no documento da entrega um resumo quando houver resultado verificável, bloqueio, mudança de direção ou encerramento. Evite uma nova chamada apenas para gerar o resumo. Use o próprio turno de trabalho.

```text
Entrega e responsável
Revisão avaliada e escopo
Resultado obtido ou parcial
Evidência com caminho e teste executado
Lacuna, impedimento ou decisão necessária
Próxima ação segura
Aceite humano, commit, push e integração registrados separadamente
```

Quando autorizado, atualize o registro manual da central com o que mudou. Use o campo note para o resultado e a pendência, next para uma ação concreta, acceptance para como validar e reviewed para a data da revisão. A central lê o arquivo novamente a cada atualização. Ela não escreve nos projetos nem altera assinaturas do Cue.

## Uso no checkout

Compile a CLI com `node scripts/build-cli.mjs`. Use `node dist/cli/maestro-cli.js list groups --json` para localizar os grupos. Guarde a configuração privada em `.maestro/central.json`. Cada entrada descreve uma entrega. O histórico e os contadores abrangem o grupo inteiro. O documento é opcional e deve ser Markdown local de até 2 MB. Use caminhos absolutos, relativos à pasta de execução ou iniciados em `~/`.

```json
[
	{
		"name": "Painel de QA",
		"groupId": "id-do-grupo",
		"owner": "Mantenedor",
		"objective": "Restaurar o foco ao retornar à lista",
		"note": "O filtro permanece, mas o foco volta ao corpo da página.",
		"next": "Reproduzir o retorno por teclado na revisão atual.",
		"acceptance": "O mesmo cartão recupera o foco visível após o retorno.",
		"reviewed": "19/12/2026",
		"document": ".maestro/playbooks/navegacao.md",
		"evidence": ["docs/diagnostico.md"]
	}
]
```

Para obter o mesmo retrato em JSON ou servir a interface, use uma das duas opções abaixo.

```bash
node dist/cli/maestro-cli.js operations --board .maestro/central.json --json
node dist/cli/maestro-cli.js operations --board .maestro/central.json --serve
```

O servidor escuta somente em 127.0.0.1 e imprime um endereço aleatório. Abra esse endereço com `open-browser <url> --agent <id> --background`. Mantenha a URL privada. Cada inicialização gera um endereço novo. Encerre o processo para encerrar o serviço.

## Fontes e limites

- **Máquina local** mostra CPU média do computador durante a consulta, RAM livre e a maior leitura disponível dos sensores de CPU compatíveis no Linux. Campos ausentes em `host` indicam medição indisponível. A aba guarda em memória até 30 consultas com os nomes dos agentes em Auto Run. O histórico inclui também as medições atribuídas por execução.
- **Recursos por agente e execução** usam duas leituras do `/proc` no Linux, com intervalo de 350 ms, somente durante a consulta. O vínculo vem de `MAESTRO_CALLER_AGENT_ID` e `MAESTRO_CALLER_TAB_ID` já presentes nos processos iniciados pelo desktop, ou do registro de atividade da CLI com PID e token de início verificados. Descendentes identificáveis são agrupados pela raiz da execução. Um filho com identidade própria distinta fica separado. Registros conflitantes de agentes para o mesmo PID e token de início impedem a atribuição pela CLI. Cada ID combina PID e token de início, inclusive quando duas execuções compartilham o mesmo agente. O próprio coletor e seus descendentes são excluídos.
- No JSON, `resourceSample` informa horário e duração, `resourceStatus` informa disponibilidade (`attributed`, `unattributed`, `unavailable`), `resourceTotals` soma as árvores atribuídas e `resources` detalha cada execução e aba, quando conhecida. CPU é a fração de capacidade total da máquina durante a amostra. RSS é a soma das páginas residentes e pode incluir páginas compartilhadas mais de uma vez. CPU fica ausente se um processo identificado surgiu ou teve PID reutilizado entre as leituras. Processos encerrados entre amostras, sem identidade ou em hosts remotos podem escapar à medição. Uma amostra vazia indica ausência de atribuição confiável. O transporte SSH local pode aparecer, mas o uso do host remoto fica fora da medida. As execuções e o histórico são instantâneos, sem monitoramento em segundo plano ou acumulado por tarefa.
- **Recusas** curtas e isoladas em português ou inglês geram um aviso no chat e interrompem o Auto Run. O log de conclusão do chat registra `outcome`, código de saída, aba, modelo configurado quando disponível e número de eventos de ferramenta observados no turno. Uma resposta classificada como `answered` ainda precisa da conferência das evidências.

- **Plano e evidências** usam o documento e os arquivos declarados. Os exemplos de checkbox em blocos de código são ignorados.
- **Histórico** mostra até 12 registros por grupo nos últimos 30 dias. As consultas são registros AGENT no mesmo período. Os resumos podem conter dados privados. A central não envia respostas completas ao navegador.
- **Cue** conta os eventos do grupo nos últimos 30 dias entre os 100 mais recentes do ambiente. Não some esses eventos às consultas para estimar entregas.
- **Cotas** usam as últimas amostras disponíveis, sem expor e-mail ou chave da conta.
- **Investigação no desktop** pode continuar em Auto Run (Ctrl + Shift + 1), History (Ctrl + Shift + H), Director’s Notes (Ctrl + Shift + O) e Usage Dashboard (Ctrl + Alt + U) nos atalhos padrão do Linux.
