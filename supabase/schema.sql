-- =====================================================================
--  Planning Kozijnbouw Noord — databasescript voor Supabase
--  Plak dit hele script in Supabase → SQL Editor → New query → Run.
--  Het script mag opnieuw worden gedraaid: bestaande gegevens blijven
--  staan. Zo voer je ook een nieuwe versie door.
--
--  VOORDAT JE OP RUN KLIKT: vul hieronder bij EIGENAAR jouw eigen
--  e-mailadres in (het adres waarmee jij gaat inloggen).
-- =====================================================================

-- >>>>>>>>>>>>>>>>>>  VUL HIER JE GEGEVENS IN  <<<<<<<<<<<<<<<<<<<<<<<<
--   eigenaar_naam   : jouw naam zoals die in de app staat
--   eigenaar_email  : het e-mailadres waarmee jij inlogt (kleine letters)
--   bedrijfsdomein  : het domein van jullie Google-bedrijfsaccounts
create temporary table _setup as select
  'Kozijnbouw Noord'                   as eigenaar_naam,
  'info@kozijnbouwnoord.nl'            as eigenaar_email,
  'kozijnbouwnoord.nl'                 as bedrijfsdomein;
-- >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>

-- ---------------------------------------------------------------------
--  Tabellen
-- ---------------------------------------------------------------------
create table if not exists public.instellingen (
  id    int primary key default 1 check (id = 1),
  data  jsonb not null default '{}'::jsonb
);

create table if not exists public.monteurs (
  id          uuid primary key default gen_random_uuid(),
  naam        text not null,
  initialen   text,
  telefoon    text,
  email       text,
  actief      boolean not null default true,
  aangemaakt  timestamptz not null default now()
);

create table if not exists public.klanten (
  id          uuid primary key default gen_random_uuid(),
  naam        text not null,
  adres       text,
  email       text,
  telefoon    text,
  aangemaakt  timestamptz not null default now()
);
-- id van het contact in GoHighLevel (alleen bij klanten uit het CRM)
alter table public.klanten add column if not exists ghl_id text unique;

create table if not exists public.klussen (
  id               uuid primary key default gen_random_uuid(),
  naam             text not null,
  adres            text,
  plaats           text,
  omschrijving     text,
  kleur            text not null default 'oranje' check (kleur in ('oranje','salie','petrol','blauw','antraciet')),
  status           text not null default 'gepland' check (status in ('gepland','bezig','afgerond')),
  klant_id         uuid references public.klanten(id) on delete set null,
  type             text not null default 'Montage',
  google_event_id  text,
  agenda_status    text,
  aangemaakt       timestamptz not null default now()
);
-- status 'uitgesteld': montage weggehaald (bijv. late levering), klus moet opnieuw worden ingepland
alter table public.klussen drop constraint if exists klussen_status_check;
alter table public.klussen add constraint klussen_status_check
  check (status in ('gepland','bezig','afgerond','uitgesteld'));
-- id van de opportunity in GoHighLevel: voorkomt dat een klus dubbel binnenkomt
alter table public.klussen add column if not exists ghl_id text unique;

create table if not exists public.inplanningen (
  id            uuid primary key default gen_random_uuid(),
  klus_id       uuid not null references public.klussen(id) on delete cascade,
  start_datum   date not null,
  eind_datum    date not null,
  dagdeel       text not null default 'hele dag',
  starttijd     text not null default '07:00',
  eindtijd      text,
  verzamelplek  text,
  notitie       text,
  monteur_ids   uuid[] not null default '{}',
  aangemaakt    timestamptz not null default now(),
  check (eind_datum >= start_datum)
);
create index if not exists inplanningen_periode on public.inplanningen (start_datum, eind_datum);
create index if not exists inplanningen_monteurs on public.inplanningen using gin (monteur_ids);

create table if not exists public.vrije_dagen (
  id           uuid primary key default gen_random_uuid(),
  monteur_id   uuid not null references public.monteurs(id) on delete cascade,
  van          date not null,
  tot          date not null,
  reden        text,
  toelichting  text,
  status       text not null default 'aangevraagd' check (status in ('aangevraagd','goedgekeurd','afgewezen')),
  gezien       boolean not null default false,
  aangemaakt   timestamptz not null default now(),
  check (tot >= van)
);

