# Anatomia das cartas e testes com câmera real

## Objetivo e estado atual

Guardar pares de imagens reais para avaliar separadamente a detecção do retângulo e a leitura das letras. A captura de exemplos não treina nem altera automaticamente o OpenCV ou o Tesseract. Os primeiros ajustes do OCR já foram medidos em 62 recortes reais de `img`; veja o [comparativo e suas limitações](resultado-ocr.md). Esse teste usa as fotos salvas, sem substituir a avaliação ao vivo de novas capturas.

A detecção também foi calibrada com os 62 quadros completos: cantos externos anotados em 56 fotos inteiras, seis fotos cortadas separadas e 124 negativos derivados dos fundos. O [comparativo da detecção](resultado-deteccao.md) registra a melhoria dos contornos, o custo de processamento e as falhas restantes. Essa medição reutiliza o conjunto de calibração; a avaliação independente descrita abaixo continua necessária.

## Coleta dos pares

1. Execute `npm run dev`, abra o scanner e ative a câmera.
2. Segure uma carta para a captura automática ou use **Capturar e escolher**. Na seleção manual, clique no contorno ou arraste em volta da carta.
3. Em **Sua carta**, clique em **Salvar imagens em img**. Isso funciona durante a identificação, após cancelamento e também quando o OCR falha.
4. Confira as duas prévias e informe, por exemplo, `elfo_mao_lateral_01`.
5. Confirme a gravação. O servidor cria `img/elfo_mao_lateral_01_total.jpg` e `img/elfo_mao_lateral_01_card.jpg` no projeto.

`_total` contém o quadro completo na resolução entregue pela câmera, inclusive as laterais que a prévia pode esconder. `_card` contém somente a seleção: corrigida em perspectiva quando foi encontrado um contorno; com o recorte desenhado pelo usuário quando foi arrastada uma região. Ambos saem do mesmo quadro congelado, antes do OCR e sem as marcações da interface. O JPEG é codificado com qualidade 0,95; a resolução da câmera depende do dispositivo e do navegador. A correção automática de perspectiva produz 630 × 880 pixels.

O nome é preservado, inclusive acentos e espaços internos. Nomes de caminhos e caracteres incompatíveis com Windows são rejeitados. Se qualquer um dos dois arquivos já existir, a gravação é recusada sem substituir imagens; escolha outro nome. Cancelar a janela não grava arquivos. Enquanto a janela está aberta, a dupla exibida permanece congelada mesmo se surgir outra captura.

A gravação funciona com `npm run dev` e `npm run preview`, que executam o serviço local. Uma hospedagem apenas estática precisa implementar esse serviço para gravar na pasta do projeto. Fotos enviadas por arquivo continuam no fluxo de identificação, sem serem apresentadas como uma dupla de câmera. A captura só vai ao servidor local quando o usuário confirma **Salvar as duas imagens**.

## Anatomia e regiões usadas pelo OCR

