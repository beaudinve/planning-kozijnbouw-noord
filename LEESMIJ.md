# Planning Kozijnbouw Noord — zo zet je hem online

Er zijn drie onderdelen nodig:

- **Supabase**: de database, het inloggen en de beveiliging.
- **Google**: voor "Inloggen met Google" met je bedrijfsaccount.
- **Cloud86**: de app zelf, op `planning.kozijnbouwnoord.nl`.

Daarna kun je twee koppelingen aanzetten:

- **GoHighLevel → planning** (stap 8): een lead in de fase "Opdracht akkoord" van de pipeline "Montage en oplevering" wordt automatisch een klus.
- **Planning → Google Agenda** (stap 9): elke inplanning komt in een Google-agenda.

Reken op ongeveer een uur voor stap 1 tot en met 7, en een half uur voor de koppelingen. Doe de stappen in deze volgorde.

In deze map staat:

| Map / bestand | Wat het is |
|---|---|
| `app/` | De app. Deze map upload je naar Cloud86. |
| `app/config.js` | Hierin vul je de gegevens van Supabase in (stap 2). |
| `supabase/schema.sql` | Het databasescript (stap 1). |
| `supabase/email-inloglink.html` | Nederlandse tekst voor de inlogmail (stap 3). |
| `supabase/functions/ghl-klus/index.ts` | Ontvangt leads uit GoHighLevel (stap 8). |
| `google-agenda/Code.gs` | Zet inplanningen in Google Agenda (stap 9). |
| `supabase/test.mjs` | Test van de rechten en koppelingen, voor wie later het databasescript aanpast. |

---

## Stap 1 — Supabase-project en database

1. Maak een account op **supabase.com** en klik op **New project**.
   - **Naam:** `planning-kozijnbouw-noord`.
   - **Region:** kies **Central EU (Frankfurt)**, zodat de gegevens in Europa blijven (AVG).
   - **Database password:** bewaar dit wachtwoord goed. De app gebruikt het niet, maar je hebt het nodig voor herstel.
2. Open het bestand `supabase/schema.sql` in een teksteditor.
3. Vul bovenaan bij **VUL HIER JE GEGEVENS IN** drie dingen in:
   - `eigenaar_naam`: je eigen naam.
   - `eigenaar_email`: het e-mailadres waarmee jij gaat inloggen.
   - `bedrijfsdomein`: het domein van jullie Google-bedrijfsaccounts. Laat `kozijnbouwnoord.nl` staan als dat klopt.
4. Ga in Supabase naar **SQL Editor → New query**. Plak het hele script en klik op **Run**. Je moet "Success" zien.

> **Nieuwe versie van het script?** Plak het opnieuw en klik op **Run**. Het script werkt de database bij; klussen, planning en gebruikers blijven staan.

> Alleen het e-mailadres dat je hier invult wordt eigenaar. Daarna kan niemand zich zomaar aanmelden. Alleen jouw bedrijfsaccounts en mensen die jij uitnodigt komen erin.

## Stap 2 — config.js invullen

1. Ga in Supabase naar **Project Settings → API**. In nieuwere versies heet dit **Data API** en **API Keys**.
2. Kopieer de **Project URL** en de **anon public** sleutel.
3. Open `app/config.js` en vul ze in bij `supabaseUrl` en `supabaseAnonKey`.

> Gebruik nooit de **service_role** sleutel. Die geeft volledige toegang en hoort niet in een website.

## Stap 3 — Inloggen en e-mail instellen in Supabase

**A. Adres van de app**

Ga naar **Authentication → URL Configuration**:

- **Site URL:** `https://planning.kozijnbouwnoord.nl`
- **Redirect URLs:** voeg `https://planning.kozijnbouwnoord.nl/**` toe.

**B. Eigen mailserver (verplicht)**

Supabase verstuurt zelf alleen mails naar leden van je Supabase-team, en maximaal 2 per uur. Uitnodigingen aan monteurs komen dus pas aan als je een eigen mailserver instelt.

Jullie mail loopt via Gmail, dus de mails gaan via het Google-account `info@kozijnbouwnoord.nl`.

