# Central de entregas

A central reúne o plano, os arquivos de evidência, o Auto Run dos agentes, as consultas entre agentes, os eventos do Cue e as cotas do Codex. É uma visão local de leitura. O navegador e a CLI consultam a mesma implementação. Nenhum deles envia prompts.

## Entregas e Execuções

Clique em **Central** no cabeçalho para abrir Entregas no grupo do agente atual. É a única entrada do cabeçalho, no computador e no celular. Com pausas ou interrupções, o botão mostra a contagem e abre a visão geral. O menu lateral também oferece **Central · Entregas e Execuções**. Escolha o grupo e o pedido em **Entregas**. Use **Ver execuções do pedido** para conferir as tentativas e **Voltar à entrega** para rever o mesmo pedido. Atualize para reler as sessões salvas. O atalho do AgentRun Dashboard e a paleta **Central (AgentRun Dashboard)** mantêm a visão geral. Overview, Runs e Campaigns continuam globais. O Histórico lateral continua independente.

A CLI abre a mesma janela e consulta os dados sem abrir a interface.

Os exemplos usam `maestro-cli`. No RPM e no DEB, o comando é `node /opt/Maestro/resources/maestro-cli.js`.

```bash
maestro-cli open central
maestro-cli open central --tab executions
maestro-cli open central --tab deliveries
maestro-cli operations --context id-do-grupo --json
```

Os acessos `open agent-run-dashboard`, `open runs` e `open run-monitor` continuam disponíveis. No painel de `operations --serve`, expanda um pedido e alterne entre as duas visões. O painel conserva o plano e as evidências quando há um arquivo configurado. O desktop continua mostrando pedidos e tentativas mesmo sem ficha ou com a fonte indisponível.

No JSON de `--context`, localize o pedido em `requests` pelo grupo e pela combinação de `origin.agentId`, `origin.tabId` e `origin.messageId`. Confira os mesmos campos em cada destino de `tasks`. Tanto a origem quanto os destinos trazem `attemptRuns` com `runId`, `status`, `createdAt` e `updatedAt`, em ordem de início. O vínculo exige origem e etapa confirmadas. Uma inferência antiga pode conservar contagens e resultado técnico, mas não fornece uma lista de tentativas verificadas. Um cancelamento pode coexistir com uma tentativa concluída. Na retenção adicional, até 2.000 respostas antigas compartilham a janela global e podem ter apenas dados mínimos. Uma lista vazia não autoriza reenvio.

## Board privado no desktop

Defina `CENTRAL_BOARD` no ambiente do aplicativo antes de iniciar o Maestro. Use um caminho absoluto para o JSON local. A janela principal consulta o processo principal por grupo ao abrir, trocar de grupo ou clicar em **Refresh**. Enquanto a ficha está aberta, a próxima consulta começa 15 segundos após o fim da anterior. O Refresh manual aguarda a leitura em curso. A busca, o filtro e o cartão selecionado são preservados no grupo enquanto o cartão estiver no recorte. A consulta é somente leitura, sem servidor, endpoint ou descoberta automática de diretórios. Um processo já aberto conserva o ambiente de inicialização.

A CLI oferece um resumo em `board.summary` quando há ficha. Para cada cartão, exporta somente `id`, `status` do Jira, `order` e `dependencies`. Os textos e estados dos comentários e cenários da Daily ficam no desktop local, fora da saída da CLI, do acesso pelo Maestro Web e da telemetria. A opção `--board` continua explícita na CLI.

```bash
maestro-cli operations --board "$CENTRAL_BOARD" --context id-do-grupo --json
```

