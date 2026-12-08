// Public values only. The anon key is safe in the browser because RLS protects data.
// Never put the service-role key or GEMINI_API_KEY here.
export const CONFIG = {
  SUPABASE_URL: "https://gtjxqtgvypsbyzyogihe.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_CXfJj2O2o673iAHNYPZdgg_d1F0uVsH",
};
export const isConfigured = () => !CONFIG.SUPABASE_URL.includes("YOUR-PROJECT-REF") && !CONFIG.SUPABASE_ANON_KEY.startsWith("YOUR-");
