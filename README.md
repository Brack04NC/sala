# Sala · Osteria del Borgo

Sala gestisce piantina, tavoli, prenotazioni e storico del servizio. L'archivio è locale al browser. La build in `dist/` si può servire da un hosting statico HTTPS o in locale.

## Aggiornamento e recupero dell'archivio

- **Prima di aggiornare**, chiudi o ricarica tutte le schede di Sala ancora aperte con la v14 o con una versione precedente. Quelle pagine non usano ancora il blocco di sessione.
- Una sola scheda può lavorare sullo stesso archivio nella stessa origine e nello stesso profilo del browser. Le altre mostrano la schermata di blocco. Chiudi la scheda operativa e premi **Riprova** nell'altra per rileggere i dati più recenti. La protezione usa Web Locks e richiede un browser compatibile su HTTPS o loopback locale.
- La v15 conserva la chiave dell'archivio e lo schema operativo 1. La migrazione conserva una copia originale prima del primo salvataggio. I dati illeggibili aprono la schermata di recupero, dalla quale si può esportare l'originale.
- In **Impostazioni → Backup e recupero**, esporta periodicamente il backup JSON completo. Per importarlo, scegli un file dello stesso ristorante, controlla il riepilogo e conferma la sostituzione. Da qui puoi esportare anche la copia precedente, se presente.
- L'orario civile segue il fuso configurato per il ristorante. Per Osteria del Borgo è `Europe/Rome`. La prima apertura mostra le 19:30. Le aperture successive riprendono l'ultima vista valida.

Il [collaudo della v15](VERIFICHE-v15.md) documenta i risultati e i limiti rilevati per quella versione. I paragrafi sulle versioni precedenti documentano l'evoluzione della demo.


## Aggiornamento v14 — disposizioni diverse nello stesso servizio

Cambiare l'orario di una prenotazione porta subito la vista al nuovo orario e verifica la sala in quella fascia. Gli allestimenti vengono conservati per data e orario: quello delle 23:00 non sovrascrive più quello delle 19:30. Si naviga con il cursore o con i pulsanti sotto la piantina; l'etichetta indica sempre l'ora visualizzata.

Esempio: 24 + 2 + 10 alle 19:30, con 32 posti totali, lascia la richiesta da 10 in attesa. Spostandola alle 23:00, terminati i servizi precedenti e il riassetto, il motore può separare i gruppi non più necessari e proporre dieci posti. Approvando e confermando si salva l'allestimento delle 23:00; tornando alle 19:30 ricompare la disposizione precedente. Una prenotazione che attraversa un cambio già pianificato deve conservare tavoli e composizione per tutto il proprio intervallo.

I salvataggi v13 restano compatibili; le vecchie composizioni sovrascritte vengono recuperate dallo storico quando questo contiene posizioni e assegnazioni sufficienti. Leggere `VERIFICHE-v14.md` per prove e limiti.

## Aggiornamento v13 — ripristino e date indipendenti

Ogni servizio conserva posizioni e composizioni proprie. Passando a un giorno nuovo, i tavoli ripartono dalla disposizione predefinita; tornando indietro si recupera l'allestimento già preparato. Eliminando o annullando una prenotazione, il motore prova a riportare i tavoli liberati alle posizioni predefinite, separando le composizioni inutilizzate e ricalcolando lo spazio se necessario. Assegnazioni, occupazioni e blocchi restano rispettati; gli spostamenti sono controllati anche rispetto alle sedute e alle aree escluse.

In **Impostazioni → Disposizione predefinita**, **Salva disposizione predefinita** memorizza le posizioni attuali per i nuovi giorni; **Ripristina tavoli liberi** ripete il tentativo di ripristino del servizio corrente. Se non viene trovata una soluzione sicura, l'app conserva la disposizione valida e spiega il vincolo. I salvataggi esistenti sono migrati senza eliminare dati. Dettagli e prove in `VERIFICHE-v13.md`.


Demo in italiano del gestionale della sala. React, TypeScript e SVG; nessun database o servizio applicativo. I dati sono salvati in localStorage nel browser usato.


## Novità v12: tavoli, stati e capienze

