import Image from 'next/image';
import { guardImageSrc, guardImageSrcOrPlaceholder } from '@/lib/helpers/image-src-guard';

import { ProfileIcon } from '@/icons';
import { cn } from '@/lib/utils';

interface AvatarProps {
  src?: string;
  alt?: string;
  initials?: string;
  size?: 'small' | 'large';
  className?: string;
  'data-testid'?: string;
}

export function Avatar({
  src,
  alt,
  initials,
  size = 'small',
  className,
  'data-testid': dataTestId
}: AvatarProps) {
  const baseClasses =
    'inline-flex items-center justify-center rounded-sm text-primary font-medium border';
  const sizeClasses = {
    small: 'w-8 h-8 text-sm',
    large: 'w-12 h-12 text-lg !font-semibold'
  };

  // DW-15-199: an unrenderable src degrades to the icon placeholder below.
  const safeSrc = guardImageSrc(src);
  if (safeSrc) {
    return (
      <Image
        width={150}
        height={150}
        src={guardImageSrcOrPlaceholder(safeSrc)}
        alt={alt || 'Avatar'}
        className={cn(baseClasses, sizeClasses[size], 'object-cover', className)}
        data-testid={dataTestId ?? 'avatar'}
      />
    );
  }

  return (
    <div
      className={cn(baseClasses, sizeClasses[size], className)}
      data-testid={dataTestId ?? 'avatar'}
    >
      {initials || <ProfileIcon />}
    </div>
  );
}