1. Zet bij dat Google-account **Verificatie in twee stappen** aan (myaccount.google.com → Beveiliging). Zonder dat bestaan app-wachtwoorden niet.
2. Maak op **myaccount.google.com/apppasswords** een app-wachtwoord aan, bijvoorbeeld met de naam "Supabase". Je krijgt 16 letters te zien.
3. Ga in Supabase naar **Authentication → Emails → SMTP Settings** en zet **Enable custom SMTP** aan.
4. Vul in:
   - **Sender email:** `info@kozijnbouwnoord.nl`
   - **Sender name:** `Planning Kozijnbouw Noord`
   - **Host:** `smtp.gmail.com`
   - **Port:** `465`
   - **Username:** `info@kozijnbouwnoord.nl`
   - **Password:** het app-wachtwoord uit punt 2 (zonder spaties)
5. Klik op **Save**.

**C. Nederlandse mailtekst**

1. Ga naar **Authentication → Emails → Templates**.
2. Zet bij **Magic Link** en bij **Confirm signup** dezelfde inhoud:
   - **Onderwerp:** `Inloggen op de planning van Kozijnbouw Noord`
   - **Tekst:** de inhoud van `supabase/email-inloglink.html`

**D. Aanmelden aan laten staan**

Ga naar **Authentication → Sign In / Providers**. Laat **Allow new users to sign up** **aan** staan, en laat **Email** aan staan. De database blokkeert zelf iedereen die niet is uitgenodigd en geen bedrijfsaccount heeft.

## Stap 4 — Inloggen met Google

1. Ga naar **console.cloud.google.com** en log in met een beheerdersaccount van jullie Google Workspace. Maak een project aan, bijvoorbeeld "Planning".
2. Ga naar **APIs & Services → OAuth consent screen**.
   - **User type:** kies **Internal**. Dan kunnen alleen accounts van jullie bedrijf inloggen.
   - **App name:** "Planning Kozijnbouw Noord", met je e-mailadres als contact.
3. Ga naar **APIs & Services → Credentials → Create credentials → OAuth client ID**.
   - **Application type:** Web application.
   - **Authorized JavaScript origins:** `https://planning.kozijnbouwnoord.nl`
   - **Authorized redirect URIs:** `https://JOUW-PROJECT.supabase.co/auth/v1/callback`. Dit exacte adres staat in Supabase onder Authentication → Providers → Google.
4. Kopieer de **Client ID** en het **Client secret**.
5. Zet in Supabase bij **Authentication → Providers → Google** de schakelaar **aan** en plak beide in. Klik op **Save**.

## Stap 5 — De app op Cloud86 zetten

1. Log in op **my.cloud86.io** en open **Plesk** voor je hostingpakket.
2. Ga naar **Websites & Domains → Add Subdomain**. Vul `planning` in, zodat het adres `planning.kozijnbouwnoord.nl` wordt. Plesk maakt een map aan, bijvoorbeeld `planning.kozijnbouwnoord.nl/`.
3. Ga bij het subdomein naar **SSL/TLS Certificates** en installeer een gratis **Let's Encrypt**-certificaat. Zet **Redirect from http to https** aan.
4. Ga naar **Files**, open de map van het subdomein en upload **de inhoud** van de map `app/`:
   - `index.html`
   - `config.js`
   - `manifest.webmanifest`
   - `.htaccess`
   - de mappen `js`, `fonts`, `icons` en `img`

   Upload de mappen `supabase/` en `google-agenda/` en dit LEESMIJ-bestand **niet**.
5. Staat de DNS van je domein bij Cloud86, dan werkt het subdomein meteen of binnen een paar uur. Staat de DNS ergens anders, maak daar dan een A-record `planning` aan met het IP-adres van je Cloud86-hosting. Dat adres staat in Plesk.

> Zie je `.htaccess` niet in je bestandsbeheer? Bestanden die met een punt beginnen zijn soms verborgen. Upload hem toch, of zet in Plesk "show hidden files" aan.

## Stap 6 — Eerste keer inloggen

1. Open `https://planning.kozijnbouwnoord.nl`.
2. Log in met het adres uit stap 1:
   - Is het een bedrijfsaccount, kies dan **Inloggen met Google**.
   - Is het een ander adres, kies dan **Stuur inloglink** en open de mail.
3. Je bent nu **eigenaar**. Ga naar **Beheer** en controleer:
   - **Bedrijfsdomein:** klopt het domein?
   - **Werkplaats:** vul het adres van de werkplaats in.
   - **Vrije dagen:** kies hoe aanvragen werken.
