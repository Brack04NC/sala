# Configurare Sala per un ristorante

Il file da modificare manualmente è `src/restaurant.config.ts`. I dati del profilo, il logo e la palette non hanno un editor nell'interfaccia: il gestore della sala può modificare soltanto le impostazioni operative.

## Procedura

1. Modifica nome, ragione sociale, descrizione, indirizzo, telefono, email, sito e partita IVA. I campi vuoti non vengono mostrati.
2. Inserisci il logo in `public/cliente/logo.svg` (oppure PNG/WebP) e imposta `logo: '/cliente/logo.svg'`. Il logo deve essere una risorsa locale inclusa nella consegna; non contiene dati riservati. Lascia `logo: ''` per usare l'icona esistente.
3. Imposta `initials`, `favicon` e i cinque colori esadecimali. `primary` colora i comandi principali, `primaryDark` i titoli, `accent` gli accenti, `background` lo sfondo e `text` il testo di base. I colori semantici di stato, avvisi e collisioni restano distinti. Verifica sempre leggibilità e contrasto dopo una personalizzazione.
4. Configura `suite.menuUrl` con l'indirizzo HTTPS di Lume quando disponibile. È un collegamento di navigazione: non attiva scambio dati, endpoint o ordini.
5. Esegui `npm ci`, `npm test`, `npm run build`; distribuisci `dist/`.

Le modifiche del profilo diventano visibili nella nuova build, anche sui browser con un vecchio salvataggio. Il nome nelle impostazioni viene riallineato alla configurazione senza sostituire le prenotazioni, la planimetria o le preferenze operative.

## Aggiornamento dello stesso cliente

Mantieni `id` e soprattutto `storageKey: 'sala-osteria-demo-v1'`: cambiare la chiave rende invisibile l'archivio precedente nell'app, pur senza cancellarlo dal browser. La v15 mantiene la chiave storica e `schema: 1`. Prima di aprire la v15, chiudi o ricarica tutte le schede rimaste sulle vecchie versioni.

Configura `timeZone` con l'identificativo IANA del ristorante. In `service`, indica in minuti dall'inizio del giorno l'apertura (`start`), la chiusura (`end`), il limite di inizio servizio oltre mezzanotte (`cutoff`) e l'orario iniziale (`defaultView`). Per la fine dopo mezzanotte, usa un valore oltre 1440. La configurazione di Osteria del Borgo usa `Europe/Rome`, 18:00–01:00 e vista iniziale alle 19:30.

## Nuovo cliente

Usa un diverso `id` e una diversa `storageKey`, oltre a una distribuzione dedicata. La configurazione non trasforma il prodotto in un servizio multi-ristorante: non sono presenti autenticazione, database o isolamento lato server. Non riutilizzare l'identità Sites del ristorante attuale per sovrascrivere un altro cliente.

## Accesso ai sorgenti

Il profilo si cambia intervenendo sul codice e ridistribuendo la build. L'accesso alla repository e alla pubblicazione deve restare al proprietario: questa app statica non introduce un account amministratore né un'autenticazione separata. I valori della configurazione sono pubblici nella build: non inserire password, token, credenziali o chiavi API.
