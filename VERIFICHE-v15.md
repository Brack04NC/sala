# Sala v15 · Verifiche di rilascio

Verifiche eseguite il 27 novembre 2026. Base: v14 pubblicata, commit `3c8d4d40cc994891d3927773fff1939c865b3512`. La v15 riprende gli interventi della conversazione originale e include ulteriori regressioni per conferma, annullamento dell’eliminazione e sedute.

| Verifica | Esito |
|---|---|
| Riproduzione della v14 | 171 test superati in Europe/Rome. I file sorgente coincidono con la v14 del repository. |
| v15, Europe/Rome | 208 test superati, zero errori o test saltati. |
| v15, America/Los_Angeles | 208 test superati, zero errori o test saltati. |
| Produzione | TypeScript e Vite 6.4.4 completati su Windows con Node.js 24.22.3. |
| Browser | Chrome 158.0.8127.88 ed Edge 158.0.4370.33, otto scenari per browser sulla build di produzione, origine locale isolata e dati sintetici. La verifica del blocco e della persistenza è riuscita anche impostando Edge su America/Los_Angeles. |

## Risultati A01–A10

| Punto | Esito verificato |
|---|---|
| A01 · Una scheda per archivio | Tre schede e aperture quasi simultanee con Web Locks reali. Cambi di focus, ricaricamenti della scheda secondaria e tentativi ripetuti con «Riprova» lasciano attiva una sola scheda e intatto l’archivio. Dopo la chiusura, «Riprova» rilegge la prenotazione appena salvata. Provato anche il rientro dalla cache avanti/indietro mentre un’altra scheda è attiva. Test automatici su chiusura improvvisa del contesto, API assente, archivi indipendenti e scritture di una sessione scaduta. |
| A02 · Spostamenti | Validazione temporale prima del salvataggio di un movimento. Le regressioni coprono sblocco esplicito, blocco successivo e controllo quando cambia la fascia. Quattro sedute distinte sul tavolo compatto da 64 × 60 cm, in entrambe le rotazioni, senza cambiare la spaziatura dei tavoli già validi. |
| A03 · Fascia corretta e ripristino | Eliminare la prenotazione delle 23:00 dalla vista delle 19:30 ricalcola la fascia interessata. «Annulla eliminazione» recupera il record con stato, tavoli, orari e allestimenti originali se l’eliminazione è ancora l’ultima modifica. La prova automatica include un servizio concluso e il rifiuto di un annullamento che sovrascriverebbe modifiche successive. |
| A04 · Inventario tra date | Verificati il rifiuto della rimozione o riduzione di un tavolo richiesto da una prenotazione non conclusa di un’altra data, e la conservazione dell’identità e delle misure nelle istantanee storiche. |
| A05 · Istanti effettivi | L’accomodamento e la conclusione raccolgono l’ora effettiva del servizio. I test rifiutano la conclusione anteriore all’accomodamento e verificano che una correzione storica usi la data del proprio servizio. Quando si conferma una richiesta appena modificata, capacità e disponibilità vengono convalidate usando la bozza. In caso di conflitto, prenotazione e disposizione sono conservate. |
| A06 · Caricamento e backup | Archivio corrotto lasciato intatto in Chrome anche dopo ricaricamento. Provati esportazione, selezione del file, riepilogo, conferma, dati importati persistenti e successiva esportazione della copia precedente. I test automatici coprono inoltre quota, schema futuro, riferimenti, geometria invalida, archivi di altri clienti e conservazione dell’originale prima della migrazione. |
| A07 · Fuso orario | Conversioni in Europe/Rome indipendenti dal fuso del sistema. Verificate le due giornate italiane di cambio d’ora, l’allineamento delle card alle ore civili, le fasce che attraversano mezzanotte e il rifiuto delle ore inesistenti o ambigue. |
| A08 · Filtri | Provate le richieste prive di tavolo e la combinazione di zona e cameriere sulla stessa risorsa. Calendario, storico e statistiche condividono le regole di selezione. |
| A09 · Orario e contesto | Provati l’avvio alle 19:30, la conservazione della mezzanotte scelta esplicitamente e l’allineamento del contesto a data e ora modificate. La navigazione aggiorna le preferenze di vista senza riscrivere le prenotazioni. |
| A10 · Finestre | Provati in Chrome il ciclo con Tab e Maiusc+Tab, il ritorno del focus, la conferma prima di scartare modifiche e le finestre di backup. |

## Interfaccia e prestazioni

- Verificata la larghezza delle sei viste principali a 390 e 768 px in Chrome ed Edge; provata anche la vista sala a 1440 px. Lo scorrimento del calendario resta interno alla sua area.
- Le prove automatiche verificano le corsie del calendario settimanale. L’app include accesso alle fasce di allestimento, periodi rapidi per le statistiche, indicazione delle modifiche in sospeso e messaggi distinti per esito. Il pianificatore usa un Web Worker e invalida i risultati superati dalla revisione o dalla fascia corrente.
- In Node.js 24.22.3 sono state misurate tre esecuzioni per caso dopo un riscaldamento. I conteggi delle assegnazioni coincidono. Le misure riguardano il motore su dati sintetici e non misurano la latenza delle interazioni.

| Caso sintetico | Assegnate | Mediana v14 | Mediana v15 |
|---|---:|---:|---:|
| Demo, richiesta da 6 | 1 | 14,92 ms | 19,31 ms |
| 24 + 2 + 10 simultanei, 32 posti | 2 | 24,24 ms | 20,58 ms |
| 36 tavoli, richieste da 37 e 12 | 1 | 2.534,21 ms | 2.246,34 ms |

## Limiti delle verifiche

Il collaudo diretto è stato svolto in Chrome ed Edge desktop con profili di prova isolati. Safari, Firefox e l’uso su dispositivi touch fisici restano da verificare. Il risultato sulle regole del motore combina test automatici e percorsi mirati nel browser. Le combinazioni di modifica della planimetria, più servizi sovrapposti e ripristini storici non sono state ripercorse tutte manualmente.

## Aggiornamento e recupero

Chiudi o ricarica le vecchie schede prima di usare la v15. Le vecchie pagine possono ancora scrivere perché usano un protocollo precedente. Il blocco copre lo stesso archivio nello stesso sito e profilo del browser. Serve una connessione HTTPS o un’origine locale sicura. [Specifica W3C Web Locks](https://www.w3.org/TR/web-locks/)

Per conservare una copia recuperabile usa **Impostazioni → Backup e recupero**. Se l’avvio si ferma sull’archivio illeggibile, esporta l’originale dalla schermata di recupero prima di procedere con un ripristino. Il profilo del ristorante e il suo fuso orario restano configurabili nei sorgenti. Il file `INIZIA-QUI.txt` descrive l’avvio e la distribuzione della build.