4. Ga naar **Monteurs** en voeg je monteurs toe. Of nodig ze direct uit via **Beheer → Gebruiker uitnodigen**. Dan wordt de monteur meteen aangemaakt en gekoppeld.
   - **Met bedrijfsaccount:** zij loggen in met Google. Je hoeft ze niet uit te nodigen. Koppel ze na hun eerste keer inloggen in Beheer aan hun monteur.
   - **Zonder bedrijfsaccount:** nodig ze uit met hun eigen e-mailadres. Zij krijgen een mail met een inloglink.

## Stap 7 — Controleren voor je het deelt

- [ ] **Vreemd account:** log in met een privé-Gmail-adres dat niet is uitgenodigd. Je moet "geen toegang" krijgen.
- [ ] **Uitnodiging:** nodig jezelf uit op een tweede e-mailadres als monteur. De mail moet aankomen, ook buiten de spam.
- [ ] **Als monteur:** log in als die monteur. Je ziet alleen **Mijn planning**, met alleen je eigen klussen.
- [ ] **Vrije dag:** vraag als monteur een vrije dag aan. Als planner zie je de melding, en de monteur is op die dag niet in te plannen.
- [ ] **Telefoon:** open de app op een telefoon en kies **Zet op beginscherm**. De app krijgt dan een eigen icoon.

## Stap 8 — Koppeling GoHighLevel → planning

Komt een lead in de pipeline **Montage en oplevering**, fase **Opdracht akkoord**, dan staat hij binnen een paar seconden in de app onder **Klussen → Nog in te plannen**, met het label **CRM**. Klant, adres, telefoon en e-mail komen mee. Komt dezelfde lead later nog eens langs, dan wordt de bestaande klus bijgewerkt en niet dubbel aangemaakt.

**A. De ontvanger in Supabase**

1. Bedenk een geheim van ongeveer 32 letters en cijfers, zonder spaties of leestekens. Gebruik bijvoorbeeld de wachtwoordgenerator van je wachtwoordmanager. Bewaar het; dit is je **GHL-geheim**.
2. Ga in Supabase naar **Edge Functions → Secrets** en voeg toe: naam `GHL_SLEUTEL`, waarde je GHL-geheim.
3. Ga naar **Edge Functions → Deploy a new function → Via Editor**.
   - **Naam:** `ghl-klus`
   - Vervang de voorbeeldcode door de inhoud van `supabase/functions/ghl-klus/index.ts` en klik op **Deploy**.
4. Open de functie, ga naar **Details** en zet **Enforce JWT verification** (of "Verify JWT") **uit**. Klik op **Save**. GoHighLevel kan zich niet bij Supabase aanmelden; het geheim in het adres beveiligt de functie.

**B. De workflow in GoHighLevel**

1. Ga naar **Automation → Workflows → Create Workflow → Start from scratch**.
2. **Trigger:** **Pipeline Stage Changed**, met de filters **In pipeline** is **Montage en oplevering** en **Pipeline stage** is **Opdracht akkoord**.
   Maak je soms een opportunity direct in die fase aan? Voeg dan ook de trigger **Opportunity Created** toe, met dezelfde filters.
3. **Actie:** **Webhook** (onder Send Data).
   - **Method:** POST
   - **URL:** `https://dndvljzjhrrzupgwljxq.supabase.co/functions/v1/ghl-klus?sleutel=JOUW-GHL-GEHEIM`
   - **Custom Data**, kies de waarden met het label-icoontje:

     | Key | Value |
     |---|---|
     | `ghl_id` | `{{opportunity.id}}` |
     | `klus` | `{{opportunity.name}}` |
     | `naam` | `{{contact.name}}` |
     | `telefoon` | `{{contact.phone}}` |
     | `email` | `{{contact.email}}` |
     | `adres` | `{{contact.address1}}` |
     | `postcode` | `{{contact.postal_code}}` |
     | `plaats` | `{{contact.city}}` |
     | `omschrijving` | optioneel, bijvoorbeeld een eigen veld met wat er gemonteerd wordt |

     Staat een waarde niet in de lijst, laat die regel dan weg. De functie gebruikt dan wat GoHighLevel standaard meestuurt.
