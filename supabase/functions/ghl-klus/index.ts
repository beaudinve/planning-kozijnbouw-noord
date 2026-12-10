// Edge function "ghl-klus": ontvangt de webhook uit GoHighLevel en maakt
// (of werkt bij) een klant en een klus in de planning.
//
// Adres voor de webhook in GoHighLevel:
//   https://dndvljzjhrrzupgwljxq.supabase.co/functions/v1/ghl-klus?sleutel=JOUW_GEHEIM
// JOUW_GEHEIM is de waarde van het secret GHL_SLEUTEL in Supabase.
// Zet bij deze functie "Verify JWT" (Enforce JWT verification) UIT:
// GoHighLevel stuurt geen Supabase-login mee, het geheim in het adres beveiligt hem.
import { createClient } from 'npm:@supabase/supabase-js@2';

const sleutelKey = (): string | undefined => {
  const oud = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (oud) return oud;
  try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default; } catch { return undefined; }
};
const db = createClient(Deno.env.get('SUPABASE_URL')!, sleutelKey()!, { auth: { persistSession: false } });

const antwoord = (status: number, tekst: string) =>
  new Response(JSON.stringify({ tekst }), { status, headers: { 'Content-Type': 'application/json' } });

// Eerste gevulde waarde; zoekt eerst in Custom Data, dan in de standaardvelden
function pak(bronnen: Record<string, unknown>[], ...namen: string[]): string | null {
  for (const naam of namen) for (const b of bronnen) {
    const w = naam.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), b);
    if (w !== undefined && w !== null && String(w).trim() !== '' && !/^\{\{.*\}\}$/.test(String(w).trim())) return String(w).trim();
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return antwoord(405, 'Alleen POST');
  const geheim = Deno.env.get('GHL_SLEUTEL') ?? Deno.env.get('GHL_sleutel');
  if (!geheim || new URL(req.url).searchParams.get('sleutel') !== geheim) return antwoord(401, 'Geen toegang');

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return antwoord(400, 'Geen geldige JSON'); }
  const c = (b.customData ?? b.custom_data ?? {}) as Record<string, unknown>;
  const bron = [c, b];

  const d = {
    ghl_id: pak(bron, 'ghl_id', 'opportunity_id', 'opportunity.id') ?? (pak([b], 'opportunity_name') ? pak([b], 'id') : null) ?? pak(bron, 'contact_id', 'contact.id'),
    contact_id: pak(bron, 'contact_id', 'contact.id'),
    naam: pak(bron, 'naam', 'full_name', 'contact.name') ?? ([pak(bron, 'first_name'), pak(bron, 'last_name')].filter(Boolean).join(' ') || null),
    klus: pak(bron, 'klus', 'opportunity_name'),
    email: pak(bron, 'email', 'contact.email'),
    telefoon: pak(bron, 'telefoon', 'phone', 'contact.phone'),
    adres: pak(bron, 'adres', 'address1', 'contact.address1'),
    postcode: pak(bron, 'postcode', 'postal_code', 'contact.postal_code'),
    plaats: pak(bron, 'plaats', 'city', 'contact.city'),
    omschrijving: pak(bron, 'omschrijving'),
  };
  if (!d.ghl_id) {
    console.log('Geen id gevonden in bericht:', JSON.stringify(b).slice(0, 2000));
    return antwoord(400, 'Geen opportunity- of contact-id in het bericht');
  }

  const { data, error } = await db.rpc('ghl_klus', { d });
  if (error) {
    console.error('ghl_klus mislukt:', error.message, JSON.stringify(d));
    return antwoord(500, 'Opslaan mislukt: ' + error.message);
  }
  console.log('Klus', data, 'bijgewerkt voor', d.ghl_id, d.naam);
  return antwoord(200, 'Klus opgeslagen');
});
