import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * Capa do evento. As capas vêm do armazenamento de objetos (CDN próprio) ou do
 * gerador local de placeholders SVG em desenvolvimento. Com `sizes` (o pai deve
 * ser `relative` com proporção fixa), usa next/image com srcset responsivo; capa
 * de outro domínio vai sem otimização (sem abrir o otimizador para qualquer host).
 *
 * `fit="poster"`: para cartazes (quadrados ou verticais, com texto na arte, como os
 * eventos externos). A arte aparece inteira, sem corte, e o espaço que sobra é
 * preenchido pela própria imagem desfocada. Mesma URL nas duas camadas (um download só).
 * O pai precisa ser `relative` com tamanho definido.
 */
export function EventCover({
  src,
  alt,
  className,
  priority,
  sizes,
  fit = "cover",
}: {
  src: string | null;
  alt: string;
  className?: string;
  priority?: boolean;
  sizes?: string;
  fit?: "cover" | "poster";
}) {
  const url = src ?? "/placeholder/evento.svg";
  if (fit === "poster")
    return (
      <>
        <CoverLayer url={url} alt="" hidden sizes={sizes} priority={priority} className="scale-110 object-cover opacity-70 blur-2xl" />
        <CoverLayer url={url} alt={alt} sizes={sizes} priority={priority} className={cn("object-contain", className)} />
      </>
    );
  if (sizes)
    return (
      <Image
        src={url}
        alt={alt}
        fill
        sizes={sizes}
        loading={priority ? "eager" : "lazy"}
        unoptimized={/^https?:\/\//i.test(url)}
        className={cn("object-cover", className)}
      />
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      className={cn("h-full w-full object-cover", className)}
    />
  );
}

/** Uma camada da capa em modo cartaz, sempre ocupando o pai inteiro. */
function CoverLayer({ url, alt, hidden, sizes, priority, className }: { url: string; alt: string; hidden?: boolean; sizes?: string; priority?: boolean; className: string }) {
  if (sizes)
    return (
      <Image
        src={url}
        alt={alt}
        aria-hidden={hidden || undefined}
        fill
        sizes={sizes}
        loading={priority ? "eager" : "lazy"}
        unoptimized={/^https?:\/\//i.test(url)}
        className={className}
      />
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={alt}
      aria-hidden={hidden || undefined}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
      className={cn("absolute inset-0 h-full w-full", className)}
    />
  );
}
