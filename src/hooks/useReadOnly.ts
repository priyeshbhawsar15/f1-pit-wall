'use client';

import { useEffect, useState } from 'react';

let access: Promise<boolean> | null = null;

function loadAccess(): Promise<boolean> {
  access ??= fetch('/api/access', { cache: 'no-store' })
    .then(async (response) => !response.ok || (await response.json())?.readOnly !== false)
    .catch(() => { access = null; return true; });
  return access;
}

/** Hides edit controls until the server says editing is allowed. The server enforces the rule. */
export function useReadOnly(): boolean {
  const [readOnly, setReadOnly] = useState(true);

  useEffect(() => {
    let active = true;
    void loadAccess().then((value) => { if (active) setReadOnly(value); });
    return () => { active = false; };
  }, []);

  return readOnly;
}
