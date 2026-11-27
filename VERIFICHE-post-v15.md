# Collaudo delle correzioni successive a Sala v15

Base di confronto `ecfb359`. Le prove usano dati sintetici con lo stesso schema e la stessa chiave di archivio della v15. Usare `npm test` per le suite di dominio e `npm run test:browser` per le prove Chromium sulla build di produzione.

## Esiti del 27 novembre 2026

| Verifica | Esito |
|---|---|
| Installazione | `npm ci` riuscito in una directory pulita, Node 24.22.3 |
| TypeScript e build di produzione | Completati con Vite 6.4.6 |
| Suite di dominio in `Europe/Rome` e `America/Los_Angeles` | 231 test superati in ciascun fuso, zero errori o test saltati |
| Chromium 156 su Linux | 12 scenari superati sulla build di produzione |
| Dipendenze | Zero vulnerabilità note segnalate da `npm audit` e da `npm audit --omit=dev` |
| Compatibilità con la v15 | Verificati l’apertura di un archivio e l’importazione di un backup generati dal codice dello ZIP originale, comprese tutte le 10 prenotazioni sintetiche e la copia di recupero |

## Riscontro con i 16 difetti dell’audit

| Difetto | Comportamento verificato | Suite di regressione |
|---|---|---|
| Data vuota nel modulo | Il modulo resta aperto e conserva il nome. Correggendo la data, la prenotazione si salva e ricompare dopo il ricaricamento. Durante il cambio d’ora si possono correggere anche orari inesistenti o ambigui. | `bookings.test.mjs`, `booking-form.test.mjs` |
| Conclusione in ritardo | T1 ha un secondo turno alle 20:45. Registrando la conclusione del primo alle 20:40 con 15 minuti di riassetto, il secondo mantiene T1. L’accomodamento viene respinto alle 20:54 e accettato alle 20:55. Verificati anche persistenza e passaggio tra composizioni. | `service-time-regressions.test.ts`, `bookings.test.mjs` |
| Due composizioni simultanee in v13 | All’apertura e all’importazione viene ricostruito un unico allestimento delle 19:30 con entrambe le composizioni. L’esportazione e la successiva importazione conservano i dati. | `archive-regressions.test.ts` |
| Consultazione delle piantine storiche | Dopo il ritiro di un tavolo in un altro giorno, la consultazione preserva l’istantanea. Eliminazione e annullamento recuperano anche misure e composizioni storiche. Modificare una nota da un altro servizio registra solo l’evento della prenotazione. | `historical-regressions.test.ts` |
| Modifiche di stanza o inventario a posizioni ferme | Le fasce conservano larghezza della stanza, dimensioni del tavolo e metadati propri. | `historical-regressions.test.ts` |
| Stato del tavolo tornando indietro nel tempo | I confini tra prenotazione, occupazione, riassetto e disponibilità seguono accomodamento e conclusione, anche oltre mezzanotte. | `service-time-regressions.test.ts` |
| Conferma dalla fascia sbagliata | Dalla vista delle 19:30, il modulo e il comando rapido usano la composizione della richiesta delle 23:00. | `service-time-regressions.test.ts`, `booking-form.test.mjs` |
| Nuova prenotazione già accomodata o conclusa | Si conservano gli istanti effettivi e si rifiuta un evento anteriore all’inizio consentito. | `service-time-regressions.test.ts` |
| Annullamento di una richiesta appena modificata | Il salvataggio conserva orario, coperti e altri campi della bozza e libera i tavoli. | `service-time-regressions.test.ts` |
| Quota esaurita a metà ripristino | L’archivio attivo e la copia di recupero mantengono il contenuto precedente. Sono coperti anche reset, assenza di una copia precedente e nuovo tentativo riuscito. | `archive-regressions.test.ts` |
| Data civile impossibile dopo l’uso della cache | Il 30 febbraio viene respinto anche dopo aver convertito il 2 marzo e durante l’importazione di un backup. | `archive-regressions.test.ts` |
| Tavolo ruotato con sola modifica della preferenza | Un tavolo rettangolare conserva misure e ingombro anche quando è prenotato. Sono coperti anche i dati precedenti privi di misure esplicite. | `inventory-regressions.test.ts`, `inventory.test.mjs` |
| Bozza inventario bloccata dopo un rifiuto | Scartando la modifica concorrente nelle impostazioni si può salvare la bozza inventario già preparata. | `inventory.test.mjs` |
| Annulla eliminazione dopo la navigazione | Cambiare periodo conserva la possibilità di recuperare la prenotazione. Una mutazione operativa successiva impedisce il ripristino dei dati precedenti. | `bookings.test.mjs`, `booking-deletion.test.ts` |
| Servizio storico su un tavolo ritirato | Il calendario giornaliero mostra la prenotazione conclusa nella riga del tavolo ritirato e riserva gli slot di nuova prenotazione ai tavoli operativi. | `bookings.test.mjs`, `historical-regressions.test.ts` |
| Falso avviso di scarto dopo il salvataggio | Una richiesta da 100 ospiti apre la proposta una sola volta. Una modifica ancora in bozza chiede conferma prima della chiusura. Un errore di scrittura consente di riprovare dal modulo. | `bookings.test.mjs` |

## Planner, leggibilità e dipendenze

- Un errore del Web Worker mostra il messaggio di interruzione. Un nuovo tentativo con il worker reale apre la proposta. La prova controlla anche i dati salvati. [Test Chromium](tests/browser/planner-contrast.test.mjs)
- A 390 px, i testi segnalati in Sala, Prenotazioni, Squadra e zone, Storico, Statistiche e Backup raggiungono almeno 4,5:1 sui rispettivi sfondi. [Test Chromium](tests/browser/planner-contrast.test.mjs)
- Il lockfile installa Vite 6.4.6. L’installazione pulita e l’audit npm, completo e limitato alle dipendenze di produzione, fanno parte del collaudo. [Lockfile](package-lock.json)