- **Assegnazione proporzionata**: per 3–4 ospiti si privilegiano 4 posti, recuperando tavoli da composizioni libere o unendo due tavoli da 2. Prenotazioni, occupazioni, blocchi e geometria vengono conservati; i cambi fisici richiedono la consueta approvazione/conferma. Una risorsa più grande resta un ripiego quando manca una disposizione più piccola valida.
- **Impostazioni → I tavoli del ristorante**: aggiungi, modifica e rimuovi tavoli in una bozza con anteprima in scala. Posti e misure sono facoltativi; senza valori si usano 2 posti e dimensioni automatiche. «Applica/Aggiungi alla bozza» prepara il tavolo; «Salva inventario» rende operativa la bozza. I tavoli occupati o necessari ad altri ospiti non vengono rimossi.
- **Stati e dettagli**: lo stato resta sempre selezionabile, con controlli sui conflitti reali. Persone, data, ora, durata, riassetto e tavolo sono bloccati nelle prenotazioni confermate o avviate; nome, preferenza e note restano modificabili. Per cambiare i dettagli, salva prima «Da assegnare» e riapri. Questa azione libera l'assegnazione senza eliminare la prenotazione. Per sistemare una vecchia assegnazione sovradimensionata, usa poi «Ottimizza sala».
- **Sblocca posizione**: nei dettagli del tavolo consente il movimento manuale anche durante l'occupazione e su tutta la composizione. Confini, accessi, ingombri e collisioni restano controllati. Il pianificatore automatico continua a proteggere le occupazioni; il successivo accomodamento ripristina la protezione manuale predefinita.
- **Bande per zona preferita**: blu lato finestre e viola sala interna, configurabili nelle impostazioni con selettore/codice e disattivabili singolarmente. La preferenza di posizione del tavolo è distinta dalle zone organizzative dei camerieri.
- **Note nella piantina**: una piccola icona mostra a colpo d'occhio la presenza di note non vuote per il servizio; il titolo accessibile riporta ospite e testo.

139 test superati; dettagli e limiti in `VERIFICHE-v12.md`. La v11 resta recuperabile. Le note delle release precedenti descrivono il comportamento di quelle versioni; lo sblocco esplicito della posizione e le nuove regole dei moduli della v12 prevalgono sulle vecchie indicazioni.

## Novità v11: Risto / Sala

- **Prenotazioni**: calendario giornaliero con una riga per tavolo e asse orario, viste settimanale e mensile, ricerca, filtri e CSV. Il calendario mostra riassetto e occupazioni aperte; le composizioni riservano tutti i componenti. La fascia serale 18:00–01:00 distingue la data successiva; si può scegliere l'intera giornata. Un clic su uno spazio apre la prenotazione per tavolo, data e ora selezionati. Il salvataggio confermato resta nel calendario; se serve una proposta si apre la sala.
- **Squadra e zone**: zone organizzative, colori, camerieri e responsabilità per zona o singolo tavolo. Entrambe le funzioni sono facoltative. Un tavolo può ereditare, avere un responsabile esplicito o restare senza responsabile. Le zone organizzative non alterano geometria, disponibilità o preferenze della v10.
- **Storico**: versioni di prenotazioni, eliminazioni, ripristini, assegnazioni e allestimenti; filtri per data, zona, cameriere, tavolo, stato e testo. Le istantanee conservano le attribuzioni concluse anche dopo una riorganizzazione. L'elenco delle prenotazioni è l'ultima versione di ogni record; «Tavoli e servizio» è la sequenza degli eventi prima/dopo. CSV disponibile per entrambe le viste.
- **Statistiche**: prenotazioni valide, coperti previsti, servizi conclusi, annullamenti, ore di inizio più richieste e quote di servizi/coperti per responsabile. Più responsabili distinti si dividono la quota in parti uguali; le prenotazioni vengono contate una sola volta, anche sulle composizioni. Piatti e consegne non sono simulati: il relativo pannello dichiara l'assenza del modulo ordini.
- **Profilo cliente**: dati, logo, colori e contesto Risto/Sala/Lume in `src/restaurant.config.ts`, senza editor nell'app. I dati del profilo sono di sola lettura nelle impostazioni. Guida: `CONFIGURAZIONE-CLIENTE.md`.
- **Compatibilità**: stessa chiave localStorage e schema 1, con migrazione aggiuntiva idempotente. I vecchi dati vengono importati senza inventare cronologie. Nuove funzioni future e confini: `ARCHITETTURA-RISTO.md`.

