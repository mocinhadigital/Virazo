// Estilos de legenda do vídeo final. Arquivo SEM "server-only": o gerador de vídeo
// (render.ts) e a prévia na tela leem exatamente estes valores, para a prévia
// mostrar a mesma fonte, cor, contorno e posição do vídeo pronto.

// Legenda dos vídeos normais ~30% maior que o tamanho base dos estilos; o
// Vídeo Realista passa o próprio layout. Continua no rodapé (marginV).
export const CAPTION_SCALE = 1.3;

// Distância da legenda até o rodapé do vídeo (1920 px de altura), em pixels.
export const DEFAULT_CAPTION_MARGIN_V = 180;

export type CaptionPreset = {
  fontSize: number;
  primaryColor: string; // hex "#rrggbb"
  outlineColor: string; // hex "#rrggbb", ignorado se outlineWidth = 0
  outlineWidth: number; // unidade ASS "Outline", relativa a PlayResX/Y
  bold: boolean;
  boxed: boolean; // true = caixa opaca atrás do texto (BorderStyle 3), false = contorno (BorderStyle 1)
  boxColor?: string; // hex, só usado quando boxed = true
  transform?: "uppercase" | "lowercase";
};

// Nomes e valores dos 3 estilos do vídeo avulso (CAPTION_STYLES em
// CreateVideoWizard.tsx) e dos 4 estilos de série (SERIES_CAPTION_STYLES em
// seriesOptions.ts). Cor, presença/ausência de contorno e caixa-alta/baixa
// dos estilos de série vêm dos valores reais medidos no preview do
// AutoShortz; a espessura exata do contorno não é diretamente portável de
// um preview em CSS pra unidades ASS num vídeo 1080x1920, então aqui ela é
// aproximada mantendo a mesma ordem relativa (Suave sem contorno < Traço
// forte < Destaque vermelho < Impacto, do mais fino ao mais grosso).
export const CAPTION_PRESETS: Record<string, CaptionPreset> = {
  // --- vídeo avulso ---
  "Clássica": {
    fontSize: 52,
    primaryColor: "#ffffff",
    outlineColor: "#000000",
    outlineWidth: 3,
    bold: true,
    boxed: false,
  },
  "Destaque": {
    fontSize: 58,
    primaryColor: "#ffffff",
    outlineColor: "#000000",
    outlineWidth: 4,
    bold: true,
    boxed: true,
    boxColor: "#4C3BFF",
  },
  "Minimalista": {
    fontSize: 44,
    primaryColor: "#ffffff",
    outlineColor: "#000000",
    outlineWidth: 1,
    bold: false,
    boxed: false,
  },
  // --- séries ---
  "Traço forte": {
    fontSize: 52,
    primaryColor: "#ffffff",
    outlineColor: "#000000",
    outlineWidth: 3,
    bold: true,
    boxed: false,
    transform: "uppercase",
  },
  "Destaque vermelho": {
    fontSize: 52,
    primaryColor: "#ff3b30",
    outlineColor: "#000000",
    outlineWidth: 4,
    bold: true,
    boxed: false,
    transform: "uppercase",
  },
  "Suave": {
    fontSize: 44,
    primaryColor: "#ffffff",
    outlineColor: "#000000",
    outlineWidth: 0,
    bold: false,
    boxed: false,
    transform: "uppercase",
  },
  "Impacto": {
    fontSize: 58,
    primaryColor: "#ffffff",
    outlineColor: "#000000",
    outlineWidth: 5,
    bold: true,
    boxed: false,
    transform: "lowercase",
  },
};

export const DEFAULT_PRESET: CaptionPreset = CAPTION_PRESETS["Clássica"];
