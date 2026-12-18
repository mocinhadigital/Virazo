import PhoneMockup from "./PhoneMockup";

const STORIES = [
  { src: "/assets/landing/historia-1.webp", alt: "Menina orando antes de dormir", caption: "Toda noite, ela orava..." },
  { src: "/assets/landing/historia-2.webp", alt: "Menina abraçada com a avó", caption: "A avó dizia: tenha fé" },
  { src: "/assets/landing/historia-3.webp", alt: "Menina abrindo a porta", caption: "Até que alguém bateu na porta" },
];

export default function Stories() {
  return (
    <section id="historias" className="py-14 sm:py-20">
      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        <h2 className="text-center text-[clamp(28px,4.5vw,44px)] font-bold leading-[1.1] tracking-[-0.02em] text-white/92">
          Histórias que emocionam
        </h2>

        <div className="mt-10 grid grid-cols-3 items-start gap-2.5 [--phone-caption:10px] sm:gap-8 sm:[--phone-caption:15px]">
          {STORIES.map((s) => (
            <PhoneMockup key={s.src} src={s.src} alt={s.alt} caption={s.caption} className="mx-auto w-full max-w-[250px]" />
          ))}
        </div>

        <p className="mx-auto mt-8 max-w-[48ch] text-center text-[15px] leading-relaxed text-white/55 sm:text-[17px]">
          Exemplos de imagens criadas pelo Virazo. Seu vídeo terá imagens, narração e legenda.
        </p>
      </div>
    </section>
  );
}
