// Guias da página "Guias". Um guia só aparece para o cliente quando está PRONTO, ou seja, quando tem
// conteúdo de verdade (`videoUrl` preenchido). Guias sem vídeo ficam escondidos para todos (sem
// "Em breve" e sem cadeado). Se nenhum guia estiver pronto, o item "Guias" some do menu e a página
// redireciona para o início.
//
// Para publicar um guia: coloque o endereço do vídeo em `videoUrl`.
export type Guide = {
  slug: string;
  title: string;
  description: string;
  duration: string | null;
  // Endereço do vídeo do guia. null = ainda não existe (guia escondido).
  videoUrl: string | null;
  // Só assinantes assistem: quem não tem plano vê o cadeado e o pop-up de planos. Quem já tem plano
  // ativo nunca vê cadeado nem o pop-up de planos.
  subscribersOnly: boolean;
};

export const GUIDES: Guide[] = [
  {
    slug: "primeiro-video",
    title: "Criando seu primeiro vídeo no Virazo",
    description:
      "Do cadastro ao primeiro vídeo gerado: criar sua série, escolher nicho, voz e estilo, e entender o ritmo de novos vídeos todos os dias.",
    duration: "7 min",
    videoUrl: null,
    subscribersOnly: false,
  },
  {
    slug: "pagina-monetiza-eua",
    title: "Como criar uma página que monetiza nos EUA (Facebook)",
    description:
      "Do zero à página pronta pra monetizar em dólar: criação, configuração e o caminho pra primeira receita no Facebook.",
    duration: null,
    videoUrl: null,
    subscribersOnly: true,
  },
  {
    slug: "quanto-tempo-resultado",
    title: "Quanto tempo até dar resultado (e por que a maioria desiste antes)",
    description: "",
    duration: null,
    videoUrl: null,
    subscribersOnly: true,
  },
];

export const READY_GUIDES: Guide[] = GUIDES.filter((g) => !!g.videoUrl);

export const hasReadyGuides = READY_GUIDES.length > 0;