-- Wie mag inloggen, met welke rol. Een rij zonder user_id is een uitnodiging.
create table if not exists public.profielen (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid unique references auth.users(id) on delete set null,
  naam         text not null,
  email        text not null unique check (email = lower(email)),
  rol          text check (rol in ('eigenaar','planner','monteur')),
  status       text not null default 'uitgenodigd' check (status in ('uitgenodigd','actief','uitgeschakeld')),
  monteur_id   uuid references public.monteurs(id) on delete set null,
  uitgenodigd  timestamptz not null default now()
);

-- Standaardinstellingen en de eigenaar
insert into public.instellingen (id, data)
select 1, jsonb_build_object(
  'googleAan', true, 'domein', bedrijfsdomein, 'nieuweRol', 'monteur',
  'werkplaatsAdres', '', 'standaardStart', '07:00', 'vrijModus', 'direct', 'vrijMin', 0)
from _setup
on conflict (id) do nothing;

insert into public.profielen (naam, email, rol, status)
select eigenaar_naam, lower(eigenaar_email), 'eigenaar', 'uitgenodigd' from _setup
on conflict (email) do update set rol = 'eigenaar';

-- ---------------------------------------------------------------------
--  Hulpfuncties voor de rechten
-- ---------------------------------------------------------------------
create or replace function public.mijn_rol() returns text
language sql stable security definer set search_path = public as $$
  select rol from public.profielen
  where user_id = auth.uid() and status <> 'uitgeschakeld' limit 1
$$;

create or replace function public.is_planner() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mijn_rol() in ('eigenaar','planner'), false)
$$;

create or replace function public.is_eigenaar() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mijn_rol() = 'eigenaar', false)
$$;

create or replace function public.mijn_monteur_id() returns uuid
language sql stable security definer set search_path = public as $$
  select monteur_id from public.profielen
  where user_id = auth.uid() and status <> 'uitgeschakeld' limit 1
$$;

-- Namen van collega's: een monteur ziet alleen naam en initialen van
-- zichzelf en van wie op dezelfde klussen staat. Geen telefoon of e-mail.
create or replace function public.collegas()
returns table (id uuid, naam text, initialen text, actief boolean)
language sql stable security definer set search_path = public as $$
  select m.id, m.naam, m.initialen, m.actief
  from public.monteurs m
  where public.mijn_rol() is not null
    and ( public.is_planner()
          or m.id = public.mijn_monteur_id()
          or exists (select 1 from public.inplanningen i
                     where public.mijn_monteur_id() = any(i.monteur_ids)
                       and m.id = any(i.monteur_ids)) )
$$;

-- Bij elk inloggen: koppel een openstaande uitnodiging op hetzelfde
-- e-mailadres (ook als het account al bestond, bijvoorbeeld na verwijderen
-- en opnieuw uitnodigen) en zet een uitnodiging op 'actief'.
create or replace function public.markeer_actief() returns void
language sql security definer set search_path = public as $$
  update public.profielen set user_id = auth.uid()
  where user_id is null and email = lower(auth.jwt()->>'email')
    and not exists (select 1 from public.profielen where user_id = auth.uid());
  update public.profielen set status = 'actief'
  where user_id = auth.uid() and status = 'uitgenodigd';
$$;

-- ---------------------------------------------------------------------
--  Wie mag een account aanmaken (bij eerste keer inloggen)
--   - uitgenodigd e-mailadres (ook de eigenaar)  -> rol van de uitnodiging
--   - bedrijfsaccount op het domein, ingelogd met Google (als aan) -> standaardrol
--   - iedereen anders                            -> geweigerd
-- ---------------------------------------------------------------------
create or replace function public.nieuwe_gebruiker() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  p     public.profielen%rowtype;
  inst  jsonb;
  dom   text;
  nrol  text;
  mail  text := lower(new.email);
begin
  select * into p from public.profielen where email = mail;
  if found then
    if p.status = 'uitgeschakeld' then
      raise exception 'Geen toegang: dit account is geblokkeerd.';
    end if;
    update public.profielen set user_id = new.id where id = p.id;
    return new;
  end if;

  select data into inst from public.instellingen where id = 1;
  dom := lower(coalesce(inst->>'domein', ''));
  if coalesce((inst->>'googleAan')::boolean, false) and dom <> '' and mail like '%@' || dom
     and new.raw_app_meta_data->>'provider' = 'google' then
    nrol := inst->>'nieuweRol';
    insert into public.profielen (user_id, naam, email, rol, status)
    values (new.id,
            coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(mail, '@', 1)),
            mail,
            case when nrol in ('monteur','planner') then nrol else null end,
            'actief');
    return new;
  end if;

  raise exception 'Geen toegang: vraag de eigenaar om een uitnodiging.';
