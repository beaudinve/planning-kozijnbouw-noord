// Tests voor de rechten, de inlogregels en de koppelingen in schema.sql.
// Draait schema.sql in een nagebootste Supabase-database (PGlite) op je
// eigen computer; het echte project wordt niet aangeraakt.
//
//   npm install @electric-sql/pglite@0.2.17
//   node supabase/test.mjs
//
// Draai dit na elke wijziging aan schema.sql. Alles groen = de rechten kloppen.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
const db = new PGlite();

// --- nagebootste delen van Supabase -----------------------------------
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text,
    raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(auth.jwt()->>'sub', '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on all functions in schema auth to anon, authenticated, service_role;
  create publication supabase_realtime;
  create schema net;
  create table net.verzonden (nr serial, url text, body jsonb);
  create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int) returns bigint
    language sql as $$ insert into net.verzonden (url, body) values (url, body) returning nr::bigint $$;
`);
await db.exec(schema);
await db.exec(schema); // het script moet opnieuw te draaien zijn
await db.exec(`grant usage on schema public to service_role;
  grant all on all tables in schema public to service_role;`);

// --- hulpjes -----------------------------------------------------------
let ok = 0, fout = 0;
async function test(naam, fn) {
  try { await fn(); ok++; console.log('  ✓ ' + naam); }
  catch (e) { fout++; console.log('  ✗ ' + naam + '\n      ' + e.message); }
  finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`); }
}
function gelijk(a, b, tekst = '') {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${tekst} verwacht ${JSON.stringify(b)}, kreeg ${JSON.stringify(a)}`);
}
async function weigert(p, tekst) {
  try { await p; } catch { return; }
  throw new Error('had geweigerd moeten worden: ' + tekst);
}
const rijen = async (sql, p) => (await db.query(sql, p)).rows;
const een = async (sql, p) => (await rijen(sql, p))[0];

async function account(email, provider = 'email', naam = null) {
  const r = await een(`insert into auth.users (email, raw_app_meta_data, raw_user_meta_data)
    values ($1, jsonb_build_object('provider', $2::text), jsonb_build_object('full_name', $3::text)) returning id`, [email, provider, naam]);
  return { id: r.id, email };
}
async function als(u, rol = 'authenticated') {
  await db.exec(`set role ${rol}`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`,
    [u ? JSON.stringify({ sub: u.id, email: u.email, role: rol }) : '']);
}
async function login(u) { await als(u); await db.query('select public.markeer_actief()'); await db.exec('reset role'); }

// --- gegevens ----------------------------------------------------------
const eigenaar = await account('info@kozijnbouwnoord.nl', 'google', 'Kozijnbouw Noord');
await login(eigenaar);
const [jan, piet, kees] = (await rijen(`insert into monteurs (naam, initialen, email) values
  ('Jan Jansen','JJ','jan@gmail.com'), ('Piet Pieters','PP',null), ('Kees Klaas','KK',null) returning id`)).map(r => r.id);
await db.query(`insert into profielen (naam, email, rol, monteur_id) values
  ('Jan Jansen','jan@gmail.com','monteur',$1), ('Plan Ner','planner@kozijnbouwnoord.nl','planner',null)`, [jan]);
const janU = await account('jan@gmail.com');
await login(janU);
const plannerU = await account('planner@kozijnbouwnoord.nl', 'google');
await login(plannerU);
const klant = (await een(`insert into klanten (naam, telefoon, email, adres) values ('Ida Woltman','0612345678','ida@woltman.nl','Dorpsstraat 1, 9711 AB Groningen') returning id`)).id;
const k1 = (await een(`insert into klussen (naam, adres, plaats, klant_id) values ('Montage - Ida Woltman','Dorpsstraat 1','Groningen',$1) returning id`, [klant])).id;
const k2 = (await een(`insert into klussen (naam) values ('Montage - Ander') returning id`)).id;
await db.query(`insert into inplanningen (klus_id, start_datum, eind_datum, monteur_ids) values
  ($1,'2026-12-14','2026-12-18',array[$3,$4]::uuid[]), ($2,'2026-12-14','2026-12-14',array[$5]::uuid[])`, [k1, k2, jan, piet, kees]);

