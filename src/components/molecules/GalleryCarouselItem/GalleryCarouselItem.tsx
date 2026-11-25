import Image from 'next/image';
import { guardImageSrcOrPlaceholder } from '@/lib/helpers/image-src-guard';

import { safeDecodeURIComponent } from '@/lib/helpers/decode-uri';
import type { SingleProductImage } from '@/types/product';

export const GalleryCarouselItem = ({ image }: { image: SingleProductImage }) => {
  return (
    <Image
      key={image.id}
      src={guardImageSrcOrPlaceholder(safeDecodeURIComponent(image.url))}
      alt={image.alt}
      width={700}
      height={700}
    />
  );
};
