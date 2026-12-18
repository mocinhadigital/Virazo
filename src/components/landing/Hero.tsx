import Link from "next/link";
import HeroPhones from "./HeroPhones";
import { LOWEST_SELLABLE_PRICE_CENTS } from "@/lib/billing/plans";

const AVATARS = [
  "/assets/avatars/avatar-1.webp",
  "/assets/avatars/avatar-2.webp",
  "/assets/avatars/avatar-3.webp",
  "/assets/avatars/avatar-4.webp",
];

export default function Hero() {
  return (
    <section id="topo" className="relative overflow-hidden pt-24 pb-20">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(60%_50%_at_50%_0%,rgba(99,102,241,0.18)_0%,rgba(5,5,10,0)_70%)]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[320px] noise-grid" />

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto flex flex-col items-center text-center">
          <div className="inline-flex items-center gap-3 rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-2 pr-4 text-[13px] font-medium text-white/55">
            <div className="flex -space-x-2">
              {AVATARS.map((src) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={src}
                  src={src}
                  alt=""
                  className="h-6 w-6 rounded-full object-cover ring-2 ring-[#05050a]"
                />
              ))}
            </div>
            <span>Mais de 2.000 criadores</span>
          </div>

          <h1 className="mt-8 max-w-[22ch] text-[clamp(34px,5.4vw,64px)] font-bold leading-[1.08] tracking-[-0.03em] text-white/92">
            Seu vídeo viral pronto em 1&nbsp;minuto. Sem gravar, sem editar, sem aparecer.
          </h1>

          <HeroPhones />

          <p className="mt-10 max-w-[52ch] text-[17px] leading-relaxed text-white/55 md:text-[19px]">
            Você escolhe o tema, a IA cria o roteiro, a narração, as imagens e a legenda. Você só posta.
          </p>

          <Link
            href="/planos"
            className="mt-10 inline-flex h-12 w-full items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 px-6 text-[15px] font-medium text-white/92 shadow-xl shadow-purple-600/25 transition-transform active:scale-95 sm:w-auto sm:hover:scale-[1.03]"
          >
            Criar meu primeiro vídeo agora
          </Link>

          <p className="mt-4 text-[14px] font-medium text-white/60">
            A partir de R$ {LOWEST_SELLABLE_PRICE_CENTS / 100}/mês · 7 dias de garantia
          </p>
        </div>
      </div>
    </section>
  );
}
