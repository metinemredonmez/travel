import { fetchClientConfig } from '../../../api-client';
import { Preferences } from './preferences';

export default async function PreferencesPage() {
  const { privacyNoticeVersion } = await fetchClientConfig();
  return <Preferences noticeVersion={privacyNoticeVersion} />;
}
