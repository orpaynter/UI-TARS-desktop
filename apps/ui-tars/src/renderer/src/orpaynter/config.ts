/// <reference types="vite/client" />
/**
 * Public settings for the OrPaynter services behind this app.
 * All of these are meant to ship inside the app. Secret keys never belong here:
 * they stay in Supabase, and only the "desktop-api" function can read them.
 */
const env = import.meta.env as Record<string, string | undefined>;

export const config = {
  supabaseUrl:
    env.VITE_SUPABASE_URL || 'https://yndbdlxoxogodvewndhj.supabase.co',
  supabaseKey:
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    'sb_publishable_8iaCYaW5_ucDpKtqo2bb_w_wR9S240Y',
  ga4Id: env.VITE_GA4_MEASUREMENT_ID ?? 'G-7S29FGN7T5',
  clarityId: env.VITE_CLARITY_PROJECT_ID ?? '',
};
