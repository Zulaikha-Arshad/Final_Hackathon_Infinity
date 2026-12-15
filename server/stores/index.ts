import { SqliteClinicStore } from './sqliteStore';
import type { ClinicStore } from './storeInterface';
import { SupabaseClinicStore } from './supabaseStore';

let cachedStore: ClinicStore | null = null;

export function getClinicStore(): ClinicStore {
  if (cachedStore) return cachedStore;

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;
  const supabasePublishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

  if (supabaseUrl && supabaseSecretKey) {
    cachedStore = new SupabaseClinicStore(supabaseUrl, supabaseSecretKey, supabasePublishableKey);
  } else {
    cachedStore = new SqliteClinicStore();
  }

  return cachedStore;
}
