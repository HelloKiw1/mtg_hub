# mtg.hub

Scanner de cartas de Magic: The Gathering em Vue 3, TypeScript e Vite.

## Executar

Requer Node.js 22.24+ ou 24+ e npm (com suporte a `node:sqlite`).

```sh
npm install
npm run dev
```

Abra a URL localhost exibida no terminal. Para gerar os arquivos estáticos:

```sh
npm run build
npm run preview
```

## O que esta versão faz

- Solicita a câmera somente ao clicar em **Ativar câmera**, com preferência pela câmera traseira no celular.
- No celular e tablet (até 1024 pixels), as páginas principais ocupam a altura disponível, com navegação inferior entre Scanner e Fichário. Sugestões e fichário mostram quatro cartas por página. A busca pelo nome ocupa uma tela própria.
- Na Home móvel, **Ativar câmera** e **Enviar foto** ficam juntos. Durante a identificação, o título aparece no topo, a captura continua visível, uma animação com cartas e as cinco cores de mana substitui a porcentagem e **Cancelar identificação** fica no rodapé. A animação respeita a preferência por movimento reduzido.
- A câmera ocupa a tela inteira da página, com sair, trocar de câmera, capturar manualmente e ligar/desligar o flash contínuo quando o navegador e a câmera oferecem `torch`. O flash começa desligado a cada abertura/troca de câmera. Após uma captura automática ou manual, desliga o vídeo e o detector e identifica somente essa foto.
- O resultado móvel segue a composição das referências do MTG Arena: carta em destaque sobre fundo escurecido, nome e manas na mesma linha, tipo destacado e ações sempre visíveis. Em pé, os painéis ficam abaixo da carta; na horizontal, ao lado. Cada habilidade fica inteira em uma página, com fonte ajustada ao espaço disponível. Instruções de escolha e seus efeitos permanecem juntos, assim como lembretes e continuações. Tocar no painel abre seu texto completo em tela inteira, com fonte maior. Imagem ampliada, tradução, dados da edição e capturas ficam em opções. Diálogos extensos podem ter rolagem interna.
- Detecta automaticamente os contornos de possíveis cartas no vídeo usando OpenCV.js em um Web Worker. Combina bordas fracas/fortes, segmentos de reta e verificações da moldura para recuperar lados interrompidos pelos dedos.
- Mostra um contorno acompanhando cada carta visível e identifica uma carta por vez, priorizando a carta maior. Após cerca de 900 ms de estabilidade, recorta a carta e corrige a perspectiva antes do OCR.
- O contorno acompanha o movimento medido na imagem imediatamente, inclusive durante a análise. Usa detalhes da arte e do texto para estimar posição e perspectiva com fluxo óptico e homografia, descartando correspondências inconsistentes. A confirmação de estabilidade controla o início da leitura e não segura o contorno na posição anterior. Durante um movimento visualmente validado, a espera pela leitura continua; quando esse apoio se perde, o contorno antigo é retirado e a carta é procurada novamente.
- Mostra quatro pontos, um em cada canto do contorno. Pontos amarelos indicam cantos estimados. O acompanhamento pode continuar com cantos encobertos se houver detalhes suficientes no restante da carta; com três cantos confiáveis, também pode estimar o quarto usando a forma anterior. A mensagem **Acompanhando o movimento da carta** aparece quando o acompanhamento visual está ativo.
- Também permite clicar na imagem da câmera ou em **Capturar e escolher** para congelar o quadro. Toque na carta para selecionar o contorno detectado; se o contorno falhar, arraste em volta da carta para recortar manualmente.
- Salva a captura recortada em memória assim que a leitura automática começa e mantém essa foto visível durante a identificação. O carregamento usa uma animação de mana, sem barra de porcentagem; cancelar preserva a captura para uma nova tentativa.
- A identificação continua usando a captura mesmo que a carta saia da imagem, seja substituída ou a câmera seja desligada. Enquanto uma captura é processada, novas detecções não substituem a imagem em andamento. O contorno acompanha apenas as cartas que ainda estiverem visíveis.
- A captura original continua visível após o resultado. Se a leitura falhar ou for cancelada, **Tentar identificar captura** processa a mesma imagem novamente, sem precisar da câmera.
- Evita reler uma carta já identificada, detecta trocas pela aparência e reinicia o fluxo quando a carta sai da imagem. Uma leitura malsucedida tem uma nova tentativa após 5 segundos; depois, retire e mostre a carta novamente.
- A saída da carta por aproximadamente 700 ms reinicia apenas o rastreamento visual. Desligar a câmera encerra o vídeo e o detector; cancelar a identificação é uma ação separada no painel **Sua carta**.
- Aceita fotos de até 15 MB como alternativa à câmera.
- Tenta alinhar fotos e recortes manuais com OpenCV e lê nome, custo, tipo, regras e atributos em regiões separadas com Tesseract.js (modelos inglês e português); se o nome não resolver, compara pistas para sugerir candidatas e mantém a leitura da carta inteira como fallback.
- Quando há várias candidatas, compara localmente a arte da captura com as imagens de referência do Scryfall, ordena as opções por semelhança e só seleciona automaticamente quando a diferença é clara.
- Exibe imagem, nome, custo de mana, tipo, habilidades e texto de ambientação; edição, raridade, idioma e legalidades ficam no diálogo do ícone de informação.
- Renderiza os símbolos de mana do custo e das habilidades com os SVGs oficiais do Scryfall e usa abreviações legíveis se essas imagens falharem. Permite consultar a versão oficial em português ou gerar uma tradução automática de cartas sem impressão localizada, e ampliar a captura usada na identificação.
- Permite criar conta, entrar, sair e alterar a senha. Fichário e decks são exclusivos de contas e ficam no SQLite privado do servidor. Novas cartas não são gravadas no armazenamento local do navegador. Uma cópia antiga pode ser transferida explicitamente para a conta e é removida após a transferência. A coleção pode ser exportada ou importada em `.txt`. Veja [contas, banco e backup no Kiwiki](docs/contas.md).
- A área **Fichário → Decks** permite criar decks com nome, descrição, capa escolhida entre suas cartas e cores de mana. Cartas ausentes ficam em cinza com contorno vermelho; quantidades insuficientes ficam vermelhas. Permite adicionar cartas do fichário ou buscar cartas ainda não possuídas e importar/exportar TXT com quantidade e nome.
- Permite escolher entre resultados ambíguos, virar cartas de duas faces e corrigir o nome manualmente.
- Mantém a captura atual durante a sessão da página. Recarregar ou fechar a página limpa a captura; uma nova captura substitui a anterior. A foto não é armazenada no Fichário. Ao confirmar **Salvar as duas imagens**, envia apenas essa dupla ao servidor local para gravá-la em `img`.

