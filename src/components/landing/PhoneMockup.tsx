import type { ReactNode } from "react";

// Moldura de celular usada na página de vendas. Só visual: a imagem de dentro
// e a legenda vêm de quem usa.
type PhoneMockupProps = {
  src: string;
  alt: string;
  caption: ReactNode;
  badge?: ReactNode;
  className?: string;
};

export default function PhoneMockup({ src, alt, caption, badge, className = "" }: PhoneMockupProps) {
  return (
    <div
      className={`relative aspect-[9/17.5] shrink-0 rounded-[11%/6%] border-[3px] border-[#0d0d14] bg-[#0d0d14] p-[2.5%] shadow-2xl shadow-black/60 ring-1 ring-white/10 ${className}`}
    >
      <div className="relative h-full w-full overflow-hidden rounded-[9.5%/5%] bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} className="h-full w-full object-cover" loading="lazy" />
        <div className="absolute left-1/2 top-[2.5%] h-[3.2%] w-[34%] -translate-x-1/2 rounded-full bg-black" />
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-[6%] bg-gradient-to-t from-black/70 via-black/25 to-transparent px-[6%] pb-[8%] pt-[30%]">
          <p
            className="text-center font-extrabold leading-[1.15] text-white"
            style={{
              fontSize: "var(--phone-caption, 12px)",
              textShadow: "0 1px 0 #000, 0 0 3px #000, 0 2px 6px rgba(0,0,0,0.8)",
            }}
          >
            {caption}
          </p>
          {badge}
        </div>
      </div>
    </div>
  );
}

export function Hl({ children }: { children: ReactNode }) {
  return <span className="text-yellow-300">{children}</span>;
}