4. Klik op **Save** en zet de workflow op **Publish**.
5. **Testen:** zet een testlead in de fase Opdracht akkoord. Kijk in de app bij **Klussen**. Niets te zien? Kijk in Supabase bij **Edge Functions → ghl-klus → Logs** wat er binnenkwam.

## Stap 9 — Koppeling planning → Google Agenda

Elke montage die je inplant, wijzigt of verwijdert, komt binnen een paar seconden in de Google-agenda **MONTAGE KZBN** van `info@kozijnbouwnoord.nl`:

- **Titel:** `Montage - Voornaam Achternaam` (de naam van de klant).
- **Locatie:** het adres van de klant.
- **Notitie:** alleen het e-mailadres van de klant. Een andere workflow leest dat daar uit; zet er niets anders bij.
- **Gasten:** alleen kenan@kozijnbouwnoord.nl en bram@kozijnbouwnoord.nl (aan te passen bovenaan het script, bij `GASTEN`).
- Een montage van één dag met begin- en eindtijd wordt een afspraak met tijden; een montage van meerdere dagen wordt één afspraak "hele dag" over al die dagen.

**A. Het script in Google**

1. Log in als `info@kozijnbouwnoord.nl` en ga naar **script.google.com → Nieuw project**. Noem het "Planning naar agenda".
2. Vervang alle code door de inhoud van `google-agenda/Code.gs`.
3. Bedenk een tweede geheim van ongeveer 32 letters en cijfers, het **agenda-geheim**. Vul het in bij `SLEUTEL` bovenaan het script.
4. Ga naar **Projectinstellingen** (tandwiel) en kies bij **Tijdzone** "(GMT+01:00) Amsterdam".
5. Kies bovenin de functie **testAgenda** en klik op **Uitvoeren**. Geef toestemming voor Google Agenda. In het logboek moet staan: Agenda gevonden: MONTAGE KZBN.
6. Klik op **Implementeren → Nieuwe implementatie**. Kies als type **Web-app**.
   - **Uitvoeren als:** Ik
   - **Wie heeft toegang:** Iedereen
   - Klik op **Implementeren** en kopieer de **URL van de web-app** (eindigt op `/exec`).

   Staat "Iedereen" er niet bij? Dan blokkeert de Google Workspace-beheerconsole delen buiten het bedrijf. Zet dat aan bij **Apps → Google Workspace → Drive en Documenten → Instellingen voor delen**.

**B. Het adres in Supabase zetten**

Ga in Supabase naar **SQL Editor → New query**, vul de twee waarden in en klik op **Run**:

```sql
update private.koppelingen
set agenda_url = 'PLAK-HIER-DE-URL-VAN-DE-WEB-APP',
    agenda_sleutel = 'PLAK-HIER-HET-AGENDA-GEHEIM'
where id = 1;
```

**C. Testen**

Plan in de app een montage in. Binnen een paar seconden staat hij in Google Agenda. Wijzig hem en verwijder hem daarna; de agenda volgt.

> **Script aangepast?** Ga naar **Implementeren → Implementaties beheren**, klik op het potlood en kies **Nieuwe versie**. De URL blijft hetzelfde.
>
> **Afspraken van vóór de koppeling** komen niet vanzelf in de agenda. Open zo'n montage in de app en klik op Opslaan; dan wordt hij alsnog doorgestuurd.

## Goed om te weten

- **Back-up:** met het Pro-abonnement maakt Supabase elke dag een back-up (**Database → Backups**).
- **Wijzigingen aan de app:** vervang de bestanden in de map van het subdomein. Je planning blijft staan, want die zit in Supabase.
- **Wie kan wat:**
  - **Eigenaar:** alles, plus Beheer.
  - **Planner:** plannen, klussen, monteurs en vrije dagen.
  - **Monteur:** alleen de eigen planning bekijken en vrije dagen aanvragen.

  De database dwingt dit zelf af. Ook als iemand de app omzeilt, kan een monteur niets anders zien of wijzigen.
- **De app kijkt een jaar terug.** Oudere inplanningen blijven in de database staan, maar de app laadt ze niet meer. Zo blijft hij snel.
- **Rechten testen na een wijziging aan het databasescript:** `npm install @electric-sql/pglite@0.2.17` en daarna `node supabase/test.mjs`. Alles moet geslaagd zijn.
