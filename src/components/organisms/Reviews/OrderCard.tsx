import { format } from 'date-fns';
import Image from 'next/image';
import { guardImageSrcOrPlaceholder } from '@/lib/helpers/image-src-guard';

import { Button, Card, StarRating } from '@/components/atoms';
import type { Order } from '@/lib/data/reviews.shared';

export const OrderCard = ({
  order,
  showForm,
  testIdPrefix
}: {
  order: Order;
  showForm?: (review: Order) => void;
  testIdPrefix?: string;
}) => {
  const firstReview = order.reviews[0];

  return (
    <Card
      className="flex w-full justify-between gap-6 px-4"
      data-testid={testIdPrefix}
    >
      <div className="flex gap-4 max-lg:items-center">
        <div>
          {order?.items?.[0]?.thumbnail ? (
            <Image
              alt="Seller photo"
              src={guardImageSrcOrPlaceholder(order.items[0].thumbnail)}
              className="border-base-primary rounded-xs border"
              width={64}
              height={64}
              data-testid={testIdPrefix ? `${testIdPrefix}-thumbnail` : undefined}
            />
          ) : (
            <Image
              alt="Seller photo"
              src={'/images/placeholder.svg'}
              className="scale-75 opacity-25"
              width={64}
              height={64}
              data-testid={testIdPrefix ? `${testIdPrefix}-placeholder` : undefined}
            />
          )}
        </div>
        <div>
          <p
            className="label-md font-normal text-primary"
            data-testid={testIdPrefix ? `${testIdPrefix}-seller-name` : undefined}
          >
            {order.seller.name}
          </p>
          <p
            className="label-md text-secondary"
            data-testid={testIdPrefix ? `${testIdPrefix}-subtitle` : undefined}
          >
            {order?.items?.[0]?.subtitle}
          </p>
          <p
            className="label-md text-secondary"
            data-testid={testIdPrefix ? `${testIdPrefix}-date` : undefined}
          >
            Date: {format(order.created_at, 'MMM dd, yyyy')}
          </p>
        </div>
      </div>
      <div className="flex w-1/2 flex-col justify-between gap-4 lg:flex-row lg:items-center">
        {showForm ? (
          <div className="flex w-full justify-end">
            <Button
              onClick={() => showForm(order)}
              className="w-fit uppercase"
              data-testid={testIdPrefix ? `${testIdPrefix}-write-review-button` : undefined}
            >
              Write review
            </Button>
          </div>
        ) : (
          <div className="-mt-2 h-full max-w-full">
            <p
              className="text-sm text-secondary"
              data-testid={testIdPrefix ? `${testIdPrefix}-review-date` : undefined}
            >
              {firstReview?.created_at ? format(firstReview.created_at, 'MMM dd, yyyy') : '-'}
            </p>
            <StarRating
              rate={Number(firstReview?.rating ?? 0)}
              starSize={12}
            />
            <p
              className="label-md mt-2 whitespace-pre-line break-words"
              data-testid={testIdPrefix ? `${testIdPrefix}-review-note` : undefined}
            >
              {firstReview?.customer_note ?? ''}
            </p>
          </div>
        )}
      </div>
    </Card>
  );
};
