import { redirect } from "next/navigation";
import GuiasContent from "@/components/dashboard/guias/GuiasContent";
import { hasReadyGuides } from "@/components/dashboard/guias/guides";

export default function GuiasPage() {
  // Sem nenhum guia pronto (com vídeo), a seção inteira fica escondida: quem abrir o endereço
  // direto volta para o início.
  if (!hasReadyGuides) redirect("/dashboard");

  return (
    <div className="mx-auto max-w-[980px]">
      <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-white">Guias</h1>
      <p className="mt-2 max-w-[60ch] text-[15px] text-zinc-400">
        Aprenda a extrair o máximo do Virazo — do primeiro vídeo aos primeiros resultados.
      </p>

      <GuiasContent />
    </div>
  );
}
