'use client';

import { useEffect } from 'react';
import { preloadMockImages } from '@/lib/mockup/networkV2/imageCache';

export function PreloadMockImages() {
  useEffect(() => {
    preloadMockImages();
  }, []);
  return null;
}
