import { useEffect, useState } from 'react';
import { subscribeToEbayKeys, type EbayKeys } from './settings';

/** The saved keys, null if there are none, undefined until we know. */
export function useEbayKeys(): EbayKeys | null | undefined {
  const [keys, setKeys] = useState<EbayKeys | null | undefined>(undefined);
  useEffect(() => subscribeToEbayKeys(setKeys), []);
  return keys;
}