La v10 è conservata nello ZIP originale separato e nella cronologia Git. La nuova v11 non contiene dati del browser di collaudo. Leggi `VERIFICHE-v11.md` per ciò che è stato effettivamente controllato in questa consegna.

## Avvio locale

Richiede Node.js 24.5 o successivo e npm.

```sh
npm ci
npm run dev
```

Aprire l'indirizzo locale mostrato dal programma. Per creare la versione distribuibile:

```sh
npm run build
npm run preview
```

Il contenuto di `dist/` è pubblicabile su un hosting statico. Le risorse sono incluse nella build e non richiedono CDN, API o font remoti. Il salvataggio è distinto per browser e indirizzo del sito: localhost e sito pubblicato hanno archivi separati.

## Prova rapida

1. Al primo avvio la sala misura 7 × 10 m. Contiene nove rettangolari da 132 × 66 cm, dieci quadrati da 66 × 66 cm e sei prenotazioni di esempio. Le due porte si affacciano sul lato destro, con un passaggio libero davanti all’armadio. Il centro della colonna dista 4 m dalla parete sinistra. La prenotazione da 45 usa i soli rettangolari, tutti collegati in una L. I quadrati formano tre tavolate separate da 8, 7 e 9 posti e mostrano tre prenotazioni contemporanee.
2. Aggiungere una prenotazione: viene assegnato un tavolo disponibile per l'intero intervallo, incluso il riassetto. Modificare persone o orario per cercare una nuova assegnazione.
3. La richiesta da 36 persone di Davide Conti è inizialmente in attesa. Con **Ottimizza sala** si può riutilizzare la tavolata a L nel turno successivo. **Trova disposizioni** per Giulia Bianchi confronta la L da 49 posti con le proposte verificate, incluse due tavolate separate da 21 e 24 posti nella parte alta della sala. Nella variante a due tavolate, T10–T12 ruotano e passano sotto la colonna mantenendo le loro prenotazioni. I passaggi misurano almeno 50 cm. La zona libera Manovra limita i posti nella prima fila. Dopo il riassetto, anche queste due tavolate si possono riutilizzare per Davide. La ricerca verifica anche famiglie come U ed E e indica quando termina senza una proposta verificata per una forma richiesta.
4. Selezionare **Disposizione attuale** per confrontare l’allestimento in uso. Nel modulo della prenotazione, **Aggiungi tavolo** permette di accostare un tavolo disponibile e verificare sedute e passaggi. I ritocchi restano nella variante su cui sono stati fatti. I due gruppi separati si possono confrontare e confermare come un’unica prenotazione. Un rettangolare concatenato con tre sedie per lato lungo può avere una settima seduta quando ha una testata libera con spazio sufficiente.
5. Selezionare un tavolo per vedere dimensioni, posizione e prenotazioni, ruotarlo o bloccarlo. **Modalità libera** permette di trascinare tavoli singoli e composizioni intere, prendendo un qualsiasi tavolo componente o il bordo del gruppo. L’aggancio da 25 cm è facoltativo; disattivandolo si può posizionare al centimetro. Anche le composizioni nell’anteprima possono essere spostate prima della conferma. Le posizioni in collisione vengono evidenziate e rifiutate al rilascio; viene conservata la posizione precedente. I tasti freccia spostano l’elemento selezionato (Maiusc: passo 10 cm in modalità libera).
   Tavoli e composizioni si possono spostare prima dell’orario della prenotazione: selezionare l’orario nella barra sotto la piantina. Il blocco per occupazione considera la data e l’orario visualizzati, anche se il servizio risulta già iniziato in una vista successiva. Prenotazioni, capienze e composizioni sono conservate.
6. **Concludi** termina l'occupazione effettiva; il tavolo torna disponibile dopo il riassetto. L'occupazione effettiva resta attiva oltre la partenza prevista finché non viene conclusa.

