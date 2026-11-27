# Sala v13 — allestimenti per servizio e ripristino dei tavoli

Verifiche del 29 ottobre 2026. Runtime Linux, Node.js 24.22.1.

## Correzioni

- Le posizioni e le composizioni sono salvate per data del servizio. Un giorno nuovo carica la disposizione predefinita; tornando a un servizio già predisposto se ne ritrova l'allestimento, senza cambiare le prenotazioni.
- Eliminando una prenotazione si separano le composizioni non più necessarie e si tentano le posizioni predefinite dei tavoli liberati. Il motore conserva le altre assegnazioni e prima prova a mantenerne anche le posizioni. Se serve, riposiziona i tavoli prenotati come unità rigide, conservandone componenti e capienze.
- Le posizioni bloccate, i servizi effettivamente aperti e il riassetto attivo restano protetti. Un'occupazione non conclusa può quindi mantenere parte dell'allestimento anche il giorno successivo.
- Tutti i risultati sono controllati rispetto a piani dei tavoli, ingombri delle sedute, pareti, oggetti e aree riservate disegnate. Una ricerca senza esito conserva l'ultimo allestimento valido e mostra un avviso; un cambio giorno impossibile viene rifiutato senza alterare la sala.
- Disponibilità, validazione delle prenotazioni, note e storico risolvono le composizioni nella data corretta. La navigazione fra giorni non produce eventi di spostamento nello storico.
- In Impostazioni è possibile salvare una nuova disposizione predefinita e ripristinare i tavoli liberi del servizio corrente. Le modifiche a inventario, misure della sala e ingombri verificano anche la disposizione riutilizzabile.
- I salvataggi precedenti sono migrati conservando dati e sala personalizzata. Le posizioni iniziali sono recuperate dallo storico dei tavoli quando disponibile; se non utilizzabili nella sala attuale, viene cercata una disposizione valida. Non si sostituisce una sala personalizzata con le coordinate della demo.

## Verifiche automatiche

157 test superati, inclusi i 139 test precedenti e 18 nuovi test. `npm test`, controllo TypeScript e build di produzione completati.

Le regressioni nuove coprono: 24 + 2 + 6 e 32 coperti assegnati; giorno successivo e ritorno esatto al servizio precedente; tutti i sei ordini di eliminazione; ripristino di un tavolo singolo; ostacolo creato da un tavolo bloccato; conservazione di occupazioni e composizioni bloccate; occupazioni aperte fra giorni; prenotazioni e risorse di date diverse; persistenza JSON e storico senza falsi movimenti; disposizione personalizzata; migrazione dalle posizioni storiche; separazione impossibile; modifiche agli ostacoli; mezzanotte; turni successivi sulla stessa composizione; cambio giorno impossibile senza mutazioni; attribuzioni storiche di altri giorni; aggiunta e rimozione dell'inventario.

## Prova nell'interfaccia

Eseguita sul servizio vuoto del 30 ottobre usando solo i comandi dell'app: creazione da 24, approvazione e conferma; creazione da 2; creazione da 6, approvazione e conferma. Risultato: 32 coperti e 0 tavoli disponibili. Il 31 ottobre risultano 12 tavoli singoli alle coordinate predefinite. Tornando al 30 ottobre sono state confrontate le posizioni SVG e gli stati: coincidono esattamente con il servizio pieno.

Eliminati poi 24, 6 e 2: le prenotazioni restanti sono conservate e alla fine tutti i tavoli tornano nella disposizione predefinita. Verificati ricaricamento, persistenza, pannello Impostazioni e salvataggio esplicito della disposizione predefinita. Controllate sala e impostazioni in una vista da 390 px: nessuno scorrimento orizzontale del documento e nuovi comandi accessibili.

## Limiti

Il motore esegue una ricerca limitata: non garantisce di trovare ogni soluzione fisicamente possibile. Le misure e le aree escluse devono rappresentare il locale reale. La piantina aggiornata è un'indicazione operativa: i tavoli vanno riposizionati fisicamente dal personale. I dati restano nel browser, come nelle versioni precedenti.