## Limites do protótipo

A identificação tenta primeiro o nome por OCR e pode usar pistas de mana, tipo e texto. Quando existem várias candidatas, compara uma assinatura perceptual da área da arte com as imagens de referência do Scryfall; essa comparação ajuda a ordenar e confirmar sugestões, mas não garante a identidade. Mantenha a carta na vertical, próxima da câmera, com o nome legível e sem reflexos. Para fotos enviadas, recorte em volta da carta para melhores resultados. A detecção usa bordas, proporções e contraste de possíveis cartas; ela não é um modelo treinado para distinguir Magic de qualquer objeto retangular. Mantenha a carta inteira na imagem, na vertical e com um fundo que contraste com as bordas. Dedos cobrindo os cantos, reflexos, fundos muito parecidos ou inclinação acentuada podem impedir a detecção. O recorte ao vivo corrige inclinações moderadas; fotos enviadas usam o fluxo de OCR direto. Molduras antigas, alternativas e cartas sem texto podem exigir a busca manual.

A busca identifica a carta, mas não comprova a edição, o idioma ou o acabamento da cópia fotografada. Esses campos pertencem à referência retornada pelo Scryfall; não há identificação automática de foil nem avaliação de autenticidade.

O Fichário e os decks ficam vinculados à conta no banco privado do servidor. Sair da conta limpa essas listas da memória da página. Exporte o arquivo `.txt` para manter uma cópia ou transferir a coleção. A importação do fichário valida IDs e nomes no Scryfall e permite somar quantidades ou substituir o conteúdo atual. Decks também aceitam listas simples como `4 Lightning Bolt`; o TXT exportado preserva nome, descrição e capa em comentários, além das quantidades. A comparação de cartas usa o identificador da carta e reúne edições diferentes. Cada deck compara com o total da coleção, sem reservar cópias entre decks.

A primeira ativação carrega o detector OpenCV.js (aproximadamente 11 MB antes da compressão). A primeira leitura baixa o motor WebAssembly e os modelos de idioma de CDNs usadas pelo Tesseract.js e pode levar mais tempo. É necessário acesso à internet para esses arquivos, para o Scryfall, para imagens das cartas e símbolos de mana e para tradução automática. A foto e a comparação visual são processadas no navegador; nomes ou pistas reconhecidas e, durante a importação, IDs de cartas são enviados ao Scryfall. Quando não há texto oficial em português, nome, tipo e regras da carta são enviados à API MyMemory para tradução; a cota gratuita pode limitar o uso. As imagens de referência das candidatas são baixadas para comparação local.

