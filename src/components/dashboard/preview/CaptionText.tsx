import type { CSSProperties } from "react";
import { CAPTION_PRESETS, CAPTION_SCALE, DEFAULT_PRESET } from "@/lib/video/captionPresets";

// Desenha a legenda do mesmo jeito que o gerador de vídeo (render.ts / buildAss):
// mesma fonte (Roboto), tamanho (× CAPTION_SCALE), cor, contorno, caixa e
// maiúscula/minúscula. As medidas são em "cqw" (% da largura do quadro de 1080 px),
// por isso funcionam em qualquer tamanho. O elemento pai precisa ter
// `container-type: inline-size`.
const px = (n: number) => `${(n / 1080) * 100}cqw`;

// No ASS, "Fontsize" é a altura da linha inteira (subida + descida da fonte), não o corpo da
// letra. Na Roboto isso é 1,319 × o corpo — medido num quadro real do gerador (libass), onde
// a legenda "Destaque" ocupa 918 px de 1080. Por isso o corpo no CSS é fontSize ÷ 1,319.
const ROBOTO_LINE = 1.2;

export function captionCss(styleName: string | null): CSSProperties {
  const base = (styleName && CAPTION_PRESETS[styleName]) || DEFAULT_PRESET;
  const fontSize = Math.round(base.fontSize * CAPTION_SCALE);
  const outline = base.outlineWidth > 0 || base.boxed ? Math.round(base.outlineWidth * CAPTION_SCALE) : 0;

  const css: CSSProperties = {
    fontFamily: '"VirazoCaption", Roboto, Arial, sans-serif',
    fontWeight: base.bold ? 700 : 400,
    fontSize: px(fontSize / ROBOTO_LINE),
    lineHeight: ROBOTO_LINE,
    color: base.primaryColor,
    textAlign: "center",
    textTransform: base.transform ?? "none",
    textShadow: `${px(1)} ${px(1)} 0 rgba(0,0,0,0.4)`,
  };
  if (base.boxed) {
    // Medido no quadro real: no ASS (BorderStyle 3) a caixa usa a cor do contorno (preto),
    // não a "boxColor", com ~5 px de folga em cima/baixo e ~7 px nas laterais.
    css.background = base.outlineColor;
    css.padding = `${px(outline)} ${px(outline * 1.4)}`;
    css.boxDecorationBreak = "clone";
    css.WebkitBoxDecorationBreak = "clone";
  } else if (outline > 0) {
    // O contorno do ASS fica por fora das letras; o do CSS é centrado — por isso o dobro.
    css.WebkitTextStroke = `${px(outline * 2)} ${base.outlineColor}`;
    css.paintOrder = "stroke fill";
  }
  return css;
}

export default function CaptionText({ styleName, text }: { styleName: string | null; text: string }) {
  // O <p> com fonte/linha zeradas evita que a "linha base" do pai aumente o espaço entre as linhas;
  // quem manda na altura da linha é só o <span> (igual ao ASS: linha = Fontsize).
  return (
    <p style={{ margin: 0, maxWidth: "100%", textAlign: "center", fontSize: 0, lineHeight: 0 }}>
      <span style={captionCss(styleName)}>{text}</span>
    </p>
  );
}

export const SAMPLE_CUE = "Toda noite, ela orava em silêncio";
