# Sala v14 — allestimenti per fascia oraria

Verifiche del 29 ottobre 2026, Node.js 24.22.1 su Linux.

## Correzioni

- Il campo orario del modulo aggiorna i dati anche tramite l'evento di input: il valore visualizzato non può restare diverso da quello usato per salvare. Corretto anche il campo data del modulo.
- Un nuovo orario o una nuova data vengono selezionati prima di verificare disponibilità e generare la proposta. Il cambio dell'orario di una prenotazione porta la vista a quell'ora; modificare soltanto le note mantiene l'ora esplorata. Le prenotazioni dopo mezzanotte mantengono il riferimento al servizio precedente.
- Posizioni e composizioni vengono salvate per data e minuto di inizio dell'allestimento, fino al cambiamento successivo. La disposizione delle 23:00 non sostituisce quella delle 19:30. Il cursore e i pulsanti orari caricano la fascia corrispondente; le anteprime restano separate fino alla conferma.
- Le risorse di prenotazioni e storici vengono risolte nella fascia corretta. Una navigazione non genera falsi spostamenti. Il ricaricamento conserva gli allestimenti; per il servizio odierno conserva anche l'ora selezionata.
- Il motore considera i cambi di allestimento già salvati: una prenotazione non viene assegnata a una composizione che verrebbe smontata o spostata durante il suo intervallo, incluso il riassetto. I tavoli realmente ancora occupati restano protetti.
- I salvataggi v13 mantengono dati e disposizione predefinita. Se la disposizione più recente non supporta più una prenotazione precedente, la migrazione prova a ricostruire quella composizione usando le posizioni e le assegnazioni registrate nello storico; accetta solo ricostruzioni geometricamente valide. Non inventa una vecchia posizione quando mancano prove sufficienti.

## Test automatici

171 test superati: i 157 precedenti e 14 nuovi test in `tests/timeline.test.ts`. Controllo TypeScript e build di produzione completati.

Nuove regressioni: 24 + 2 + 10 alle 19:30; richiesta da 10 spostata alle 23:00; disponibilità e composizione corretta; ritorno esatto a entrambi gli allestimenti; attribuzioni e posizioni del turno precedente; persistenza JSON, giorno successivo e mezzanotte; navigazione senza modifiche allo storico; note senza salto orario e variazioni con minuti precisi; occupazioni effettive aperte; blocco di una composizione successiva e vista precedente; proposte superate; compatibilità v13; recupero da una v13 già sovrascritta; riutilizzo solo al termine esatto del riassetto; tre allestimenti nello stesso servizio; rifiuto di una prenotazione incompatibile con un cambio intermedio già pianificato.

## Prova nel browser

Servizio vuoto del 30 ottobre. Inserite alle 19:30 una prenotazione da 24, una da 2 e una da 10. Le prime due vengono confermate e la terza resta in attesa: tre tavoli da due sono liberi. Modificato l'orario della richiesta da 10 tramite il campo nativo: la vista segue le 23:15 e poi le 23:00. La proposta separa la composizione libera da 24 e unisce T1 + T5 + T6 per dieci posti. Approvata e confermata.

Tornando alle 19:30, le coordinate SVG, le dimensioni e gli stati di tutti i tavoli coincidono esattamente con quelli catturati prima della modifica. Alle 23:00 ricompare il nuovo allestimento. Ripetuto il confronto dopo un ricaricamento: entrambe le disposizioni restano identiche. Verificati i pulsanti orari in una vista da 390 px, senza scorrimento orizzontale del documento. I dati di collaudo del browser non fanno parte del codice distribuito.

## Limiti

La ricerca geometrica rimane limitata nel tempo e controlla i vincoli modellati. Le viste rappresentano il piano operativo: il personale deve eseguire fisicamente i cambi di disposizione. I dati continuano a essere locali al browser; non sono stati aggiunti backend, cache offline, ordini o integrazioni QR.
