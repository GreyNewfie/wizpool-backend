import 'dotenv/config';
import { supabase } from './db';

async function testConnection() {
  console.log('Testing Supabase connection...');
  try {
    const { data, error } = await supabase.from('pools').select('count', { count: 'exact', head: true });
    
    if (error) {
      console.error('Error connecting to Supabase:', error.message);
      process.exit(1);
    }
    
    console.log('Successfully connected to Supabase!');
    console.log('Table "pools" exists and is accessible.');
    process.exit(0);
  } catch (err) {
    console.error('Unexpected error:', err);
    process.exit(1);
  }
}

testConnection();