console.log('Inloggen');
await test('eigenaar is na eerste keer inloggen actief', async () => {
  gelijk(await een(`select rol, status from profielen where email='info@kozijnbouwnoord.nl'`), { rol: 'eigenaar', status: 'actief' });
});
await test('uitgenodigde monteur met gewoon e-mailadres komt binnen', async () => {
  gelijk(await een(`select status, user_id = $1 as gekoppeld from profielen where email='jan@gmail.com'`, [janU.id]), { status: 'actief', gekoppeld: true });
});
await test('bedrijfsaccount via Google krijgt de standaardrol', async () => {
  const u = await account('nieuw@kozijnbouwnoord.nl', 'google', 'Nieuwe Collega');
  gelijk(await een(`select naam, rol, status from profielen where user_id=$1`, [u.id]), { naam: 'Nieuwe Collega', rol: 'monteur', status: 'actief' });
});
await test('bedrijfsadres via inloglink zonder uitnodiging wordt geweigerd (punt 4)', async () => {
  await weigert(account('test123@kozijnbouwnoord.nl', 'email'), 'inloglink op bedrijfsdomein');
});
await test('onbekend adres wordt geweigerd', async () => {
  await weigert(account('vreemde@gmail.com', 'google'), 'vreemde');
});
await test('geblokkeerd account kan geen account aanmaken', async () => {
  await db.query(`insert into profielen (naam, email, rol, status) values ('Weg','weg@gmail.com','monteur','uitgeschakeld')`);
  await weigert(account('weg@gmail.com'), 'geblokkeerd');
});
await test('verwijderd en opnieuw uitgenodigd: koppelt bij volgende login (punt 1)', async () => {
  const u = await account('terug@gmail.com').catch(() => null);
  if (u) throw new Error('mocht nog niet binnen zonder uitnodiging');
  await db.query(`insert into profielen (naam, email, rol) values ('Terug','terug@gmail.com','monteur')`);
  const t = await account('terug@gmail.com');
  await db.query(`delete from profielen where email='terug@gmail.com'`);
  await db.query(`insert into profielen (naam, email, rol) values ('Terug','terug@gmail.com','monteur')`);
  await login(t);
  gelijk(await een(`select status, user_id = $1 as gekoppeld from profielen where email='terug@gmail.com'`, [t.id]), { status: 'actief', gekoppeld: true });
});
await test('laatste eigenaar kan niet worden gedegradeerd', async () => {
  await weigert(db.query(`update profielen set rol='planner' where email='info@kozijnbouwnoord.nl'`), 'laatste eigenaar');
});

console.log('Rechten monteur');
await test('ziet alleen zijn eigen inplanningen', async () => {
  await als(janU); gelijk((await rijen(`select klus_id from inplanningen`)).map(r => r.klus_id), [k1]);
});
await test('ziet alleen klussen waarop hij staat', async () => {
  await als(janU); gelijk((await rijen(`select id from klussen`)).map(r => r.id), [k1]);
});
await test('ziet geen klanten', async () => {
  await als(janU); gelijk((await rijen(`select * from klanten`)).length, 0);
});
await test('collega\'s: alleen wie op dezelfde klus staat, zonder contactgegevens', async () => {
  await als(janU); gelijk((await rijen(`select naam from collegas() order by naam`)).map(r => r.naam), ['Jan Jansen', 'Piet Pieters']);
});
await test('kan geen klus of inplanning aanmaken of wijzigen', async () => {
  await als(janU);
  await weigert(db.query(`insert into klussen (naam) values ('x')`), 'klus');
  const r = await db.query(`update inplanningen set notitie='x'`); gelijk(r.affectedRows, 0, 'gewijzigd:');
});
await test('vraagt vrij aan voor zichzelf, niet voor een ander en niet alvast goedgekeurd', async () => {
  await als(janU);
  await db.query(`insert into vrije_dagen (monteur_id, van, tot) values ($1,'2027-01-04','2027-01-04')`, [jan]);
  await weigert(db.query(`insert into vrije_dagen (monteur_id, van, tot) values ($1,'2027-01-04','2027-01-04')`, [piet]), 'voor ander');
  await weigert(db.query(`insert into vrije_dagen (monteur_id, van, tot, status) values ($1,'2027-01-05','2027-01-05','goedgekeurd')`, [jan]), 'goedgekeurd');
});
await test('ziet alleen zijn eigen profiel', async () => {
  await als(janU); gelijk((await rijen(`select email from profielen`)).map(r => r.email), ['jan@gmail.com']);
});
await test('kan instellingen niet wijzigen', async () => {
  await als(janU); gelijk((await db.query(`update instellingen set data='{}'`)).affectedRows, 0);
});