- O desktop aceita uma ficha direta ou uma referência `{ "groupId": "grupo", "source": "grupo.json" }` a um arquivo irmão, sem referências encadeadas. Use arquivos JSON regulares sem links simbólicos, de até 8 MB para o índice e a fonte, e até 2 MB para a prova. Configure somente um índice confiável. O renderer solicita um grupo local com agentes e recebe campos selecionados. Caminhos de prova, documentos, evidências e histórico bruto ficam fora dessa projeção.
- `delivery.id` identifica uma atualização. `batch`, `task` e `attempt` identificam o trabalho dentro do grupo. A revisão declarada participa da comparação da prova. `next` é a orientação da ficha. A recomendação calculada em `context.next` pode alertar sobre atividade ou prova ausente. Nesse caso, `context.manualNext` conserva a orientação da ficha. O contador de agentes ocupados acompanha o grupo inteiro.
- A extensão opcional `observacaoPrumo` fornece `quando`, `validaAte` e `renovar`. A validade depende de `validaAte` em ISO 8601. Em `fontes`, `rodada.id` e `rodada.estado` identificam o painel. As chaves literais `painel.head` e `git.head` indicam a revisão da rodada e o Git observado. A comparação aceita abreviações por prefixo a partir de sete caracteres hexadecimais. `cli` e `cli.aviso` são indícios independentes. Nenhum deles comprova aceite.
- `observacaoPrumo.fontes.central` aceita `versao: 1`, `demanda`, `dia`, `dailyDisponivel`, `referencia` e `cartoes`. A lateral mostra até 500 cartões com `id`, `titulo`, `jira`, `ordem`, `grupo`, `motivo`, `dependeDe`, `comentario` e `cenarios`. O campo `dia` usa AAAA-MM-DD. A ordem, o motivo e as dependências vêm da referência histórica e não determinam prioridade ou bloqueio atual. Cada comentário tem `estado` e `texto`. Cada cenário também tem `id`. Limites por cartão de 100 cenários e 100 dependências. Campos de texto são limitados a 600 caracteres. Sem v1, as chaves `jira.*` fornecem somente identificadores, pois os valores podem ser assinaturas de cache.
- Os filtros **Todos**, **Prioridades** (ordem histórica), **Conferir** (alerta) e **Sem comentário** (sem comentário geral do cartão) mostram os totais antes da busca. Se a Daily estiver indisponível, os dois últimos ficam desativados. Busque por cartão, título, estado, cenário ou dependência. O aviso de divergência sinaliza Jira concluído com comentário pendente, bloqueado ou reprovado no cartão ou cenário. O alerta não muda o estado do cartão. Sem comentário, não se presume reprovação. Com `dailyDisponivel: false`, os comentários e cenários são ignorados. Confira a data e o pacote antes de decidir. A Central não altera o Jira nem infere decisão a partir da Daily, da ordem ou de um teste aprovado.

Quando `delivery.stage` é `failed` ou a prova da mesma tentativa informa `result: "failed"`, o campo opcional `delivery.failureDisposition` distingue `new` (Falha nova), `known` (Falha conhecida) e `accepted-with-reservations` (Aceita com ressalva). Sem valor reconhecido, a Central mostra Falhou. A classificação não altera o resultado técnico, não concede aceite geral e não depende do texto de notas ou impedimentos. A ficha mantém a próxima ação escrita em `next`. O painel de operações a preserva em `manualNext` quando há um aviso automático em `next`.

No desktop, na versão Web e na página local, a Central consulta o arquivo que o observador pode publicar ao lado da fonte um arquivo como `qa.json.observador.json`. A Central lê apenas a versão 1 com `conferidoEm` e `validoAte` em ISO 8601. A ficha vencida e o observador ativo podem aparecer juntos. A cada atualização, a validade vencida gera o aviso Observador sem atualização, mesmo quando a ficha não mudou. Um arquivo inválido gera alerta próprio. Sem esse arquivo, a página funciona como antes. O sinal de atividade não renova a prova da entrega.

### Troca de lote no Entrega QA

