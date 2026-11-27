# Verifiche della consegna v11

Data: 28 ottobre 2026. Base: v10, commit `b4c4063d45f7abd618a95d1cf2b95a68bd9f2ec4`.

## Acquisizione della base

Lo ZIP `Sala-codice-completo-v10.zip` contiene 31 file. Tutti i sorgenti e i documenti presenti nello ZIP sono risultati identici al checkout della versione pubblicata, al netto dei fine riga Windows/Linux. L'archivio originale è conservato separatamente. Il prompt iniziale cita v8/accesso privato, ma allegati e stato corrente confermano v10/accesso pubblico.

I 82 test della base sono stati rieseguiti con esito positivo prima delle modifiche. La nuova versione mantiene la stessa identità Sites, la chiave localStorage e lo schema dei dati.

## Verifiche automatiche

109 test: i 82 precedenti più 27 nuovi in `tests/service.test.ts` e `tests/calendar.test.ts`.

Copertura nuova:

- Migrazione additiva e idempotente, conservazione di sala, inventario, prenotazioni e impostazioni; caricamento/salvataggio della cronologia senza duplicazioni.
- Profilo cliente proveniente dal file dei sorgenti.
- Creazione, modifica, eliminazione e ripristino con istantanee immutabili.
- Nessun evento generato dall'anteprima; assegnazioni registrate solo all'applicazione della proposta.
- Conservazione di tutti i componenti delle composizioni nello storico.
- Eredità del cameriere dalla zona, precedenza del tavolo, esclusione esplicita dall'eredità e disattivazione facoltativa.
- Protezione delle attribuzioni concluse/annullate da riorganizzazioni, modifiche successive, cancellazione e ripristino.
- Validazione di inventario, riferimenti, nomi, colori e camerieri non attivi.
- Filtri congiunti per zona/cameriere/tavolo sulla stessa risorsa fisica e date inclusive.
- Statistiche senza doppio conteggio delle composizioni, esclusione di annullati/eliminati, quote per responsabili e distinzione fra previsioni e servizio.
- CSV con escaping delle virgolette e dei prefissi interpretati come formule.
- Settimane da lunedì, griglia mensile completa, anno bisestile e navigazione a fine mese.
- Prenotazioni oltre mezzanotte, confini esatti degli intervalli, riassetto, occupazioni non concluse e uscita effettiva.
- Corsie separate per eventi sovrapposti e posizionamento proporzionale della durata/riassetto.
- Generazione degli UUID anche nei browser su HTTP intranet, dove `crypto.randomUUID` può mancare.

Comandi di riferimento: `npm test`, `npm run build` (TypeScript incluso). Ambiente del collaudo: Linux, Node.js 24.22.1, npm 11.9.0. Il comando test usa `node --import tsx --test`: evita la pipe IPC della CLI tsx, non disponibile in questo ambiente. Nessuna dipendenza applicativa è stata aggiunta.

Versioni del lockfile: React/React DOM 19.3.1, Vite 6.4.4, TypeScript 5.8.3, tsx 4.23.15 e lucide-react 0.468.0. Il lockfile della v10 è stato conservato.

## Prove eseguite nel browser

Anteprima in origine locale separata dal sito pubblicato, con soli dati dimostrativi:

- Apertura della sala e del calendario giornaliero con 12 righe tavolo più richieste senza assegnazione, durate e riassetto.
- Apertura delle viste settimanale e mensile, con i dati demo del giorno e la suddivisione corretta del mese.
- Attivazione dei camerieri, creazione di un responsabile, assegnazione alla zona e scelta esplicita di lasciare T1 senza responsabile. Salvataggio e ricaricamento: assegnazioni conservate, eredità sugli altri tavoli della zona e T1 ancora escluso.
- Nuova prenotazione alle 00:30 creata dalla riga T12: data reale del giorno successivo, orario e tavolo precompilati, mantenimento nel servizio serale precedente.
- Salvataggio, modifica a conclusa, ricerca nello storico, apertura del prima/dopo, eliminazione e ripristino dalla cronologia.
- Statistiche aggiornate: un servizio concluso, due coperti associati al responsabile; nessun dato inventato nel pannello piatti.
- Profilo del ristorante in sola lettura e contesto Risto/Sala/Lume visibile nelle impostazioni.
- Controllo visuale di calendario e squadra dentro un iframe con viewport di 390 × 844 px. Nessun overflow orizzontale della pagina: scorrimento confinato a calendario e tabelle; navigazione a sei voci utilizzabile. Non equivale a un collaudo su dispositivo fisico.
- Ripristino della sola demo di collaudo dopo le prove. Nessun dato creato durante il collaudo è incluso nello ZIP.

È stata aggiunta la configurazione Vite per il solo host `terminal.local` dell'anteprima; non abilita host arbitrari e non modifica l'accesso pubblico del sito.

## Limiti e funzioni escluse

Non è stato ripetuto ogni gesto manuale storico del disegnatore della sala e della riduzione 15 → 9 → 4; le relative regressioni automatiche della v10 sono state conservate ed eseguite. Il motore geometrico e le sue limitazioni di ricerca restano quelli della base.

Nessun account, backend, database, endpoint QR, ordine, consegna piatti, sincronizzazione, app mobile, service worker o nuova cache offline è stato implementato. Lo storico completo comincia dalla v11: per il passato c'è soltanto lo stato importato. Gli archivi del browser dell'utente non sono accessibili né trasferiti nell'ambiente di collaudo. Le dipendenze dal fuso del browser, i limiti del localStorage e i moduli futuri sono descritti in `ARCHITETTURA-RISTO.md`.