Quando diminuiscono gli ospiti di una prenotazione già assegnata a una composizione, il salvataggio apre una proposta aggiornata: separa i tavoli non più necessari, ne ricalcola le posizioni e cerca un’assegnazione adeguata. Approva e conferma il nuovo allestimento per renderlo operativo. Una prenotazione da 15 modificata a 4 persone viene riassegnata a un tavolo da 4 quando disponibile. Le composizioni necessarie ad altre prenotazioni e i tavoli occupati vengono conservati; i tavoli bloccati mantengono la posizione. Per correggere una vecchia prenotazione già ridotta ma ancora associata a una composizione eccessiva, riaprirla e salvare nuovamente.

7. Eliminare una prenotazione e usare **Annulla eliminazione** entro la durata della notifica per recuperarla.
8. In **Impostazioni → Disegna la tua sala**, personalizzare la planimetria e salvarla. **Ripristina dati demo** carica la piantina dimostrativa e salva una copia di recupero dell’archivio locale precedente.

## Aggiornamento v10: disponibilità e prenotazioni simultanee

- Due richieste con lo stesso numero di persone, orario e anche nome restano prenotazioni distinte. Il motore verifica tutte le assegnazioni della proposta e conserva risorse fisiche separate per gli intervalli sovrapposti. Se la capienza o lo spazio non bastano, la richiesta eccedente resta salvata in attesa.
- Il contatore **Tavoli disponibili** usa la stessa disposizione e le stesse prenotazioni mostrate sulla piantina: in anteprima mostra la disponibilità della proposta, dopo la conferma quella operativa. Il numero principale conta i tavoli fisici liberi; la descrizione distingue i tavoli singoli dalle composizioni libere. Una composizione prenotata riserva tutti i componenti.
- Quando si aggiunge una prenotazione o se ne modifica l’orario all’interno del servizio 18:00–01:00, la vista oraria segue l’ora della prenotazione. I cambi delle sole note o del numero di ospiti conservano invece l’ora visualizzata.
- T1 e T5 non partono più automaticamente come occupati: gli esempi di Giulia Bianchi e Marco Rossi sono confermati. Per iniziare un’occupazione effettiva si usa **Accomoda**. L’occupazione reale resta attiva fino a **Concludi**, poi si applica il riassetto.
- Al primo caricamento della v10, i vecchi esempi originali `demo-1` e `demo-2`, identici ai dati iniziali e ancora nello stato automatico “Accomodata”, vengono riportati a “Confermata”. Non si eliminano prenotazioni, tavoli o planimetrie. Gli esempi modificati, le prenotazioni personalizzate e le occupazioni esplicitamente registrate con `seatedAt` vengono conservati. La correzione è eseguita una sola volta, tramite `demoOccupancyVersion`.
- Il pannello del tavolo mostra anche gli eventuali servizi realmente ancora aperti di giorni precedenti, con un avviso: non restano occupazioni attive nascoste dall’elenco del solo giorno selezionato.
- Le proposte possono spostare e ruotare anche altre composizioni vuote, mantenendole rigide e conservandone prenotazioni e capienze. Sono utilizzabili per il riposizionamento anche tavoli confermati ma non ancora occupati; i tavoli in riassetto, occupati o bloccati vengono protetti dalla ricerca delle nuove unioni. Quando serve, il motore cerca una disposizione complessiva nella sala corrente, entro i limiti di tempo.
- Il nuovo allestimento viene validato rispetto agli intervalli ancora attivi e successivi al momento visualizzato. Le prenotazioni già trascorse restano nell’archivio ma non impongono retroattivamente le vecchie geometrie alla nuova sala. `layoutFrom` conserva il riferimento temporale dell’allestimento; le occupazioni effettive non concluse restano vincolanti.

## Aggiornamento v9: orari e liberazione dei tavoli