end $$;

drop trigger if exists nieuwe_gebruiker on auth.users;
create trigger nieuwe_gebruiker after insert on auth.users
  for each row execute function public.nieuwe_gebruiker();

-- De laatste eigenaar kan niet worden verwijderd of gedegradeerd.
create or replace function public.bewaak_eigenaar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.rol = 'eigenaar' and old.status <> 'uitgeschakeld'
     and (tg_op = 'DELETE' or new.rol is distinct from 'eigenaar' or new.status = 'uitgeschakeld')
     and (select count(*) from public.profielen
          where rol = 'eigenaar' and status <> 'uitgeschakeld' and id <> old.id) = 0 then
    raise exception 'Er moet altijd minstens één eigenaar zijn.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  new.email := lower(new.email);
  return new;
end $$;

drop trigger if exists bewaak_eigenaar on public.profielen;
create trigger bewaak_eigenaar before update or delete on public.profielen
  for each row execute function public.bewaak_eigenaar();

-- ---------------------------------------------------------------------
--  Rechten (Row Level Security)
-- ---------------------------------------------------------------------
alter table public.instellingen  enable row level security;
alter table public.monteurs      enable row level security;
alter table public.klanten       enable row level security;
alter table public.klussen       enable row level security;
alter table public.inplanningen  enable row level security;
alter table public.vrije_dagen   enable row level security;
alter table public.profielen     enable row level security;

-- instellingen: iedereen met een rol leest, alleen de eigenaar wijzigt
drop policy if exists inst_lezen on public.instellingen;
create policy inst_lezen on public.instellingen for select to authenticated
  using (public.mijn_rol() is not null);
drop policy if exists inst_wijzigen on public.instellingen;
create policy inst_wijzigen on public.instellingen for update to authenticated
  using (public.is_eigenaar()) with check (public.is_eigenaar());

-- monteurs: planners alles; een monteur alleen zijn eigen rij
drop policy if exists mon_planner on public.monteurs;
create policy mon_planner on public.monteurs for all to authenticated
  using (public.is_planner()) with check (public.is_planner());
drop policy if exists mon_eigen on public.monteurs;
create policy mon_eigen on public.monteurs for select to authenticated
  using (id = public.mijn_monteur_id());

-- klanten: alleen planners
drop policy if exists kl_planner on public.klanten;
create policy kl_planner on public.klanten for all to authenticated
  using (public.is_planner()) with check (public.is_planner());

-- klussen: planners alles; monteur alleen klussen waarop hij staat
drop policy if exists ks_planner on public.klussen;
create policy ks_planner on public.klussen for all to authenticated
  using (public.is_planner()) with check (public.is_planner());
drop policy if exists ks_monteur on public.klussen;
create policy ks_monteur on public.klussen for select to authenticated
  using (exists (select 1 from public.inplanningen i
                 where i.klus_id = klussen.id
                   and public.mijn_monteur_id() = any(i.monteur_ids)));

-- inplanningen: planners alles; monteur alleen zijn eigen
drop policy if exists in_planner on public.inplanningen;
create policy in_planner on public.inplanningen for all to authenticated
  using (public.is_planner()) with check (public.is_planner());
drop policy if exists in_monteur on public.inplanningen;
create policy in_monteur on public.inplanningen for select to authenticated
  using (public.mijn_monteur_id() = any(monteur_ids));

-- vrije dagen: planners alles; monteur ziet, vraagt aan en trekt in voor zichzelf
drop policy if exists vd_planner on public.vrije_dagen;
create policy vd_planner on public.vrije_dagen for all to authenticated
  using (public.is_planner()) with check (public.is_planner());
drop policy if exists vd_monteur_lezen on public.vrije_dagen;
create policy vd_monteur_lezen on public.vrije_dagen for select to authenticated
  using (monteur_id = public.mijn_monteur_id());
drop policy if exists vd_monteur_aanvragen on public.vrije_dagen;
create policy vd_monteur_aanvragen on public.vrije_dagen for insert to authenticated
  with check (monteur_id = public.mijn_monteur_id() and status = 'aangevraagd' and gezien = false);
