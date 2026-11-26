import Image from 'next/image';
import { guardImageSrcOrPlaceholder } from '@/lib/helpers/image-src-guard';

import LocalizedClientLink from '@/components/molecules/LocalizedLink/LocalizedLink';
import { safeDecodeURIComponent } from '@/lib/helpers/decode-uri';
import type { Brand } from '@/types/brands';

interface BrandCardProps {
  brand: Brand;
}

export function BrandCard({ brand }: BrandCardProps) {
  return (
    <LocalizedClientLink href={brand.href}>
      <div className="relative flex h-[320px] w-[320px] items-center justify-center rounded-sm border border-secondary bg-action transition-all duration-200 hover:rounded-full 2xl:h-[400px] 2xl:w-[400px]">
        <Image
          src={guardImageSrcOrPlaceholder(safeDecodeURIComponent(brand.logo))}
          alt={brand.name}
          fill
          className="object-contain brightness-0 invert"
        />
      </div>
    </LocalizedClientLink>
  );
}