A câmera funciona em contexto seguro: **localhost** ou **HTTPS**. Acessar pelo IP da rede usando HTTP normalmente bloqueia o acesso à câmera no celular. A permissão deve ser concedida pelo usuário no navegador.

## Salvar fotos para melhorar o reconhecimento

Após uma captura automática ou seleção manual pela câmera, use **Salvar imagens em img**, no painel **Sua carta**. Confira as duas prévias e informe um nome: `exemplo_total.jpg` guarda o quadro completo da câmera e `exemplo_card.jpg` guarda a carta selecionada, ambos do mesmo instante. Os arquivos são gravados em `mtg_hub/img` quando o projeto está rodando com `npm run dev` ou `npm run preview`; nomes existentes não são sobrescritos. O botão funciona mesmo quando a identificação falha ou é cancelada.

A janela também permite visualizar as regiões atuais do OCR sobre o recorte. Consulte o [estudo de anatomia e protocolo de testes](docs/anatomia-e-testes.md) para avaliar título, mana, tipo e poder/resistência com fotos reais. Salvar exemplos não treina automaticamente os reconhecedores.

O OCR foi ajustado usando os 62 recortes reais de `img`: localização da linha do título, contraste adaptado à foto, compensação de sombras, separação da mana quando possível e seis tentativas de leitura. As tentativas adicionais usam uma faixa mais ampla para acomodar bordas maiores; leituras com fragmentos isolados são descartadas da busca por nome. O [comparativo do OCR](docs/resultado-ocr.md) registra resultados, limitações e como reproduzir com `npm run benchmark:ocr` e `npm run benchmark:title-position` (Node.js 24). O teste mede a leitura dos recortes; não é uma taxa de identificação completa pelo Scryfall.

A detecção do retângulo também foi ajustada com as fotos completas. Após tornar a validação do conteúdo obrigatória para reduzir falsos positivos, o detector mantém 50/56 contornos corretos nas fotos com a carta inteira, contra 29/56 do detector original (IoU ≥ 0,80 contra cantos marcados manualmente). Toda proposta precisa apresentar faixa de título, arte distinta, linha de tipo e painel de texto; o formato retangular sozinho não basta. O [comparativo da detecção](docs/resultado-deteccao.md) apresenta negativos, tempos, falhas e limites da avaliação. Para reproduzir: `npm run benchmark:detection` e `npm run benchmark:impostors` (Node.js 24). Essa coleta foi usada na calibração; novas sessões ainda precisam validar a generalização.

## Verificação

```sh
npm test
npm run build
```

O layout também tem uma [verificação de responsividade](docs/responsividade.md), com 91 cenários em Chrome: larguras de 320 a 1280 pixels, celular na horizontal, tablet, câmera, resultados, sugestões, fichário e diálogos. Cenários adicionais percorrem o fluxo móvel com três câmeras simuladas, controle do flash, todas as páginas de habilidades, sugestões e fichário. Para repetir com o servidor de desenvolvimento em execução: `npm run check:responsive`. Consulte o documento para configurar a URL e o caminho do Chrome. Esse teste usa dados simulados e não substitui a conferência da câmera e da lanterna em um celular físico.

Testes cobrem extração de nomes e pistas, comparação perceptual de imagens, mapeamento da imagem da câmera, consultas ao Scryfall, contornos reais do OpenCV, correção de perspectiva, troca de carta, estabilidade, desaparecimento, cancelamento e limites de repetição. O fluxo ao vivo também foi validado em navegador com vídeo simulado de cartas públicas, incluindo retirada da carta, câmera desligada durante uma consulta lenta, cancelamento sem perda da foto e nova identificação da mesma captura; a qualidade com uma webcam física depende de foco, resolução e iluminação.

## Atualização no Kiwiki

A implantação no celular Kiwiki e a correção do atualizador automático estão registradas em [deploy/kiwiki](deploy/kiwiki/README.md).

## Fontes

- [Scryfall API](https://scryfall.com/docs/api)
- [OpenCV.js](https://docs.opencv.org/4.12.0/d5/daa/tutorial_js_contours_begin.html)
- [Tesseract.js](https://github.com/naptha/tesseract.js)

Magic: The Gathering é propriedade da Wizards of the Coast. Projeto independente, sem afiliação oficial.