drop policy if exists vd_monteur_intrekken on public.vrije_dagen;
create policy vd_monteur_intrekken on public.vrije_dagen for delete to authenticated
  using (monteur_id = public.mijn_monteur_id());

-- profielen: de eigenaar beheert alles; ieder ziet zijn eigen profiel
drop policy if exists pr_eigenaar on public.profielen;
create policy pr_eigenaar on public.profielen for all to authenticated
  using (public.is_eigenaar()) with check (public.is_eigenaar());
drop policy if exists pr_eigen on public.profielen;
create policy pr_eigen on public.profielen for select to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------
--  Koppeling 1: GoHighLevel -> planning
--  Een lead in fase "Opdracht akkoord" (pipeline "Montage en oplevering") wordt via de
--  edge function ghl-klus een klant plus een klus "Nog in te plannen".
--  Komt dezelfde opportunity nog eens binnen, dan wordt de bestaande klus
--  bijgewerkt (adres en klant), niet dubbel aangemaakt. Naam, kleur,
--  status en omschrijving die de planner in de app aanpaste blijven staan.
-- ---------------------------------------------------------------------
create or replace function public.ghl_klus(d jsonb) returns uuid
language plpgsql set search_path = public as $$
declare
  gid     text := nullif(btrim(d->>'ghl_id'), '');
  naam    text := coalesce(nullif(btrim(d->>'naam'), ''), 'Onbekende klant');
  klus    text := coalesce(nullif(btrim(d->>'klus'), ''), naam);
  straat  text := nullif(btrim(d->>'adres'), '');
  plaats  text := nullif(btrim(d->>'plaats'), '');
  pcpl    text := nullif(concat_ws(' ', nullif(upper(btrim(d->>'postcode')), ''), plaats), '');
  mail    text := nullif(lower(btrim(d->>'email')), '');
  tel     text := nullif(btrim(d->>'telefoon'), '');
  oms     text := nullif(btrim(d->>'omschrijving'), '');
  klid    uuid;
  kid     uuid;
begin
  if gid is null then
    raise exception 'ghl_id ontbreekt';
  end if;
  if klus !~ '^(Montage|Inmeten|Service|Werkplaats) - ' then
    klus := 'Montage - ' || klus;
  end if;

  insert into klanten (ghl_id, naam, adres, email, telefoon)
  values (coalesce(nullif(btrim(d->>'contact_id'), ''), gid), naam,
          nullif(concat_ws(', ', straat, pcpl), ''), mail, tel)
  on conflict (ghl_id) do update set
    naam     = excluded.naam,
    adres    = coalesce(excluded.adres, klanten.adres),
    email    = coalesce(excluded.email, klanten.email),
    telefoon = coalesce(excluded.telefoon, klanten.telefoon)
  returning id into klid;

  insert into klussen (ghl_id, naam, adres, plaats, omschrijving, klant_id, type, status)
  values (gid, klus, straat, plaats, oms, klid, 'Montage', 'gepland')
  on conflict (ghl_id) do update set
    adres    = coalesce(excluded.adres, klussen.adres),
    plaats   = coalesce(excluded.plaats, klussen.plaats),
    klant_id = excluded.klant_id
  returning id into kid;
  return kid;
end $$;

-- ---------------------------------------------------------------------
--  Koppeling 2: planning -> Google Agenda
--  Bij elke nieuwe, gewijzigde of verwijderde inplanning stuurt de database
--  een bericht naar het Google Apps Script van de eigenaar, dat de afspraak
--  in de agenda zet, bijwerkt of weghaalt. Het adres van dat script en het
--  geheim staan in private.koppelingen; daar kan de app niet bij.
-- ---------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;

create table if not exists private.koppelingen (
  id              int primary key default 1 check (id = 1),
  agenda_url      text,
  agenda_sleutel  text
);
alter table private.koppelingen enable row level security;
insert into private.koppelingen (id) values (1) on conflict (id) do nothing;

do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net niet beschikbaar; de agendakoppeling werkt pas als die er is.';
end $$;

create or replace function private.agenda_stuur(inp_id uuid, actie text) returns void
language plpgsql security definer set search_path = public as $$
declare
  url      text;
  sleutel  text;
  i        public.inplanningen%rowtype;
  k        public.klussen%rowtype;
  kl       public.klanten%rowtype;
  bericht  jsonb;