1. Antes de delegar, consulte o contexto do grupo e confira `recordId`, `batch`, `attempt`, `stage` e `revision`. Compare demanda, pacote, cartões, ambiente e suíte com a configuração do observador do Prumo. Com `lote_esperado` definido, cada troca exige validar o vínculo completo.
2. Confira o primeiro ciclo do observador. A releitura do desktop só mostra o que chegou à fonte. Se aparecer `lote protegido`, identifique a divergência antes de alterar a configuração. Uma ficha técnica externa com publicação continua protegida mesmo com o lote correto. Preserve o histórico e aguarde uma ficha elegível da nova rodada.
3. Se a espera pela delegação expirar, confira a aba, o processo e o artefato da execução antes de reenviar. Registre no acompanhamento o último progresso confirmado, quem vai conferir a execução e quando. Só abra outra tentativa se houver nova execução.
4. No fechamento, separe os casos de teste da preparação de dados (seed). Registre falhas, pulados, escopo excluído, revisão testada e publicação. Releia a ficha e confirme o próximo responsável. O merge e a fase `technical` não autorizam publicar no Jira ou declarar aceite.

## Pedidos e delegações

No desktop, a lista de pedidos e a ficha do grupo se atualizam de forma independente, 15 segundos após cada leitura. Para novas delegações no mesmo grupo com `--notify-on-complete`, a Central mostra quando o prazo de retorno expirou. A CLI expõe o instante em `requests[].tasks[].callbackTimedOutAt` (milissegundos desde a época Unix). O aviso depende do vínculo registrado e da janela de origem disponível no vencimento. Não há reconstrução de avisos antigos.

Se a fila da aba indicar retomada por limite, o aviso informa a espera e, quando disponível, a hora em UTC. A conclusão fica pendente até a retomada. Após a espera por limite, duas consultas consecutivas à fila sem a retomada confirmam a ausência após o vencimento. Uma consulta com erro interrompe essa contagem. No prazo configurado (3600 segundos por padrão), um processo ativo na aba ou um Auto Run acompanhado gera um único aviso de continuidade. Sem atividade nem retomada agendada, o retorno expira. Um aviso intermediário não substitui a resposta final nem executa o modelo de conclusão personalizado.

Ao delegar dentro do grupo, use `--notify-on-complete <agente-de-origem> --callback-tab <aba-de-origem>`. Com `callbackId` confirmado, siga com trabalho independente ou encerre o turno. O retorno chega à aba indicada. Evite consultar a transcrição em sequência. Se receber `CALLBACK_NOT_ARMED` com `dispatched: true`, a mensagem já foi entregue. Verifique a fila ou a aba de destino indicada por `tabId`.

O prazo limita a espera pelo retorno. A tarefa pode continuar executando. A Central mantém o aviso junto ao resultado posterior sem criar outra tentativa. Se o resultado ainda for desconhecido, confira `maestro-cli session show <aba>` e os artefatos antes de decidir sobre uma nova execução.

Com `maestro-cli operations --serve`, a Central observa os grupos com agentes sem exigir um plano inicial. Use `maestro-cli operations --context <grupo> --json` para ler um grupo. Esse modo é somente leitura e não descobre planos externos. Quando houver um painel configurado, conserve `--board <arquivo>` para incluir decisões, pausas, provas e aceite da fonte oficial. A atividade observada nunca substitui esses registros.

Em **Pedidos recentes do grupo**, expanda o horário do pedido para conferir origem, responsáveis, tentativas, fila, verificações e artefatos. O campo `context.requests` reúne até 20 pedidos dos registros locais disponíveis. O Maestro relaciona as mensagens pelas abas e pelos identificadores gravados na delegação. Para registros antigos sem identificador, a associação exige um assunto coincidente e uma única mensagem com execução próxima ao envio (até cinco segundos). Se a delegação criou uma aba que já foi fechada, a Central exige uma única mensagem de resposta nessa mesma janela de tempo e nesse destino. Um vínculo ambíguo fica sem resultado. Uma consulta pontual não vira uma delegação.

Nos novos envios locais dentro de um grupo, a sessão guarda o vínculo entre o pedido de origem e cada mensagem de destino fora dos logs das abas. O registro contém identificadores, horários e estado de fila. O destino registra esperas por cota e cancelamentos identificáveis. Fechar as duas abas preserva esses dados após o salvamento da sessão. A exclusão do agente ou a mudança de grupo pode retirar o vínculo da leitura. Uma conversa sem delegação não entra na lista.

