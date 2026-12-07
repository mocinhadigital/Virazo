import { renderHtml, renderText, type Link, type Paragraph } from "@/lib/billing/emailHtml";

// Os 8 textos aprovados dos e-mails de recuperação (assinados pela Andreia). Textos curtos, de pessoa
// para pessoa. NUNCA prometer vídeo com pessoas ou movimento: o app entrega imagens feitas por IA,
// com narração e legenda.
//   1 a 4: cadastrou e não assinou   5 e 6: gerou Pix e não pagou   7 e 8: abriu o checkout e desistiu

export type SequenceMail = { subject: string; text: string; html: string };

export const TIKTOK_URL = "https://www.tiktok.com/@virazo.app";
const SIGN = "Andreia / Equipe Virazo";

export function buildSequenceEmail(args: {
  mail: number;
  firstName: string | null;
  // Endereço do checkout (e-mails 5 a 8) ou de /planos (1 a 4). Na versão só-texto vai o endereço inteiro.
  link: string;
  unsubscribeHref: string;
}): SequenceMail {
  const name = args.firstName;
  const hello = name ? `Oi, ${name}!` : "Oi!";
  const choose: Link = { href: args.link, label: "Escolher meu plano" };
  const resume: Link = { href: args.link, label: "Continuar minha assinatura" };
  const footer: Paragraph = [
    "Não quer mais receber? ",
    { href: args.unsubscribeHref, label: "Sair da lista", plain: `Sair da lista: ${args.unsubscribeHref}` },
  ];
  const make = (subject: string, paragraphs: Paragraph[]): SequenceMail => {
    const all = [...paragraphs, [SIGN], footer];
    return { subject, text: renderText(all), html: renderHtml(all) };
  };

  switch (args.mail) {
    case 1:
      return make("Deu tudo certo aí?", [
        [`${hello} Aqui é a Andreia, do Virazo.`],
        ["Vi que você criou sua conta agora. Se ficar com qualquer dúvida pra começar, me responde aqui que eu leio."],
        ["Quando quiser, é só escolher o plano: ", choose],
      ]);
    case 2:
      return make("Quer ver como fica?", [
        [`${hello} Se você tá em dúvida, dá uma olhada em vídeos feitos no Virazo lá no TikTok: `, { href: TIKTOK_URL, label: TIKTOK_URL }],
        ["São imagens feitas por IA, com narração e legenda, em vídeo curto. Não são pessoas filmadas, pra você já saber."],
        ["Se curtir, o plano tá aqui: ", choose],
      ]);
    case 3:
      return make("Pode testar sem medo", [
        [`${hello} Queria te contar uma coisa que ajuda a decidir.`],
        ["Tem 7 dias de garantia. Se assinar e não gostar, nos primeiros 7 dias seu dinheiro volta."],
        ["O plano Diário é R$ 27 por mês. ", choose],
      ]);
    case 4:
      return make("Esse é o último", [
        [`${hello} Não quero encher sua caixa de entrada, então esse é o último e-mail que te mando sobre isso.`],
        ["Se ainda fizer sentido pra você, o link continua funcionando: ", choose],
        ["Se não der agora, tudo bem. Obrigada por ter conhecido o Virazo."],
      ]);
    case 5:
      return make("Seu Pix", [
        [`${hello} Aqui é a Andreia, do Virazo.`],
        ["Eu vi que você gerou o Pix, mas o pagamento ainda não apareceu. Se deu algum problema, me responde aqui que eu te ajudo."],
        ["Se o Pix venceu, você gera outro por aqui: ", resume],
      ]);
    case 6:
      return make("Conseguiu pagar?", [
        [`${hello} Vi que o Pix de ontem acabou não indo.`],
        ["Lembra que tem 7 dias de garantia, então dá pra testar sem medo. O app faz o vídeo com imagens de IA, narração e legenda, e você não grava nada."],
        ["Pra terminar: ", resume],
      ]);
    case 7:
      return make("Ficou alguma dúvida?", [
        [`${hello} Aqui é a Andreia, do Virazo.`],
        ["Eu vi que você abriu a página da assinatura e não terminou. Ficou alguma dúvida? Me responde aqui que eu leio."],
        ["Se quiser continuar de onde parou: ", resume],
      ]);
    case 8:
      return make("Seu link ainda funciona", [
        [`${hello} Seu link da assinatura continua funcionando, tá?`],
        ["São 7 dias de garantia. O app faz o vídeo todo, com imagens de IA, narração e legenda."],
        ["Pra continuar: ", resume],
      ]);
    default:
      throw new Error(`e-mail de recuperação inexistente: ${args.mail}`);
  }
}
