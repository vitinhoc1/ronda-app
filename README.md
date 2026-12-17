# Ronda — assistente de visita hospitalar

App web instalável (PWA) para residentes de Cirurgia Geral organizarem a visita: pacientes na ordem física dos leitos, pendências, exames, prontuário resumido, evolução e passagem de plantão.

> **Ferramenta auxiliar.** O Ronda não substitui o prontuário institucional. Todo conteúdo gerado pelo **Ronda AI** (extração, resumos, sugestões) é sujeito à revisão médica. O app não prescreve, não solicita exames em sistemas externos e não toma decisões clínicas.

## Como usar no iPhone

1. Abra **https://vitinhoc1.github.io/ronda-app/** (publicado automaticamente pelo GitHub Pages a cada envio para `main`; ou publique a pasta `dist/` em outro servidor **HTTPS**).
   - Em *Settings → Pages*, a origem (*Source*) deve ser **GitHub Actions**. Com "Deploy from a branch" o GitHub publica também os arquivos-fonte, e o site fica preso em "Carregando".
2. Abra o endereço no **Safari** → **Compartilhar** → **Adicionar à Tela de Início**.
3. Na primeira abertura, escolha **Demonstração** (dados fictícios) ou **Uso real**, e crie um PIN de 6 a 12 dígitos.
4. Em Ajustes → Segurança, ative o **Face ID** (requer iOS 18+ / passkeys com PRF).

Depois de aberto uma vez, o app funciona **offline**.

## Usar no computador

Abra o mesmo endereço no Chrome, Edge ou Safari do computador (o PIN pode ser digitado pelo teclado; no Chrome/Edge dá para instalar pelo ícone da barra de endereço).

### Sincronização celular ⇄ computador (nuvem cifrada)

Em **Ajustes → Sincronização** os aparelhos passam a compartilhar os mesmos pacientes por um projeto **Supabase** do próprio usuário:

- **Criptografia de ponta a ponta:** cada registro sai do aparelho cifrado (AES-GCM) com uma chave derivada da *senha de criptografia* (PBKDF2, 600 mil iterações), que nunca é enviada. A nuvem guarda só identificadores aleatórios, números de sequência e conteúdo ilegível. A senha da conta Supabase serve apenas para entrar (não cifra nada). Token da sessão e chave ficam no cofre local, cifrados.
- **Offline primeiro:** alterações entram numa fila e são enviadas quando houver internet; recebimento a cada 20 s com o app aberto e ao voltar para ele.
- **Conflitos:** se os dois aparelhos alterarem o mesmo registro, listas com itens identificados (evoluções, pendências, procedimentos…) são somadas e nos demais campos vale a alteração mais recente.
- **Preparação (uma vez):** criar o projeto (região São Paulo), rodar o SQL mostrado no app (tabela `ronda_records` com RLS por usuário), criar o usuário em *Authentication* e informar *Project URL* + chave *anon/publishable*. O segundo aparelho usa o **código do projeto** exibido no primeiro.
- Antes de usar com pacientes reais, confirme com a instituição que é permitido guardar dados de pacientes (cifrados) em nuvem (LGPD).
- **Usuários da equipe** (Ajustes → Usuários e senhas): quem conectou o celular (dono dos dados) cria usuários com e-mail e senha; cada um entra no computador compartilhado só com o próprio e-mail e senha e vê os mesmos pacientes. A conta é criada no Supabase Auth, o acesso fica na tabela `ronda_members` (SQL de equipe, mostrado no app, rodado uma vez) e a chave de criptografia de cada pessoa é guardada cifrada pela senha dela. Depois do SQL de equipe (v2, botão "Copiar e abrir o Supabase" no app, uma vez só) tudo é feito pelo app: o e-mail é confirmado na hora (`ronda_team_confirm`), "Nova senha" redefine a senha esquecida de alguém da equipe e regrava a chave dela (`ronda_team_set_password`), e "Remover" apaga a conta (`ronda_team_delete`). As funções são `security definer` e só agem sobre contas da equipe de quem chama. "Trocar minha senha" regrava a própria chave.
- **Computador compartilhado** (hospital): na tela inicial, "Computador compartilhado" entra pela nuvem com código do projeto, conta e senha de criptografia, sem PIN. O cofre local é temporário (chave aberta só pela senha de criptografia). Ao bloquear, inatividade ou "Sair e apagar", tudo é enviado e o cofre é apagado **somente depois que a nuvem confirmar o recebimento**; sem internet, as alterações ficam cifradas no computador e são enviadas na próxima entrada (o app avisa). Fechar a aba com pendências mostra o aviso do navegador; na próxima abertura, se não houver pendências, o que restou é apagado. O código do projeto já vem no app e a entrada pede só e-mail e senha da conta: a chave de criptografia fica guardada na nuvem (linha `__acctkey`) e no computador, cifrada (AES-GCM) por uma chave derivada da senha da conta (PBKDF2 600 mil), atrelada ao e-mail e ao projeto. A senha de criptografia só é pedida se essa chave não abrir (ex.: senha da conta trocada) ou se ainda não houver chave guardada; ela é gravada no primeiro login completo. Com isso, a senha da conta passa a ser a única proteção desses dados. Bloqueio por inatividade: 1 a 180 min (Ajustes → Segurança).
- Sem a sincronização, os dados continuam só no aparelho; o backup cifrado (Ajustes → Segurança) segue disponível.