Cada execução de resposta identificada no AgentRun conta uma vez, inclusive no arquivo de retenção. A expiração dessas execuções pode reduzir a contagem. A espera inicial vai do registro da entrada na fila até a primeira tentativa disponível. O último prazo de cota é histórico. A contagem de artefatos e verificações vem da última tentativa identificada. Zero não prova ausência de trabalho. Uma falha sozinha não prova cancelamento. A referência de campanha aparece quando a execução informa `campaignId`. A Central não cria campanhas a partir do chat.

O campo `identity` distingue vínculo confirmado, inferido e desconhecido. A confirmação vale apenas para a identidade. O resultado técnico em `technicalStatus` não comprova entrega. A decisão humana pertence ao plano oficial. Sem recibo, confira o destino e a fila antes de qualquer ação. A memória nunca agenda reenvios.

Ao iniciar uma conversa local com o contexto do Maestro, o agente que delegou recebe referências a até três pedidos anteriores em outras abas do mesmo grupo, com até oito destinos por pedido. As referências contêm identificadores e estados, sem transcrições. Não há envio, nova execução, aceite ou publicação implícitos.

## Como acompanhar em um minuto

O campo `missingEvidence` lista arquivos indisponíveis e `emptyEvidence` lista arquivos de zero bytes. Quando todas as tarefas estão marcadas, a conferência desses arquivos tem prioridade sobre o aceite. A presença do arquivo exige validação do conteúdo pelo responsável.

Com um documento configurado, a central recalcula `next` a cada leitura. Uma interrupção explícita (`document.halt`) ou uma aprovação humana pendente (`document.gate`) tem prioridade sobre a primeira tarefa aberta. A linha indicada começa em 1. Quando todas estão marcadas, confira as evidências antes de avaliar o aceite. Se a leitura falhar ou não houver tarefas, pede conferência do documento. A orientação original fica em `manualNext`. Sem documento, prevalece a orientação manual.

Na página de `operations --serve`, os cartões do topo mostram cada grupo com a entrega, o estado e quem tem a próxima ação. Abaixo, a ficha segue sempre a mesma ordem: próxima ação escrita, situação, critério e conferência. O aviso automático aparece separado e não substitui a próxima ação. Lote, tentativa, revisão e registro ficam em **Detalhes técnicos**.

1. **Escolha o projeto.** Leia a próxima ação, o responsável e o critério de aceite. A orientação tem data de revisão. Se o documento ou uma evidência mudou depois disso, confira a mudança antes de seguir a sugestão.
2. **Confira o que está rodando.** Um Auto Run inativo pode coexistir com trabalho no chat. Se o serviço estiver indisponível, o painel conserva a leitura local e informa que não obteve o estado ao vivo.
3. **Veja a primeira tarefa aberta.** Expanda o título para ler a descrição e localizar a linha. A quantidade marcada mede itens do documento. O esforço de dois itens pode ser muito diferente.
4. **Compare o resultado com a evidência.** A presença de um arquivo confirma apenas que ele existe. Confira seu conteúdo e a verificação correspondente. Só considere aceite ou publicação quando houver registro explícito.
5. **Decida o próximo passo.** Em caso de pausa por erro, confira a mensagem na aba original. Se a execução terminou, conserve os resultados parciais, revise o primeiro item aberto e só então inicie outro lote. Se estiver esperando uma decisão, registre a pergunta e o responsável.

O painel consulta dados a cada minuto quando visível e ao voltar à aba. O botão Atualizar usa um cache de até cinco segundos. A amostra da cota tem horário próprio. Contexto da conversa, cota da conta e custo estimado são medidas diferentes. Não troque de modelo por um percentual isolado.

### Atividade por aba

