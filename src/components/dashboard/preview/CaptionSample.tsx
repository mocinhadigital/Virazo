import CaptionText, { SAMPLE_CUE } from "./CaptionText";

// Exemplo visual de uma opção de legenda: um pedaço do quadro do vídeo (9:16) com a
// legenda no formato real (mesma fonte, cor, contorno e posição relativa).
export default function CaptionSample({ styleName, className = "" }: { styleName: string; className?: string }) {
  return (
    <div
      className={`relative mx-auto aspect-[16/7] w-full max-w-[220px] overflow-hidden rounded-xl bg-gradient-to-b from-[#4a4a4f] to-[#2a2a2e] [container-type:inline-size] ${className}`}
    >
      <div className="absolute inset-x-[5.56%] bottom-[14%] flex justify-center">
        <CaptionText styleName={styleName} text={SAMPLE_CUE} />
      </div>
    </div>
  );
}