console.log('Rechten planner en eigenaar');
await test('planner ziet alles en kan plannen', async () => {
  await als(plannerU);
  gelijk((await rijen(`select * from inplanningen`)).length, 2);
  gelijk((await rijen(`select * from klanten`)).length >= 1, true);
  await db.query(`insert into inplanningen (klus_id, start_datum, eind_datum) values ($1,'2026-12-21','2026-12-21')`, [k2]);
});
await test('planner kan gebruikers en instellingen niet beheren', async () => {
  await als(plannerU);
  gelijk((await rijen(`select email from profielen`)).map(r => r.email), ['planner@kozijnbouwnoord.nl']);
  gelijk((await db.query(`update instellingen set data='{}'`)).affectedRows, 0);
});
await test('eigenaar beheert gebruikers en instellingen', async () => {
  await als(eigenaar);
  gelijk((await rijen(`select * from profielen`)).length > 3, true);
  gelijk((await db.query(`update instellingen set data = data || '{"vrijMin":2}'`)).affectedRows, 1);
});
await test('niet-ingelogde bezoeker ziet niets', async () => {
  await als(null, 'anon');
  await weigert(db.query(`select * from klussen`), 'anon');
});

console.log('Koppeling GoHighLevel');
const lead = { ghl_id: 'opp-1', contact_id: 'con-1', naam: 'Ida Bakker', telefoon: '0611111111', email: 'IDA@example.nl', adres: 'Kerkstraat 5', postcode: '9711ab', plaats: 'Groningen' };
await test('lead wordt klant plus klus "Nog in te plannen"', async () => {
  await als(null, 'service_role');
  const id = (await een(`select public.ghl_klus($1) as id`, [lead])).id;
  await db.exec('reset role');
  gelijk(await een(`select k.naam, k.adres, k.plaats, k.status, c.naam as klant, c.adres as kadres, c.email,
      (select count(*)::int from inplanningen where klus_id = k.id) as inp
      from klussen k join klanten c on c.id = k.klant_id where k.id = $1`, [id]),
    { naam: 'Montage - Ida Bakker', adres: 'Kerkstraat 5', plaats: 'Groningen', status: 'gepland', klant: 'Ida Bakker', kadres: 'Kerkstraat 5, 9711AB Groningen', email: 'ida@example.nl', inp: 0 });
});
await test('zelfde lead nog eens: geen dubbele klus, naam uit de app blijft staan', async () => {
  await db.query(`update klussen set naam='Montage - Fam. Bakker' where ghl_id='opp-1'`);
  await als(null, 'service_role');
  await db.query(`select public.ghl_klus($1)`, [{ ...lead, adres: 'Kerkstraat 7' }]);
  await db.exec('reset role');
  gelijk(await een(`select count(*)::int as n, max(naam) as naam, max(adres) as adres from klussen where ghl_id='opp-1'`), { n: 1, naam: 'Montage - Fam. Bakker', adres: 'Kerkstraat 7' });
  gelijk((await een(`select count(*)::int as n from klanten where ghl_id='con-1'`)).n, 1);
});
await test('lead zonder id wordt geweigerd', async () => {
  await als(null, 'service_role');
  await weigert(db.query(`select public.ghl_klus($1)`, [{ naam: 'x' }]), 'zonder id');
});
await test('ingelogde gebruiker kan geen klus via de koppeling aanmaken', async () => {
  await als(plannerU);
  await weigert(db.query(`select public.ghl_klus($1)`, [{ ghl_id: 'opp-x' }]), 'planner');
});