- Modificando data, ora, durata o riassetto di una prenotazione viene cercata nuovamente l’assegnazione migliore per l’intero nuovo intervallo. Il vecchio intervallo e i tavoli non più assegnati vengono svincolati. Se manca spazio, la richiesta resta salvata come **Da assegnare**, senza conservare la vecchia assegnazione. Per le composizioni necessarie si apre una nuova proposta da approvare e confermare.
- Cambiando l’orario visualizzato mentre una proposta è aperta, la disposizione viene ricalcolata dalla sala operativa. L’eventuale approvazione precedente decade; servono approvazione e conferma della nuova proposta. Il motore rifiuta anche una proposta riferita a una data, un orario o una revisione diversi.
- Dopo mezzanotte il modulo usa la **data di calendario successiva**. Per esempio, servizio del 28 ottobre, cursore 00:30: prenotazione del **29 ottobre alle 00:30**. Le prenotazioni dalle 00:00 alle 01:00 comprese restano nell’elenco del servizio serale iniziato il giorno prima e vengono ordinate dopo quelle delle 23:00.
- Dopo una riduzione, l’anteprima separa la composizione superata, cerca un tavolo o un gruppo adeguato e riposiziona i componenti eccedenti come tavoli indipendenti. Se necessario cerca spazio anche riposizionando altri tavoli liberi nella planimetria corrente. Dopo la conferma, i tavoli eccedenti non ereditano vincoli dalla vecchia prenotazione: possono ricevere altri ospiti allo stesso orario ed essere spostati manualmente negli spazi consentiti.
- Una composizione che serve anche ad altri ospiti resta protetta finché necessaria. Un blocco manuale esplicito riguarda il tavolo bloccato: durante la riduzione questo mantiene la posizione, mentre i componenti non più necessari si separano e non ne ereditano il blocco. Il comando **Sblocca** resta disponibile sul tavolo bloccato. I tavoli occupati da altri ospiti non vengono trasferiti.
- Se non è possibile separare e collocare i tavoli in eccesso, la riduzione resta in attesa con un messaggio. Non viene presentata come risolta tramite la stessa composizione sovradimensionata.

### Regole degli spostamenti

Una composizione ancora unita si muove come unità rigida. Un componente occupato o bloccato protegge tutto il gruppo dagli spostamenti ordinari. La riduzione approvata è l’operazione esplicita che può separare i componenti liberi da un membro bloccato, conservando la posizione di quest’ultimo.

La modalità libera e il riposizionamento del disegnatore consentono movimenti di tavoli prenotati o in riassetto, purché non occupati o bloccati: assegnazioni, capienze, confini, accessi e ingombri restano validi. La ricerca automatica di nuove unioni usa risorse disponibili per tutto l’intervallo della richiesta e può riposizionare altri tavoli vuoti, anche prenotati ma non occupati. Prima dell’arrivo è sempre possibile predisporre i tavoli, anche se una vista successiva li mostra già accomodati.

## Disegnatore della sala

La sala è rettangolare, vista dall’alto, con larghezza e lunghezza da 2 a 50 metri e griglia da 25 × 25 cm. Le misure e le posizioni si possono inserire in metri; disattivando l’aggancio si disegna al centimetro.

- Scegliere **Porta**, **Finestra**, **Colonna**, **Muretto**, **Oggetto fisso**, **Corridoio** o **Zona libera** e trascinare sulla griglia. Un clic inserisce un elemento di misura iniziale; **Inserisci al centro** permette di aggiungerlo anche senza disegnare.
- Con **Seleziona**, trascinare un elemento o il suo punto di ridimensionamento. Nel pannello laterale si modificano nome, posizione e dimensioni; si può anche ruotare, duplicare o eliminare l’elemento. Frecce: 25 cm, Maiusc: 1 m, Canc: elimina.
- Porte e finestre si agganciano a una delle quattro pareti. Si possono indicare parete, distanza dall’angolo e larghezza; per le porte anche la profondità dell’accesso da lasciare libero.
- Colonne, muretti e oggetti fissi sono ostacoli. Corridoi, zone libere e accessi delle porte sono aree riservate: sia lo spostamento manuale sia l’ottimizzazione dei tavoli verificano anche l’ingombro delle sedute. Le finestre sono aperture visive e non riservano un’area interna.
- Le modifiche restano in bozza fino a **Salva planimetria**. **Annulla/Ripeti** conserva fino a 40 passaggi; **Svuota elementi della bozza** offre una base vuota senza eliminare tavoli o prenotazioni. **Scarta modifiche** ripristina la planimetria salvata.
- Se la bozza interferisce con i tavoli, il salvataggio indica il conflitto. **Riposiziona tavoli liberi** cerca una disposizione nella bozza: conserva inventario e prenotazioni, mantiene le composizioni rigide e protegge interamente i gruppi occupati o bloccati. L’occupazione considera data e orario selezionati nella sala. Una sala troppo piccola o vincoli incompatibili possono impedire il riposizionamento; occorre correggere la bozza.

