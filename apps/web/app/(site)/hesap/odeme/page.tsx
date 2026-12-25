import { fetchClientConfig } from '../../../api-client';
import { Payout } from './payout';

export default async function PayoutPage() {
  return <Payout open={(await fetchClientConfig()).payoutInfo} />;
}
