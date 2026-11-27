# Risto: perimetro attuale e sviluppo futuro

## Implementato nella v11

Risto è la soluzione complessiva; Sala è il modulo di sala e prenotazioni; Lume è il sito del menù. Il nome dei prodotti e l'eventuale collegamento a Lume sono nella configurazione del cliente.

La v11 rimane statica, con stato locale e motore geometrico nel browser. Aggiunge calendario giorno/settimana/mese, organizzazione facoltativa per zone e camerieri, storico versionato e statistiche sulle prenotazioni. Non aggiunge backend, database, API esterne o servizi AI.

`Table.zone` conserva le preferenze geometriche v10 (`window`, `inner`, `any`). `Table.serviceZoneId` è la zona organizzativa libera, separata dalle regole del pianificatore. Non è un'area da disegnare né una zona libera di passaggio. `Table.waiterId` ha tre significati: assente = eredita dalla zona; stringa = responsabile esplicito; null = nessun responsabile, senza eredità. Le assegnazioni possono essere disattivate mantenendo i dati per una riattivazione.

Lo storico usa istantanee dei dati della prenotazione e di tutti i tavoli fisici riservati, inclusi i membri di una composizione. Registra prima/dopo, momento di registrazione e riferimento al servizio visualizzato. Vengono registrate soltanto modifiche applicate, non anteprime. La registrazione non identifica l'operatore che ha premuto il comando: un cameriere è un responsabile assegnato, non un account autenticato.

Le prenotazioni concluse e annullate mantengono zona e responsabile registrati; cambiare nomi o organizzazione non riscrive questi riepiloghi. Per le versioni precedenti esiste soltanto una fotografia iniziale etichettata come importata. Non vengono inventati arrivi, partenze, ordinazioni o consegne storiche.

## Modulo ordini e progressione temporale: soltanto progetto futuro

La futura sessione del tavolo dovrà avere un ID indipendente dal tavolo fisico e dalla prenotazione. Una sessione potrà comprendere più tavoli e più ordini; spostare o unire tavoli non dovrà cambiare l'identità degli ordini già presi.

Entità da progettare nel modulo futuro:

- Sessione tavolo: ristorante, prenotazione facoltativa, tavoli, zona, responsabili, apertura e chiusura.
- Ordine e righe: ID piatto di Lume, quantità, varianti, note/allergeni, nome e prezzo fotografati al momento dell'ordine, valuta, stato ed eventuale annullamento.
- Eventi del servizio: richiesta ricevuta, ordine accettato, preparazione, pronto, consegnato al tavolo, rimosso/annullato e conto. Ogni evento avrà `occurredAt`, `recordedAt`, attore/dispositivo, sessione e identificativo univoco per deduplicazione.
- Una progressione temporale mostrerà cosa è stato richiesto e cosa è arrivato, distinguendo previsione, preparazione e consegna effettiva. Gli orari pianificati non saranno trattati come consegne reali.

La classifica piatti richiederà quantità effettive delle righe non annullate, intervallo temporale e identità stabile del piatto. Le statistiche dei camerieri dovranno distinguere assegnazione, presa in carico e consegna, senza dedurre chi ha lavorato dal solo nome del responsabile del tavolo. Nessuna di queste entità ha un archivio o comandi operativi nella v11.

## Mobile, offline e connessioni lente: non implementati

La futura app mobile potrà richiedere archivio locale duraturo, coda dei comandi, ID client, idempotenza, sincronizzazione e gestione esplicita dei conflitti. Caching dell'interfaccia e sincronizzazione dei dati sono problemi distinti: il service worker non risolve doppie prenotazioni o ordini concorrenti. Prima dell'implementazione vanno decisi fonte autorevole, policy di conflitto, autorizzazioni, migrazioni, backup e limiti operativi senza rete.

Questa consegna non introduce service worker, PWA, sincronizzazione, IndexedDB, nuove cache offline, account o app mobile. Mantiene soltanto il localStorage già usato dalle versioni precedenti. Un sito statico già caricato può elaborare dati locali, ma questa versione non garantisce avvio e ricaricamento senza connessione.

## QR da Lume, endpoint e account: non implementati

In futuro il QR dovrà identificare una sessione autorizzata del tavolo senza esporre identità o ordini di altri ospiti. Sarà necessario un backend per verificare autorizzazioni, accettare ordini e chiamate del cameriere, calcolare prezzi attendibili, rate limit, stato del servizio e revoca del codice. Un semplice numero del tavolo nel QR non è una credenziale sufficiente.

Gli endpoint dovranno essere versionati e isolati per ristorante; le richieste dovranno avere ID di idempotenza. La futura visualizzazione dello storico e del conto distinguerà sessione corrente, ordine del cliente e conto del tavolo. La gestione account e il riordino richiederanno consenso, verifica di disponibilità e ricalcolo dei prezzi correnti, senza riprodurre automaticamente prezzi o varianti non più validi.

Non sono stati creati endpoint, QR attivi, ordini cliente, chiamate, account, cronologie cross-device o riordino. Il collegamento facoltativo a Lume nella v11 apre soltanto il sito configurato.

## Limiti attuali

Il localStorage è separato per origine e profilo del browser e ha una quota finita. La v15 usa un blocco esclusivo per impedire scritture contemporanee sullo stesso archivio da schede compatibili. Il repository verifica il blocco e lo stato dell'archivio prima di scrivere e segnala i salvataggi falliti. Le esportazioni CSV servono per la consultazione. Il backup JSON versionato conserva lo stato operativo per il ripristino e il profilo cliente resta definito dal codice. Gli orari civili delle prenotazioni seguono il fuso IANA configurato per il ristorante.

## Estensioni v12

L'inventario può essere modificato esplicitamente dall'operatore, con bozza e applicazione atomica. `Table.specification` conserva le misure/posti facoltativi inseriti e `Table.seats/w/h` restano i valori effettivi usati dal motore. I codici dei tavoli eliminati non vengono riutilizzati; lo storico conserva le loro istantanee. Il pianificatore non aggiunge o elimina tavoli per soddisfare le richieste. L'esplorazione dei sottoinsiemi è limitata anche per inventari grandi.

`manualMoveAllowed` è uno sblocco operativo della posizione durante il servizio, non un'autorizzazione di account. Non rende il tavolo libero e non abilita spostamenti automatici dell'occupazione. Le anteprime distinguono gli spostamenti manuali esplicitamente effettuati. `assignmentPaused` conserva la scelta esplicita di Da assegnare, senza una riapertura automatica della proposta all'avvio.

Le bande per preferenza sono in `Settings.zoneStripes`, separate dai colori del cliente e delle zone organizzative. Nessun modulo futuro è stato attivato da queste estensioni.
