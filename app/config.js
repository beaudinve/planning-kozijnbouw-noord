/*
  Instellingen van de planning-app.
  Vul hieronder de gegevens van je Supabase-project in
  (Supabase → knop Connect, of Project Settings → API Keys). Zie LEESMIJ, stap 2.

  De "publishable" sleutel mag in dit bestand staan: die is bedoeld
  voor de browser. De rechten worden in de database bewaakt.
  Zet hier NOOIT de "secret" of "service_role" sleutel neer.
*/
window.KBN_CONFIG = {
  supabaseUrl: 'https://dndvljzjhrrzupgwljxq.supabase.co',
  // De Publishable key (begint met sb_publishable_) of de oude anon key (begint met eyJ)
  supabaseAnonKey: 'sb_publishable_vzd5n4SQgwx7yknJ8wDBEA_uFHszDY1',

  // Domein van jullie Google-bedrijfsaccounts (alleen als hint bij inloggen;
  // de echte controle staat in Beheer en in de database).
  googleDomein: 'kozijnbouwnoord.nl'
};
