import type { ReactNode } from 'react';
import { fetchTagDictionary } from '../../../../api-client';
import { InfoEditor } from './info-editor';

export default async function BusinessInfoPage(): Promise<ReactNode> {
  return <InfoEditor tags={(await fetchTagDictionary()).items} />;
}