A [descrição da Wizards](https://magic.wizards.com/en/news/feature/anatomy-magic-card-2006-10-21) situa o nome no alto à esquerda, o custo de mana à direita na mesma faixa, a linha de tipo abaixo da ilustração e poder/resistência no canto inferior direito das criaturas. A caixa de texto contém regras e pode incluir texto de ambientação. Custo de mana usa números e símbolos; letras como W/U/B/R/G são uma representação textual desses símbolos, não o desenho impresso que um OCR genérico necessariamente vai reconhecer.

As coordenadas abaixo são as **janelas atuais do projeto**, definidas em `src/services/image.ts`, e não medidas oficiais ou limites garantidos para todas as molduras. Origem no canto superior esquerdo; valores em porcentagem da largura/altura da carta alinhada.

| Campo | X inicial | Y inicial | Largura | Altura | Leitura atual |
| --- | ---: | ---: | ---: | ---: | --- |
| Título, faixa inicial | 2,5% | 2,8% | 95% | 4,2% | Uma linha; contrastes global/local |
| Mana | 69% | 2,5% | 27% | 8,5% | Uma linha |
| Tipo | 2,5% | 56% | 89% | 6,2% | Uma linha |
| Regras | 2,5% | 63,5% | 95% | 28,5% | Segmentação automática |
| Poder/resistência ou atributo | 78% | 91,5% | 19,5% | 6,5% | Uma linha |

Na janela de salvamento, **Mostrar regiões atuais do OCR** sobrepõe essas mesmas janelas à prévia do recorte. Serve para conferir o alinhamento; não é uma detecção independente das letras. Em recortes manuais com fundo ou rotação, alinhe a carta antes de avaliar essas posições.

Observações da implementação que precisam de avaliação nas fotos:

- A janela do título se sobrepõe à mana para acomodar nomes compridos. O pré-processamento remove linhas longas da moldura e procura um grande espaço vazio depois do nome para separar a mana. Quando esse espaço não existe, mantém a largura para preservar nomes longos. Além da faixa inicial e da margem ampliada, o leitor procura componentes com tamanho e alinhamento de letras nos primeiros 13,7% da imagem. Essa procura pode localizar uma faixa diferente, com margens acima e abaixo dos caracteres. Duas tentativas adicionais usam os 3,5% a 12% da altura em modo de bloco, permitindo separar a linha do nome de fragmentos da moldura. São seis tentativas limitadas; o mapa na janela de salvamento mostra as regiões nominais, sem desenhar todas as alternativas do título.
- Custos longos podem começar à esquerda dos 69%; a janela de mana precisa ser avaliada com exemplos curtos e longos. Reconhecimento dos desenhos de mana deve ser tratado separadamente do OCR de letras.
- O símbolo de edição fica próximo à linha de tipo; verificar se vira ruído no texto extraído.
- O canto inferior direito pode conter um atributo diferente de poder/resistência ou não conter esse campo. A identificação atual lê a área como texto, mas não valida nem usa poder/resistência como filtro dedicado na busca.
- Molduras antigas, cartas de duas faces, divididas, aventuras, cartas de arte expandida e outros tratamentos exigem exemplos próprios. Não aplicar silenciosamente as mesmas coordenadas como verdade para todos os layouts.

## Protocolo de avaliação

Começar com uma coleta piloto sugerida de 10 cartas diferentes, seis condições e três capturas por condição: 180 duplas. Incluir português/inglês, nomes curtos/longos, fundos de diferentes cores, terrenos e criaturas. Separar por carta e sessão de coleta os exemplos usados para ajustar parâmetros e os reservados para medir resultados; fotos quase iguais da mesma sessão não devem estar dos dois lados.

Condições: iluminação difusa; pouca luz; reflexo de sleeve; fundo com pouco contraste; inclinação; mão cobrindo parte da borda. Variar uma condição por vez inicialmente. Acrescentar quadros sem cartas e com objetos retangulares para medir falsos positivos. Para o detector, usar `_total` e marcar manualmente os quatro cantos da carta e as oclusões; `_card` automático é saída do algoritmo, não uma anotação correta por definição. Um recorte manual é útil para isolar o OCR, mas não comprova que o detector acertou.

Registrar, para cada dupla, nome real, idioma, layout, condição, modo automático/manual, cantos de referência e transcrição exata dos campos visíveis. Uma planilha de avaliação pode referenciar o basename; não é necessário alterar os dois JPGs.

| Etapa | Comparação | Medidas |
| --- | --- | --- |
| Detecção | Contorno encontrado em `_total` contra os cantos anotados | Taxa de cartas detectadas, falsos positivos, interseção/união dos polígonos (IoU), erro dos cantos dividido pela diagonal da foto |
| Alinhamento | `_card` contra a carta visível no quadro completo | Bordas cortadas, inclusão de dedos/fundo, rotação e deformação de letras |
| OCR isolado | Campo de uma carta corretamente alinhada contra a transcrição | Acerto exato por campo; taxa de erro de caracteres (CER: inserções + exclusões + substituições / caracteres de referência) |
| Identificação | Resultado selecionado contra a identidade anotada | Acerto automático, sugestão correta entre candidatas, falhas e tempo por captura |

Preservar resultados por condição e campo, além da média. Uma busca aproximada que encontra a carta não demonstra que o OCR transcreveu corretamente o nome. Símbolos de mana merecem uma métrica própria por símbolo, em vez de contar apenas caracteres de texto.

## Experimentos de melhoria

Comparar sempre a mesma coleção reservada antes/depois de cada mudança. Primeiro verificar se o retângulo cortou letras; só depois ajustar o OCR. Medir uma alteração por vez: coordenadas por layout, escala, contraste, inversão para texto claro, limiarização adaptativa e segmentação por campo. Reutilizar os arquivos capturados como entradas fixas para reproduzir falhas.

A documentação do [Tesseract](https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html) explica que inclinação, bordas, resolução, ruído e segmentação influenciam a leitura; recomenda testar o pré-processamento antes de recorrer a novo treinamento. O projeto já corrige perspectiva, amplia os campos, adiciona margem branca e aplica tons de cinza/contraste. As fotos reais permitirão verificar em quais condições esses passos ajudam ou prejudicam.

A [API do Tesseract.js](https://github.com/naptha/tesseract.js/blob/master/docs/api.md) permite selecionar regiões e configurar a segmentação. O código atual já faz passes separados e mantém a carta inteira como alternativa. Antes de trocar o modelo, medir quais falhas vêm de captura sem foco, campo fora da janela, caractere confundido e símbolo de mana. O conjunto de imagens e esta análise preparam esses experimentos; não há treinamento automático implementado.