La planimetria salvata viene usata immediatamente nella sala operativa e resta nel browser dopo il ricaricamento. I salvataggi delle versioni precedenti ricevono la planimetria iniziale senza perdere tavoli, composizioni o prenotazioni.

## Struttura

- `src/types.ts`: modello dati.
- `src/data.ts`: inventario e prenotazioni iniziali.
- `src/geometry.ts`: geometrie, ostacoli, ingombri e validazione.
- `src/room.ts`: modello della planimetria, aperture, accessi e vincoli dinamici.
- `src/RoomEditor.tsx`: disegnatore, proprietà, cronologia e bozza della sala.
- `src/RoomDrawing.tsx`: rappresentazione SVG condivisa fra editor e sala operativa.
- `src/engine.ts`: intervalli temporali, disponibilità, assegnazioni, proposte e spostamenti.
- `src/planner.ts`: generazione dinamica delle composizioni, ricerca delle posizioni e riposizionamento dei tavoli che ostacolano il nuovo allestimento.
- `src/timeline.ts`: intervalli di validità degli allestimenti e salvataggio dei cambi.
- `src/migrateTimeline.ts`: recupero delle composizioni precedenti dai salvataggi v13 quando documentate nello storico.
- `src/bookingWorkflow.ts`: selezione dell’orario prima del salvataggio e dell’assegnazione.
- `src/layouts.ts`: disposizione predefinita, allestimenti per servizio, migrazione e ripristino con controllo degli ingombri.
- `src/storage.ts`: archivio locale sostituibile con un servizio dati.
- `src/main.tsx`: interfaccia e componenti.
- `src/styles.css`: stili per desktop, tablet e telefono.
- `src/room-editor.css`: stili del disegnatore.
- `tests/layouts.test.ts`: cambio giorno, 24 + 2 + 6, eliminazioni, protezioni, migrazione, persistenza e collisioni.
- `tests/engine.test.ts`: verifiche delle regole operative.
- `tests/room.test.ts`: geometria personalizzata, riposizionamento e compatibilità dei salvataggi.
- `tests/replanning.test.ts`: cambio di orario, contesto delle proposte, date dopo mezzanotte e riutilizzo indipendente dei tavoli liberati.
- `tests/availability.test.ts`: gruppi simultanei, contatori, correzione dei vecchi esempi, occupazioni effettive e rotazione/riposizionamento di altre composizioni vuote.

## Rilascio su Sites

Il workflow CI usa la versione Node in `.node-version`, il lockfile npm e Chromium installato dalla versione di Playwright nel lockfile. Esegue i test di dominio in `Europe/Rome` e `America/Los_Angeles`, la build e la suite browser. Per i push su `main`, conserva `dist/` con `release-assets.jsonl` nell’artefatto `sala-<SHA>` per 30 giorni.

Pubblica sul progetto dichiarato in `.openai/hosting.json` dalla build verificata dello stesso commit. Se prepari la build da una copia pulita, confronta `git rev-parse HEAD` con lo SHA approvato ed esegui `npm ci` e `npm run build`. Genera il manifest prima della pubblicazione e usalo per controllare i file serviti via HTTPS.

```sh
node scripts/verify-release.mjs manifest > /tmp/sala-release-assets.jsonl
node scripts/verify-release.mjs check https://sala-osteria-borgo-b7k9.brack04nc.chatgpt.site/ /tmp/sala-release-assets.jsonl
```

Se usi l’artefatto CI, passa `release-assets.jsonl` al comando `check`. Il controllo verifica codice HTTP, tipo dei principali file statici, dimensioni e SHA-256. Registra insieme allo SHA gli ID della versione e del deploy Sites. Conserva l’artefatto e il manifest dell’ultimo rilascio approvato. In caso di ripristino, ripubblica quella versione e ripeti il controllo con il relativo manifest.

