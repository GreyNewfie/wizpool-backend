import "dotenv/config";
import { createClient } from "@supabase/supabase-js";

// Vercel integration provides these automatically
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    "Supabase credentials not found. Check your Vercel integration.",
  );
}

export const supabase = createClient(supabaseUrl, supabaseKey);