Em cada agente, `status` descreve o Auto Run. `chat` reúne as abas ocupadas, com espera prevista ou com resposta registrada no arquivo atual de execuções. `tabsSampledAt` indica quando a Central consultou o desktop. Se a consulta falhar, as abas aparecem como indisponíveis. `latestCue` informa o último evento encontrado entre os até 1.000 que o Cue guarda.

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

Quando autorizado, atualize o registro manual da central com o que mudou. Use o campo note para o resultado e a pendência, next para uma ação concreta, acceptance para como validar e reviewed para a data da revisão.

A página e o desktop leem uma marcação simples nesses campos. Em `note`, comece com uma frase de resumo. Uma linha terminada em dois-pontos abre uma seção, como `Feito:` ou `Ressalvas:`, e uma linha iniciada por `- ` vira item. Em `next`, escreva uma ação por linha no formato `Quem: o que fazer`. Texto corrido continua aceito.

A central lê o arquivo novamente a cada atualização. Ela não escreve nos projetos nem altera assinaturas do Cue.

## Configurar o painel

Use `maestro-cli list groups --json` para localizar os grupos. Guarde a configuração privada em `.maestro/central.json`. Cada entrada descreve uma entrega. O histórico e os contadores abrangem o grupo inteiro. O documento é opcional e deve ser Markdown local de até 2 MB. Use caminhos absolutos, relativos à pasta de execução ou iniciados em `~/`.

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
maestro-cli operations --board .maestro/central.json --json
maestro-cli operations --board .maestro/central.json --serve
```

O servidor escuta somente em 127.0.0.1 e imprime um endereço aleatório. Abra esse endereço com `open-browser <url> --agent <id> --background`. Mantenha a URL privada. Sem arquivo de endereço, cada inicialização gera um endereço novo. Encerre o processo para encerrar o serviço.

## Uma fonte por grupo

Escolha um arquivo individual estável. Conserve nele a entrada completa do exemplo acima. Use caminhos absolutos para documentos e provas. Substitua a entrada correspondente na Central geral pelo vínculo abaixo. O caminho de `source` é relativo ao diretório do painel geral. Um grupo corresponde a um projeto.

```json
[
	{
		"groupId": "id-do-grupo",
		"source": "projetos/navegacao.json"
	}
]
```

A CLI relê a fonte a cada consulta sem cache. O servidor mantém o cache de cinco segundos. Uma referência não pode apontar para outra referência. Duplicidade, grupo ausente, fonte ilegível ou plano concorrente na referência suspendem a orientação. Confira o grupo e os arquivos indicados e retire a duplicidade. Campos manuais de compatibilidade na referência são ignorados. Painéis manuais independentes continuam válidos e não descobrem vínculos automaticamente. Uma CLI antiga exige os campos manuais completos, por isso migre o leitor primeiro ou mantenha ali um aviso neutro, sem plano nem evidências.

### Início, entrega e retomada

No procedimento de abertura de chat e no playbook, configure a mesma leitura. Troque o grupo e o arquivo pelos do projeto. O campo `context` de cada projeto no JSON completo contém a mesma decisão.

```bash
maestro-cli operations --board .maestro/central.json --context id-do-grupo --json
```

Confira `recordId`, `version`, tarefa, tentativa, revisão do checkout, fila, arquivos e efeitos já persistidos. Se o desktop estiver indisponível, a atividade é desconhecida. Uma aba ocupada pode estar em outra tarefa. Em espera de cota, verifique a tentativa na fila antes de qualquer intervenção. Nunca reenvie com base em inatividade. A Central não envia mensagens, inicia testes, aceita ou publica entregas.

O responsável pela gravação do grupo registra a troca de lote ou o resultado no próprio turno, inclusive em chat sem Auto Run. Em um pedido delegado, o executor devolve o resultado e o responsável confere e grava. O agente que grava precisa ter acesso de escrita à pasta da ficha. Quando ela fica fora do diretório dele, inclua a pasta em **Additional Directories**, na edição do agente. Grave um arquivo privado de entrada com a versão lida e a próxima entrada completa. Exemplo de entrega exclusiva por chat, sem documento.

```json
{
	"expected": "substitua-pela-versao-lida",
	"project": {
		"groupId": "id-do-grupo",
		"name": "Painel de QA",
		"owner": "Editor",
		"objective": "Conservar o foco",
		"note": "Teste de teclado concluído",
		"next": "Solicitar revisão humana",
		"acceptance": "Foco visível no cartão original",
		"reviewed": "2026-12-21",
		"evidence": [],
		"delivery": {
			"id": "navegacao-2-t1-resultado",
			"batch": "navegacao-2",
			"task": "Restaurar foco",
			"agent": "Editor",
			"attempt": 1,
			"revision": "abc1234",
			"at": 1797854400000,
			"stage": "technical",
			"channel": "chat",
			"proof": "/projeto/provas/foco.json"
		}
	}
}
```

```bash
maestro-cli operations --board .maestro/projetos/navegacao.json --record .maestro/evento.json
maestro-cli operations --board .maestro/central.json --context id-do-grupo --json
```

Compare o ID e a versão devolvidos com a releitura. Cada evento tem ID único e hora em milissegundos Unix. O comando bloqueia a fonte durante a escrita, compara a versão da entrada, preserva as entradas anteriores em `previous` e troca o arquivo atomicamente. Uma versão antiga ou ID repetido exige releitura antes de decidir. A versão cobre a entrada, os metadados das evidências e o conteúdo do plano e da prova estruturada até 2 MB. Releia o contexto depois de gravar os resultados e antes de registrar a entrega. Confira separadamente o Git e os efeitos externos. O histórico privado cresce com os eventos. O painel expõe só os IDs anteriores em `records`.

Para um lote com plano, informe `document` e use em `task` o texto integral da primeira caixa aberta, sem o marcador. Atualize o registro ao avançar. Interrupção e decisão humana do documento prevalecem. Com tudo marcado, mantenha a tarefa avaliada. Use `channel` igual a `chat` ou `auto`. Os estados são `planned`, `running`, `quota`, `paused`, `interrupted`, `failed`, `human` e `technical`. Registre impedimentos em `blocker`. Só inclua `acceptedBy` e `publication` quando houver decisões explícitas, cada uma com sua referência. São declarações do executor, sem autenticação externa. Ao trocar de lote, retire as declarações e provas antigas.

O arquivo `proof` resume um resultado do fluxo de QA existente. Use JSON de até 2 MB, sem saída bruta.

```json
{
	"groupId": "id-do-grupo",
	"batch": "navegacao-2",
	"task": "Restaurar foco",
	"attempt": 1,
	"revision": "abc1234",
	"result": "passed"
}
```

A Central compara os cinco campos de identidade. Apenas `passed` indica compatibilidade. `failed` e `skipped` ficam visíveis. Arquivos ausentes, vazios, divergentes ou fora do formato exigem conferência. A compatibilidade não valida o conteúdo do teste nem o aceite. Na página, cada grupo conserva um aviso enquanto o estado não muda. A resolução remove o aviso e uma recorrência volta a anunciá-lo. Essa deduplicação vale durante a vida da página, sem notificações externas.

## Serviço local e recuperação

A Central tem duas leituras das mesmas fichas. No aplicativo, ela mostra o grupo escolhido. No navegador, uma página reúne todos os grupos, com Auto Run, Cue, cotas e recursos da máquina.

Para abrir a página, clique em **Abrir no navegador** na janela da Central. No terminal, use:

```bash
maestro-cli operations --open     # inicia ou reaproveita e abre no navegador padrão
maestro-cli operations --start    # faz o mesmo, sem abrir, e imprime o endereço
```

Os dois usam o painel de `--board` ou, sem ele, o de `CENTRAL_BOARD`. Sem nenhum, a página mostra os grupos observados. O serviço roda separado do aplicativo e continua com o Maestro fechado. Nesse caso, as fichas e o histórico salvo continuam visíveis e a atividade ao vivo fica indisponível. Para abrir a página em uma aba do Maestro, use `maestro-cli open-browser "$(maestro-cli operations --start)" --agent <id> --background`.

O arquivo privado `<painel>.endpoint` guarda a porta e o caminho aleatório, por isso o endereço é o mesmo a cada início e pode ir para os favoritos. Ele só responde neste computador e enquanto o serviço estiver ativo. O endereço muda apenas se outro programa ocupar a porta. Não o publique nem registre em logs. Após reiniciar o computador, abra pelo botão ou pelo comando. Quando a CLI é atualizada, a próxima abertura troca o serviço antigo pelo novo no mesmo endereço.

`operations --serve` continua disponível para manter o serviço em primeiro plano ou em uma unidade própria. Sem `--endpoint`, cada execução cria um endereço novo. A CLI recusa o arquivo de endereço de outro painel.

## Fontes e limites

- **Máquina local** mostra CPU média do computador durante a consulta, RAM livre e a maior leitura disponível dos sensores de CPU compatíveis no Linux. Campos ausentes em `host` indicam medição indisponível. A aba guarda em memória até 30 consultas com os nomes dos agentes em Auto Run. O histórico inclui também as medições atribuídas por execução.
- **Recursos por agente e execução** usam duas leituras do `/proc` no Linux, com intervalo de 350 ms, somente durante a consulta. O vínculo vem de `MAESTRO_CALLER_AGENT_ID` e `MAESTRO_CALLER_TAB_ID` já presentes nos processos iniciados pelo desktop, ou do registro de atividade da CLI com PID e token de início verificados. Descendentes identificáveis são agrupados pela raiz da execução. Um filho com identidade própria distinta fica separado. Registros conflitantes de agentes para o mesmo PID e token de início impedem a atribuição pela CLI. Cada ID combina PID e token de início, inclusive quando duas execuções compartilham o mesmo agente. O próprio coletor e seus descendentes são excluídos.
- No JSON, `resourceSample` informa horário e duração, `resourceStatus` informa disponibilidade (`attributed`, `unattributed`, `unavailable`), `resourceTotals` soma as árvores atribuídas e `resources` detalha cada execução e aba, quando conhecida. CPU é a fração de capacidade total da máquina durante a amostra. RSS é a soma das páginas residentes e pode incluir páginas compartilhadas mais de uma vez. CPU fica ausente se um processo identificado surgiu ou teve PID reutilizado entre as leituras. Processos encerrados entre amostras, sem identidade ou em hosts remotos podem escapar à medição. Uma amostra vazia indica ausência de atribuição confiável. O transporte SSH local pode aparecer, mas o uso do host remoto fica fora da medida. As execuções e o histórico são instantâneos, sem monitoramento em segundo plano ou acumulado por tarefa.
- **Recusas** curtas e isoladas em português ou inglês geram um aviso no chat e interrompem o Auto Run. O log de conclusão do chat registra `outcome`, código de saída, aba, modelo configurado quando disponível e número de eventos de ferramenta observados no turno. Uma resposta classificada como `answered` ainda precisa da conferência das evidências.

- **Plano e evidências** usam o documento e os arquivos declarados. Os exemplos de checkbox em blocos de código são ignorados.
- **Histórico** mostra até 12 registros por grupo nos últimos 30 dias. As consultas são registros AGENT no mesmo período. A CLI e o navegador mostram tipos de eventos e omitem resumos, mensagens de erro e nomes de abas. O filtro de links e padrões de credenciais é preventivo. Mantenha dados privados fora dos campos de exibição.
- **Cue** conta os eventos do grupo nos últimos 30 dias, entre os até 1.000 que o ambiente guarda. Não some esses eventos às consultas para estimar entregas.
- **Cotas** usam as últimas amostras disponíveis, sem expor e-mail ou chave da conta.
- **Investigação no desktop** pode continuar em Auto Run (Ctrl + Shift + 1), History (Ctrl + Shift + H), Director’s Notes (Ctrl + Shift + O) e Usage Dashboard (Ctrl + Alt + U) nos atalhos padrão do Linux.
