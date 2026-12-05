// E-mail com cara de escrito à mão: parágrafos simples, sem imagem nem botão colorido (para cair na
// aba Principal do Gmail), mas com texto clicável no lugar dos links compridos. Sai sempre com uma
// versão só-texto junto (quem lê em cliente sem HTML vê o endereço inteiro).

export type Link = {
  href: string;
  // Texto clicável na versão HTML.
  label: string;
  // Como aparece na versão só-texto (padrão: o endereço inteiro).
  plain?: string;
};
export type Segment = string | Link;
export type Paragraph = Segment[];

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const isLink = (s: Segment): s is Link => typeof s !== "string";

export function renderText(paragraphs: Paragraph[]): string {
  return paragraphs
    .map((p) => p.map((s) => (isLink(s) ? (s.plain ?? s.href) : s)).join(""))
    .join("\n\n");
}

export function renderHtml(paragraphs: Paragraph[]): string {
  const body = paragraphs
    .map((p) => {
      const inner = p
        .map((s) =>
          isLink(s)
            ? `<a href="${escapeHtml(s.href)}" style="color:#6d28d9">${escapeHtml(s.label)}</a>`
            : escapeHtml(s).replace(/\n/g, "<br>"),
        )
        .join("");
      return `<p style="margin:0 0 14px">${inner}</p>`;
    })
    .join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222">${body}</div>`;
}
