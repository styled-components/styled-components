import { useLocalSearchParams } from 'expo-router';
import React from 'react';
import { CatalogView } from '@/CatalogView';

export default function Catalog() {
  const params = useLocalSearchParams<{ focus?: string }>();
  return <CatalogView focusSlug={params.focus} />;
}
