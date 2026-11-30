import Image from "next/image";

/** Logo and group name, centred, with the copper rule. */
export function BrandHeader({ logo, alt, name }: { logo: string; alt: string; name: string }) {
  return (
    <header className="flex flex-col items-center gap-3 pb-6 text-center">
      <Image
        src={logo}
        alt={alt}
        width={96}
        height={96}
        priority
        className="size-24 object-contain"
      />
      <p className="font-serif text-title">{name}</p>
      <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
    </header>
  );
}