begin
  select agenda_url, agenda_sleutel into url, sleutel from private.koppelingen where id = 1;
  if coalesce(url, '') = '' then
    return;
  end if;
  -- versie in microseconden: het script negeert een bericht dat ouder is dan
  -- wat het al verwerkte, want berichten kunnen in een andere volgorde aankomen
  bericht := jsonb_build_object('sleutel', sleutel, 'id', inp_id, 'actie', actie,
                                'versie', (extract(epoch from clock_timestamp()) * 1000000)::bigint);
  if actie = 'opslaan' then
    select * into i from public.inplanningen where id = inp_id;
    if not found then
      return;
    end if;
    select * into k from public.klussen where id = i.klus_id;
    select * into kl from public.klanten where id = k.klant_id;
    -- Afspraak volgens de afspraken van Kozijnbouw Noord:
    --   titel        "Montage - Voornaam Achternaam" (naam van de klant)
    --   locatie      adres van de klant (anders het adres van de klus)
    --   omschrijving alleen het e-mailadres van de klant; een andere
    --                workflow leest dat daar uit, dus niets anders erbij
    bericht := bericht || jsonb_build_object(
      'titel',       'Montage - ' || coalesce(nullif(btrim(kl.naam), ''),
                       regexp_replace(k.naam, '^(Montage|Inmeten|Service|Werkplaats) - ', '')),
      'start_datum', i.start_datum,
      'eind_datum',  i.eind_datum,
      'starttijd',   i.starttijd,
      'eindtijd',    i.eindtijd,
      'locatie',     coalesce(nullif(btrim(kl.adres), ''), nullif(concat_ws(', ', k.adres, k.plaats), '')),
      'omschrijving', coalesce(kl.email, ''));
  end if;
  perform net.http_post(url := url, body := bericht,
                        headers := '{"Content-Type": "application/json"}'::jsonb,
                        timeout_milliseconds := 10000);
end $$;

create or replace function private.agenda_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'inplanningen' then
    if tg_op = 'DELETE' then
      perform private.agenda_stuur(old.id, 'verwijderen');
    else
      perform private.agenda_stuur(new.id, 'opslaan');
    end if;
  elsif tg_table_name = 'klanten' then
    -- klant gewijzigd: naam, adres en e-mail staan in elke afspraak van die klant
    perform private.agenda_stuur(x.id, 'opslaan')
      from public.inplanningen x join public.klussen k on k.id = x.klus_id where k.klant_id = new.id;
  else
    -- klus gewijzigd: naam of adres staat in elke afspraak van die klus
    perform private.agenda_stuur(x.id, 'opslaan') from public.inplanningen x where x.klus_id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists agenda on public.inplanningen;
create trigger agenda after insert or update or delete on public.inplanningen
  for each row execute function private.agenda_trigger();
drop trigger if exists agenda on public.klussen;
create trigger agenda after update of naam, adres, plaats, omschrijving, klant_id on public.klussen
  for each row
  when ((old.naam, old.adres, old.plaats, old.omschrijving, old.klant_id)
        is distinct from (new.naam, new.adres, new.plaats, new.omschrijving, new.klant_id))
  execute function private.agenda_trigger();
drop trigger if exists agenda on public.klanten;
create trigger agenda after update of naam, adres, email on public.klanten
  for each row
  when ((old.naam, old.adres, old.email) is distinct from (new.naam, new.adres, new.email))
  execute function private.agenda_trigger();

-- Ingelogde gebruikers mogen de tabellen aanspreken; wat ze precies
-- zien en wijzigen bepalen de regels hierboven (RLS).
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- Niet-ingelogde bezoekers krijgen nergens toegang toe
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon;
-- Een klus uit het CRM aanmaken mag alleen de server (de edge function)
revoke execute on function public.ghl_klus(jsonb) from public, anon, authenticated;
grant execute on function public.ghl_klus(jsonb) to service_role;

-- ---------------------------------------------------------------------
--  Live bijwerken (realtime) voor de planning
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['monteurs','klanten','klussen','inplanningen','vrije_dagen','profielen','instellingen'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
exception when undefined_object then
  raise notice 'Publicatie supabase_realtime niet gevonden; live bijwerken overgeslagen.';
end $$;

drop table if exists _setup;
