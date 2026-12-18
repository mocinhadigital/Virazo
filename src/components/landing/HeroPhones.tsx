import PhoneMockup, { Hl } from "./PhoneMockup";
import { FlagBR, FlagES, FlagUS } from "./Flags";

const SEALS = ["Roteiro", "Narração", "Imagens", "Legendas"];

function LangBadge({ flag, label }: { flag: React.ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/60 px-2 py-0.5 text-[9px] font-bold text-white sm:text-[11px]">
      {flag}
      {label}
    </span>
  );
}

// Os 3 celulares do anúncio vencedor: português, inglês (em destaque) e espanhol.
export default function HeroPhones() {
  return (
    <div className="mt-10 w-full">
      <div className="flex items-center justify-center [--phone-caption:10px] sm:[--phone-caption:14px]">
        <PhoneMockup
          src="/assets/landing/misterio.webp"
          alt="Homem com uma lanterna numa biblioteca escura"
          caption={
            <>
              Ele ouviu <Hl>passos</Hl> na biblioteca...
            </>
          }
          badge={<LangBadge flag={<FlagBR />} label="Português" />}
          className="z-0 -mr-2 w-[32%] max-w-[200px] -rotate-[6deg] translate-y-3 sm:-mr-6"
        />
        <PhoneMockup
          src="/assets/landing/garotinha.webp"
          alt="Garotinha na cama olhando o celular"
          caption={
            <>
              She couldn&apos;t <Hl>stop</Hl> watching it...
            </>
          }
          badge={<LangBadge flag={<FlagUS />} label="English" />}
          className="z-10 w-[37%] max-w-[250px] [--phone-caption:11px] sm:[--phone-caption:16px]"
        />
        <PhoneMockup
          src="/assets/landing/igreja.webp"
          alt="Igreja em xilogravura"
          caption={
            <>
              Nadie volvió a esa <Hl>iglesia</Hl>...
            </>
          }
          badge={<LangBadge flag={<FlagES />} label="Español" />}
          className="z-0 -ml-2 w-[32%] max-w-[200px] rotate-[6deg] translate-y-3 sm:-ml-6"
        />
      </div>

      <ul className="mt-8 flex flex-wrap items-center justify-center gap-1 sm:gap-3">
        {SEALS.map((seal) => (
          <li
            key={seal}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.05] px-2 py-1.5 text-[12px] font-semibold text-white/85 sm:px-3.5 sm:text-[15px]"
          >
            <span className="text-emerald-400">✓</span>
            {seal}
          </li>
        ))}
      </ul>
    </div>
  );
}