console.log('Koppeling Google Agenda');
const berichten = async () => (await rijen(`select body from net.verzonden order by nr`)).map(r => r.body);
await test('zonder ingesteld script wordt niets verstuurd', async () => {
  gelijk((await berichten()).length, 0);
});
await db.exec(`update private.koppelingen set agenda_url='https://script.google.com/x', agenda_sleutel='geheim'`);
await test('nieuwe inplanning: titel "Montage - klantnaam", klantadres, alleen e-mail als notitie', async () => {
  await als(plannerU);
  const i = (await een(`insert into inplanningen (klus_id, start_datum, eind_datum, starttijd, eindtijd, monteur_ids, verzamelplek)
    values ($1,'2027-01-11','2027-01-11','07:30','16:00',array[$2,$3]::uuid[],'Werkplaats') returning id`, [k1, jan, piet])).id;
  await db.exec('reset role');
  const b = (await berichten()).at(-1);
  gelijk([b.id, b.actie, b.sleutel, b.titel, b.locatie, b.omschrijving, b.start_datum, b.eindtijd],
    [i, 'opslaan', 'geheim', 'Montage - Ida Woltman', 'Dorpsstraat 1, 9711 AB Groningen', 'ida@woltman.nl', '2027-01-11', '16:00']);
});
await test('klus zonder klant: naam uit de klus, adres van de klus, lege notitie', async () => {
  await als(plannerU);
  await db.query(`insert into inplanningen (klus_id, start_datum, eind_datum) values ($1,'2027-02-01','2027-02-03')`, [k2]);
  await db.exec('reset role');
  const b = (await berichten()).at(-1);
  gelijk([b.titel, b.locatie, b.omschrijving], ['Montage - Ander', null, '']);
});
await test('wijzigen en verwijderen worden doorgestuurd, met oplopende versie', async () => {
  const voor = (await berichten()).length;
  await als(plannerU);
  await db.query(`update inplanningen set eindtijd='15:00' where klus_id=$1 and start_datum='2027-01-11'`, [k1]);
  await db.query(`delete from inplanningen where klus_id=$1 and start_datum='2027-01-11'`, [k1]);
  await db.exec('reset role');
  const b = (await berichten()).slice(voor);
  gelijk(b.map(x => x.actie), ['opslaan', 'verwijderen']);
  if (!(b[1].versie > b[0].versie)) throw new Error('versie loopt niet op');
});
await test('klus hernoemd: afspraken worden bijgewerkt; niets gewijzigd: geen bericht', async () => {
  let voor = (await berichten()).length;
  await db.query(`update klussen set naam='Montage - Fam. Woltman' where id=$1`, [k1]);
  gelijk((await berichten()).length - voor, 1, 'na hernoemen:');
  voor = (await berichten()).length;
  await db.query(`update klussen set naam=naam where id=$1`, [k1]);
  gelijk((await berichten()).length - voor, 0, 'zonder wijziging:');
});
await test('klant krijgt nieuw e-mailadres: afspraken worden bijgewerkt', async () => {
  const voor = (await berichten()).length;
  await db.query(`update klanten set email='nieuw@woltman.nl' where id=$1`, [klant]);
  const b = (await berichten()).slice(voor);
  gelijk(b.length > 0 && b.every(x => x.omschrijving === 'nieuw@woltman.nl'), true);
});
await test('app kan het agenda-geheim niet lezen', async () => {
  await als(eigenaar);
  await weigert(db.query(`select * from private.koppelingen`), 'geheim lezen');
});

console.log(`\n${ok} geslaagd, ${fout} mislukt`);
process.exit(fout ? 1 : 0);
