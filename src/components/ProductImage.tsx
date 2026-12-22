import { useEffect, useState } from 'react';
import { Coffee, Flame, UtensilsCrossed } from 'lucide-react';

interface ProductImageProps {
  src?: string;
  alt: string;
  categoryId?: string;
  className?: string;
}

export function ProductImage({ src, alt, categoryId, className = '' }: ProductImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    const Icon =
      categoryId === 'bebidas'
        ? Coffee
        : categoryId === 'espetinhos'
        ? Flame
        : UtensilsCrossed;

    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#241612] via-[#1a110f] to-[#120b09] text-[#eab308]/80 px-4 text-center ${className}`}
      >
        <Icon className="w-8 h-8 mb-2 stroke-[1.6]" />
        <span className="font-display text-lg font-bold tracking-wide text-[#faf7f2]/90 line-clamp-2">
          {alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}
