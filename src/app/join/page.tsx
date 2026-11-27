import { Suspense } from 'react';
import JoinClient from './JoinClient';

export default function Join() {
  const bfCouponSet = Boolean((process.env.STRIPE_BF_COUPON_ID ?? '').trim());
  return (
    <Suspense>
      <JoinClient bfCouponSet={bfCouponSet} />
    </Suspense>
  );
}
