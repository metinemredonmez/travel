import { fetchClientConfig } from '../../../api-client';
import { Security } from './security';

export default async function SecurityPage() {
  return <Security passwordOpen={(await fetchClientConfig()).signIn.password} />;
}