## Desenvolvimento

```bash
npm install        # copia também os dados de OCR em português para public/ocr
npm run dev        # servidor local
npm test           # testes automatizados (vitest)
npm run build      # typecheck + build de produção em dist/
npm run preview    # serve o build (com service worker)
```

Stack: Vite + React + TypeScript, sem backend. OCR com Tesseract.js (português, executado no aparelho) e leitura de PDF com pdf.js.

## O que está implementado

- **Visita**: painel do dia (internados por setor, pendências, solicitadas, feitas, visitados, novos resultados, críticos, altas previstas, aguardando cirurgia), atalhos, busca e filtros, setores recolhíveis, leitos livres opcionais, alerta de conflito de leito, seção de classificação manual.
- **Ordem física dos leitos** (Sala de Emergência 514 A→E; Urgência Maca 1→18; E1; E2; B2; CT, nas sequências definidas), editável em Ajustes → Setores e leitos. Cada leito pode ter, opcionalmente, a letra A–E (ex.: 1310 A, 1310 B), escolhida no cadastro do paciente ou em Mudar de leito; "1310 - A" vindo de listas e prescrições é reconhecido.
- **Importar lista por foto/print/PDF/texto**: OCR local, conciliação (novos, transferências, possíveis duplicidades, homônimos, leitos não reconhecidos), tela de conferência; **nenhum paciente é removido automaticamente**.
- **Paciente**: cabeçalho compacto (DIH, PO, pendências, críticos, alergias), abas Visão geral, Prontuário, Evolução, Exames, Imagem, Cirúrgico, Histórico e Pendências; navegação anterior/próximo na ordem dos leitos; busca contextual.
- **Pendências** com círculo de 3 estados (pendente → solicitada → concluída), edição inline, exclusão com desfazer, reordenação por arraste, prioridade, prazo, observação e histórico.
- **Exames laboratoriais**: importação por texto/HTML, PDF, foto; datas de coleta x liberação; parciais/corrigidos; divergências; linha padronizada (`HB | HT | LEUCO | …`), cores para alterados/críticos, tabela e curvas com faixa de referência e eventos.
- **Exames de imagem**: laudo completo editável, link para o visualizador/PACS (botão "Abrir exame"), resumo extrativo no formato `TC DE ABDOME E PELVE – DD/MM/AAAA:` preservando conclusão, grau de certeza e negativas, com laudo completo. Laudo em **PDF** (TC, USG, USTV, RM, colangio-RM…): cabeçalho do paciente, assinatura/CRM, "pág. x/y" e a nota de rodapé repetidos em cada página são removidos, o texto continua através das páginas, a data vem de "Data do Exame:", um PDF com mais de um exame (ex.: RM de abdome superior + colangiorressonância) vira um laudo para cada, conferidos um a um, e o nome do paciente do laudo é comparado com o selecionado.
- **Sinais vitais em tabela** (Prontuário → Sinais vitais → Registrar → colar a tabela do sistema → Ler): uma aferição por data/hora, resumo mínimo–máximo (TEMP | FC | FR | PAS | PAD | SAT | GLIC) e alertas (febre/hipotermia, bradi/taquicardia, bradi/taquipneia, hipertensão ≥140/90, hipotensão <90 ou PAM <65, SAT <94%, hipo <70/hiperglicemia >180) com o valor e o horário. "0,0" = não aferido (fica fora). Entra no prontuário e no texto copiado.
- **Prescrição**: envio do PDF/foto/texto da prescrição do sistema; cada item classificado como horário (com horários), se necessário (com a condição), a critério médico (ACM), contínuo ou dieta/cuidados; histórico dia a dia com itens novos, alterados e suspensos em relação ao dia anterior. PDF do **MV/SoulMV** (inclusive com várias páginas e materiais "|-> AGULHA/SERINGA" com suas próprias "Obs.:", que não entram na observação do item) é lido pelas colunas (quantidade e unidade, via de aplicação, frequência, aprazamento por data, se necessário com a condição, a critério médico (ACM), dia de antibiótico, diluente, escala de insulina e dieta em destaque) e avisa se o nome do paciente no PDF não confere com o do leito. O Ronda apenas organiza a prescrição enviada: não prescreve nem altera.
- **Descrição cirúrgica**: o procedimento tem apenas os dados básicos (nome, situação, data, horário, equipe) e a descrição cirúrgica, para digitar/ditar ou importar (PDF, foto ou texto, leitura local) a descrição completa; o texto é guardado como enviado, com data da última alteração, botão copiar e registro no histórico do procedimento. Não é resumido nem inserido automaticamente na evolução.
- **Débitos**: aba de todos os pacientes; SNG, SVD e drenos em uso aparecem nela. Registro diário (mL/24 h + aspecto + observação) por dispositivo, comparação com o registro anterior, gráfico e histórico, botão "Retirado" e copiar. Dias sem registro ficam em branco (nada é repetido do dia anterior). O débito do dia entra na linha do dispositivo na evolução e no prontuário. A aba também traz diurese (presente/oligúria/anúria + mL) e balanço hídrico (com sinal), com gráfico e histórico.
- **Usuários (opcional)**: além do PIN numérico, é possível adicionar em Ajustes → Segurança vários usuários, cada um com usuário e senha próprios, acessando os mesmos pacientes do aparelho; a auditoria registra quem fez cada ação. Adicionar, redefinir senha ou remover exige o PIN; cada usuário troca a própria senha informando a atual (mín. 8 caracteres, letras e números; exige o PIN para ativar). A senha não é armazenada: ela só embrulha a chave do cofre (PBKDF2, 310 mil iterações); erros contam no mesmo bloqueio progressivo do PIN.
- **Símbolos de status** na frente do nome (lista, cabeçalho, modo visita e passagem de plantão): 💊 prescrição do dia (automático ao importar), 🧪 laboratório, 🩻 imagem, 🔦 EDA/colonoscopia, 🧑‍🧒 interconsulta, 🩸 transfusão (também automático se a prescrição do dia tiver hemocomponente), ❌ alta, ©️ regulação CROSS (fica até desmarcar). Pendências acendem o símbolo sozinhas: 🧪 🩻 🔦 🧑‍🧒 ©️ quando estão em "solicitado" ou foram concluídas no dia; 💊 e ❌ quando a pendência de prescrição ou de alta é concluída (ex.: "previsão de alta" não conta); todos podem ser marcados à mão no card "Status do dia".
- **Gráficos**: curva suave (monotônica, sem inventar picos entre coletas), área sombreada e o valor de cada ponto em etiqueta; faixa verde = valores de referência.
- **Prescrição do MV colada como texto** (copiada do PDF ou da tela): mesmo resultado da leitura do PDF por colunas — dieta, soroterapia, medicamentos e cuidados com quantidade/unidade (inclusive quebrada em duas linhas), via, frequência, SN com condição, ACM, diluente, escala de insulina, horários e aprazamento; rodapés de página, identificação e materiais (agulha, seringa, lanceta) ficam de fora, e o paciente/leito do texto é comparado com o selecionado.
- **Permissões por usuário**: em Usuários e senhas (equipe) o dono toca em "Permissões" e desliga o que cada pessoa não pode fazer: alterar configurações, editar setores e leitos, mudar paciente de leito, registrar alta/óbito/transferência, editar cadastro e excluir registros. Ficam na coluna `perms` de `ronda_members` (SQL de equipe v3), que só o dono altera e o membro só lê; o app relê a cada sincronização. Usuários locais (Ajustes → Segurança) têm o mesmo controle, salvo com o PIN. O bloqueio vale no aplicativo (botões ocultos e ação recusada no armazenamento local); criar/remover usuários continua só do dono.
- **Exames colados do sistema**: além do texto livre, a tela Importar exames reconhece (1) a tabela de resultados do MV ("CRE - CREATININA SORO … ASSINADO" com as linhas recuadas "RESULTADO 0,30 mg/dL"; o setor "GE3" não vira valor, % e absoluto do diferencial ficam juntos, plaquetas corrigidas entram uma vez) e (2) o laudo do laboratório com resultados anteriores (tabela "Resultado Atual / Resultados Anteriores" e linhas "nº - dd/mm/aaaa - valor |"): o atual fica na data do "Recebido:" e cada anterior na própria data, sem faixas de referência nem notas. O mesmo laudo em **PDF** também é lido: as linhas são remontadas pela proximidade vertical (nome e valores ~1 pt desalinhados ficam juntos), subscritos da gasometria ("pO 2", "HCO 3") e a unidade "10^6/uL" são reunidos, e o BE negativo mantém o sinal. O nome do paciente do laudo ("RA: … - NOME") é comparado com o selecionado.
- **Prontuário** (estrutura IDENTIFICAÇÃO … PENDÊNCIAS) e **Importar prontuário** (separa evoluções por data, a mais recente como atual, não sobrescreve sem confirmação). Aceita também a evolução de enfermaria ("# ENFERMARIA -- CIRURGIA GERAL #"): DIH dd/mm sem ano, CONTROLES (faixas não viram SSVV pontuais), AP/AC/ABD/EXT dentro do exame físico, IC → interconsultas, e labs com datas curtas ("- 11/12: HB …") separados por dia. Em "Campos do prontuário" há o campo **Evolução** (editável): o texto da seção "EVOLUÇÃO" da evolução mais recente vai para a aba Evolução, na data de referência. A seção "# EXAMES COMPLEMENTARES" é separada **um exame por item** ("- RX TORAX: …", "- TC ABD C/C: …") e cada um vai para a aba Imagem com a sua data: a escrita junto ao nome ("RX TORAX (16/12):", "15/12/2026 - USG:") ou, sem ela, **a data é pedida** (atalho "Usar data da evolução"); repetições são unidas e o laudo de cada exame é mantido na íntegra. Os exames de sangue da evolução entram na aba Exames separados pelas datas descritas ("- 15/12: HB …"); os que não têm data ficam marcados "sem data: informe" e a importação só é salva depois que a data for preenchida (o mesmo vale para os exames de imagem). E a admissão de trauma (ATLS): linha solta "PA: … FC: … SAT: … DX: …" → sinais vitais; ABCDE ("A:" a "E:", em sequência) e SECUNDÁRIO → exame físico; AMPLE ("A - / M - / P - / L - / A -") → alergias, medicações, antecedentes/cirúrgicos e, na HPMA, última refeição e ambiente/eventos; "CONDUTA ORIENTADA POR …" sem dois-pontos → condutas.
- **Evolução** "CIRURGIA GERAL – EVOLUÇÃO DIURNA": preenchimento automático, ditado, correção e abreviações, seleção de procedimentos/exames/imagem, rascunho automático, cópia, texto e PDF. Exame físico e sinais vitais nunca são copiados de dias anteriores.
- **Acompanhamento cirúrgico** diário (dieta, flatos, drenos, diurese, balanço) com gráficos.
- **Modo visita**, **Passagem de plantão**, **Histórico/arquivo** (alta, transferência, óbito, readmissões).