Prima dell’aggiornamento esporta anche il backup JSON dell’archivio. La v16 può rifiutare un archivio aggiornato che contiene una prenotazione su due tavolate o una correzione di fine effettiva che ritarda il turno successivo. Se ripubblicare la v16 richiede il ripristino dei dati, usa la copia precedente all’aggiornamento e conserva separatamente quella più recente.

## Verifica

Il [rapporto del 6 dicembre 2026](https://github.com/Brack04NC/sala/blob/8cf329632b4b97fa37e19314b8e7447a11750c37/docs/verifiche/2026-12-06/VERIFICA-SALA.md) è archiviato nel commit della v16 pubblicata, `8cf329632b4b97fa37e19314b8e7447a11750c37`. Le riproduzioni datate restano riferite alla revisione `bbfda910` esaminata nel rapporto. La CI verifica il codice corrente con le suite di regressione del repository.

```sh
npm test
npm run build
npm run test:browser
```

La suite browser avvia una preview della build e usa un profilo Chromium isolato per ogni scenario. Su Linux rileva `/usr/bin/chromium`. Per usare un’altra installazione, imposta `CHROMIUM_PATH` sul percorso dell’eseguibile. Il [collaudo successivo alla v15](VERIFICHE-post-v15.md) collega i difetti dell’audit alle rispettive prove.

La suite della v14 comprendeva 171 test: 14 della v14, 18 della v13, 30 della v12, 27 della v11 e gli 82 della v10. La base v10 include 13 test nuovi rispetto ai 69 precedenti (56 della v8 e 13 aggiunti nella v9). I test precedenti coprono regole operative originali, prenotazione da 8 nel servizio demo, aggiunta di 8 persone dopo un gruppo già assemblato, modifica delle vecchie composizioni da 6, gruppi da 8/10/12/16, ricalcolo degli ingombri per un banchetto da 24 con riposizionamento di altri tavoli, prenotazioni future conservate, prenotazione dell'intera composizione, tavoli occupati e bloccati, richieste impossibili conservate e tempo di ricerca limitato. I test della modalità libera coprono traslazione e rotazione rigida di una composizione da nove persone, posizionamento al centimetro o su griglia senza rompere le giunzioni, collisioni con tavoli/colonne/bancone/passaggi/pareti, ingombri delle sedute, blocco dell’intero gruppo quando un membro è occupato o bloccato, e applicazione di un’anteprima modificata manualmente.

### Storico delle verifiche del rilascio v8

Le prove manuali descritte di seguito si riferiscono al rilascio v8 e non costituiscono una dichiarazione di riesecuzione nella v9.

Verifiche eseguite nel browser per la v8: aggiunta, modifica da 2 a 4 persone con riassegnazione, persistenza dopo ricaricamento, eliminazione, recupero, approvazione e conferma dell'allestimento, rotazione, blocco del tavolo e ripristino. Layout controllato a 1440 e 390 px. Verificato il trascinamento reale della composizione da nove persone sia nell’anteprima sia dopo l’allestimento, il rifiuto di un rilascio sopra un altro tavolo, la conservazione delle posizioni dopo conferma e ricaricamento e i comandi a 390 px senza scorrimento orizzontale. Verificato anche il percorso da 8 persone: salvataggio, apertura automatica della proposta con misure dell’ingombro, unione dei tavoli, conferma e persistenza dopo ricaricamento.

Verificati anche gli spostamenti prima della prenotazione per tavoli singoli e composizioni da nove persone, il passaggio esatto all’occupazione, le date diverse e il cambio di giorno, e l’ottimizzazione prima di un servizio successivo senza alterarne la prenotazione.

Verificata nel browser la regressione delle anteprime: aprire una proposta, bloccare o sbloccare un tavolo e spostarne un altro. Le modifiche alla sala operativa chiudono l’anteprima superata, così questa non può bloccare tutti gli spostamenti. Il trascinamento mantiene le coordinate iniziali anche quando si apre il pannello dei dettagli e termina correttamente quando il puntatore viene rilasciato o annullato. Ricontrollati il trascinamento con il mouse di un tavolo singolo e della composizione da nove persone, il rifiuto delle collisioni, la conferma dell’allestimento e lo spostamento dopo il ricaricamento, prima della prenotazione.

I test di ridimensionamento coprono 15 → 4 e 15 → 9 → 4, liberazione dei tavoli eccedenti, geometria e capienze valide, conservazione di altre prenotazioni e tavoli bloccati, composizioni ancora necessarie a prenotazioni successive, recupero delle prenotazioni ridotte con le versioni precedenti, salvataggi intermedi e persistenza del ricalcolo in attesa. Verificato nel browser il percorso completo da 15 a 4 persone nel servizio demo, con approvazione, conferma e ricaricamento.

I 16 test della planimetria coprono dimensioni personalizzate, ogni tipo di ostacolo, accessi delle porte, finestre, ancoraggio alle quattro pareti, ridimensionamento della sala, aperture sovrapposte, ostacoli sulle aree riservate, riposizionamento con protezione dei tavoli occupati e bloccati, gruppi rigidi, inventario immutato, unione e separazione in sale personalizzate, configurazioni impossibili e migrazione dei vecchi salvataggi.

Verificato nel browser un progetto da 12 × 9 m con tutti i tipi di elemento: disegno con il mouse di un muretto verticale, spostamento e ridimensionamento, misure precise, annulla/ripeti e svuotamento reversibile della bozza, rifiuto delle interferenze, riposizionamento dei tavoli liberi e persistenza dopo ricaricamento. Nella sala personalizzata sono stati verificati il rifiuto del rilascio di un tavolo sopra una nuova zona libera, uno spostamento valido e la generazione di una proposta automatica. L’editor a 390 px non presenta scorrimento orizzontale.

## Verifiche della v9

Eseguiti il 28 ottobre 2026: 69 test superati, controllo TypeScript e build di produzione completati su Windows con Node.js 20.9.0. `npm test` elenca esplicitamente i tre file di test per funzionare anche dove il carattere jolly non viene espanso. Le verifiche manuali della v9 sono riportate in `VERIFICHE-v9.md`.

## Verifiche della v10

Eseguiti il 28 ottobre 2026: 82 test superati e controllo TypeScript. La build e le prove manuali del rilascio corrente sono descritte in `VERIFICHE-v10.md`. Il comando `npm test` comprende i quattro file di test.

## Limiti della demo

- Il motore genera composizioni dall’inventario reale senza un tetto fisso di sei posti. Prova file orizzontali e verticali, ruota i tavoli, verifica sedute e corridoi e può riposizionare altri tavoli liberi. La ricerca è limitata e non garantisce la soluzione ottimale né esamina ogni configurazione possibile.
- L’editor gestisce un perimetro rettangolare con elementi interni rettangolari e aperture sulle quattro pareti. Non disegna perimetri poligonali o muri obliqui. La ricerca di una nuova disposizione è limitata nel tempo e può non trovare una soluzione anche se ne esiste una.
- Le composizioni sono associate alla data del servizio. Eliminazione o annullamento rilasciano e riposizionano le risorse non più necessarie, quando i vincoli lo consentono; il nuovo giorno usa la disposizione predefinita. Non viene pianificato automaticamente il riassetto fra composizioni diverse durante il servizio.
- Le composizioni possono includere tavoli con prenotazioni successive non sovrapposte. Le assegnazioni confermate restano conservate e, finché la composizione resta unita, l’intero gruppo è riservato anche quando un precedente cliente usa un solo tavolo componente. La ricerca delle nuove unioni protegge occupazione, riassetto e blocchi; può spostare altri tavoli vuoti e composizioni non occupate conservando le assegnazioni. Modalità libera e disegnatore seguono le regole documentate sopra.
- Le misure e le capienze iniziali sono esempi da adattare al locale. I controlli riguardano i confini e i vincoli disegnati nella planimetria, compresi accessi e corridoi riservati.
- La conferma dell'allestimento è manuale. Le proposte non applicate non vengono salvate dopo il ricaricamento.
- Ogni dispositivo e profilo browser mantiene il proprio archivio. Login applicativo e notifiche ai clienti restano fuori dal perimetro della demo.

Il profilo del ristorante si configura nei sorgenti. Le impostazioni operative includono durata, riassetto e ingombro delle sedute. Non sono presenti segreti o credenziali nell'app.
