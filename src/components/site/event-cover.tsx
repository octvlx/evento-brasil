import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * Capa do evento. As capas vêm do armazenamento de objetos (CDN próprio) ou do
 * gerador local de placeholders SVG em desenvolvimento. Com `sizes` (o pai deve
 * ser `relative` com proporção fixa), usa next/image com srcset responsivo: as capas
 * do armazenamento (COVER_IMAGE_BASE, de next.config.ts) passam pelo otimizador; as de
 * outro domínio vão sem otimização (sem abrir o otimizador para qualquer host).
 *
 * `fit="poster"`: para cartazes (quadrados ou verticais, com texto na arte, como os
 * eventos externos). A arte aparece inteira, sem corte, e o espaço que sobra é
 * preenchido pela própria imagem desfocada. Mesma URL nas duas camadas (um download só).
 * O pai precisa ser `relative` com tamanho definido.
 */
const COVER_BASE = process.env.COVER_IMAGE_BASE ?? "";

/** Absoluta e fora do armazenamento configurado: sem otimizador. SVG local também vai direto. */
function skipOptimizer(url: string) {
  if (url.endsWith(".svg")) return true;
  if (!/^https?:\/\//i.test(url)) return false;
  return !(COVER_BASE && url.startsWith(`${COVER_BASE}/`));
}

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
        <CoverLayer url={url} alt="" hidden sizes={sizes} priority={priority} className="scale-150 object-cover brightness-75 blur-2xl" />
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
        fetchPriority={priority ? "high" : "auto"}
        unoptimized={skipOptimizer(url)}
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
        // Só a camada nítida disputa prioridade; a desfocada é a mesma URL.
        fetchPriority={priority && !hidden ? "high" : "auto"}
        unoptimized={skipOptimizer(url)}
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