## Segurança e privacidade

- Dados cifrados no aparelho (AES-256-GCM); chave protegida pelo PIN (PBKDF2-SHA256, 310 mil iterações) e opcionalmente por passkey/Face ID (WebAuthn PRF).
- Bloqueio automático, bloqueio progressivo após PINs errados, registro de auditoria, retenção configurável, backup cifrado, exclusão total.
- Ambientes **Demonstração** e **Uso real** separados; a demonstração usa apenas dados fictícios e é sinalizada na tela.
- OCR e Ronda AI rodam **localmente**: nenhum dado identificável é enviado a serviços externos de IA.
- Exportação em PDF no uso real fica desativada até ser autorizada (Ajustes → Segurança).

## Limitações conhecidas

- **Integração laboratorial (CientificaLab)**: o app só se conecta a interfaces oficiais e autorizadas (FHIR R4). Não há API pública do CientificaLab; o app não acessa portais com login nem contorna CAPTCHA. Sem autorização institucional, use a importação manual (texto, PDF ou foto), que é totalmente funcional.
- **Atualização a cada 15 min** ocorre apenas com o app aberto; o iOS não garante execução em segundo plano para PWAs.
- O **ditado** usa o reconhecimento de fala do navegador (no iPhone, o serviço da Apple).
- O OCR depende da qualidade da foto; sempre confira a tela de revisão.
