/**
 * Planning Kozijnbouw Noord -> Google Agenda
 *
 * Dit script draait in het Google-account van de eigenaar (info@kozijnbouwnoord.nl).
 * De planningsdatabase stuurt bij elke nieuwe, gewijzigde of verwijderde
 * inplanning een bericht; het script zet de afspraak in de agenda MONTAGE KZBN,
 * werkt hem bij of haalt hem weg. Installeren: zie LEESMIJ.md, stap 9.
 */

// Hetzelfde geheim als in Supabase (private.koppelingen, agenda_sleutel)
const SLEUTEL = 'PLAK-HIER-HET-GEHEIM';

// De agenda waarin de montages komen (moet al bestaan in dit Google-account)
const AGENDA_NAAM = 'MONTAGE KZBN';

// Alleen deze mensen worden voor elke montage uitgenodigd
const GASTEN = ['kenan@kozijnbouwnoord.nl', 'bram@kozijnbouwnoord.nl'];

function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (x) { return uit('geen geldige JSON'); }
  if (!d || d.sleutel !== SLEUTEL) return uit('geen toegang');

  const slot = LockService.getScriptLock();
  slot.waitLock(30000);
  try {
    const opslag = PropertiesService.getScriptProperties();
    const sleutel = 'inp_' + d.id;
    const oud = JSON.parse(opslag.getProperty(sleutel) || 'null');
    // Berichten kunnen in een andere volgorde aankomen: negeer een ouder bericht
    if (oud && oud.v >= d.versie) return uit('ouder bericht genegeerd');

    const agenda = kiesAgenda();
    let ev = null;
    try { ev = oud && oud.e ? agenda.getEventById(oud.e) : null; } catch (x) { ev = null; }

    if (d.actie === 'verwijderen') {
      if (ev) ev.deleteEvent();
      opslag.setProperty(sleutel, JSON.stringify({ v: d.versie }));
      return uit('verwijderd');
    }

    // Eén dag met begin- en eindtijd: afspraak met tijden.
    // Meerdere dagen of geen eindtijd: hele-dag-afspraak, met de starttijd in de titel.
    const metTijd = d.start_datum === d.eind_datum && !!d.eindtijd;
    // Titel "Montage - Voornaam Achternaam", adres van de klant als locatie,
    // alleen het e-mailadres van de klant als notitie (voor een andere workflow)
    const titel = d.titel;
    const opties = { location: d.locatie || '', description: d.omschrijving || '',
                     guests: GASTEN.join(','), sendInvites: true };

    // Zelfde soort afspraak: bijwerken. Van hele dag naar tijden (of andersom): opnieuw aanmaken.
    if (ev && ev.isAllDayEvent() === !metTijd) {
      if (metTijd) ev.setTime(datum(d.start_datum, d.starttijd), datum(d.eind_datum, d.eindtijd));
      else ev.setAllDayDates(datum(d.start_datum), dagErna(d.eind_datum));
      ev.setTitle(titel); ev.setLocation(opties.location); ev.setDescription(opties.description);
    } else {
      if (ev) ev.deleteEvent();
      ev = metTijd
        ? agenda.createEvent(titel, datum(d.start_datum, d.starttijd), datum(d.eind_datum, d.eindtijd), opties)
        : agenda.createAllDayEvent(titel, datum(d.start_datum), dagErna(d.eind_datum), opties);
    }

    // Gastenlijst gelijk houden aan GASTEN
    ev.getGuestList().forEach(g => { if (GASTEN.indexOf(g.getEmail().toLowerCase()) < 0) ev.removeGuest(g.getEmail()); });
    const al = ev.getGuestList().map(g => g.getEmail().toLowerCase());
    GASTEN.forEach(m => { if (al.indexOf(m) < 0) ev.addGuest(m); });

    opslag.setProperty(sleutel, JSON.stringify({ v: d.versie, e: ev.getId() }));
    return uit('opgeslagen');
  } finally {
    slot.releaseLock();
  }
}

function kiesAgenda() {
  const lijst = CalendarApp.getCalendarsByName(AGENDA_NAAM);
  if (!lijst.length) throw new Error('Agenda "' + AGENDA_NAAM + '" niet gevonden in dit Google-account');
  return lijst[0];
}

// '2026-12-14' en '07:30' -> datum in de tijdzone van dit script (Europe/Amsterdam)
function datum(dag, tijd) {
  const [j, m, d] = dag.split('-').map(Number);
  const [u, min] = String(tijd || '00:00').split(':').map(Number);
  return new Date(j, m - 1, d, u || 0, min || 0);
}
function dagErna(dag) {
  const x = datum(dag);
  x.setDate(x.getDate() + 1);
  return x;
}
function uit(tekst) {
  return ContentService.createTextOutput(tekst);
}

// Eenmalig uitvoeren (knop "Uitvoeren") om toestemming te geven en te controleren dat de agenda er is.
function testAgenda() {
  Logger.log('Agenda gevonden: ' + kiesAgenda().getName());
}
